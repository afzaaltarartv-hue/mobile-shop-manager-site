#!/usr/bin/env node
/**
 * Restore a complete Shop Manager JSON backup into a FRESH Supabase project.
 *
 * Run only on a computer, never in the browser:
 *   SUPABASE_URL=https://new-project.supabase.co \
 *   SUPABASE_SERVICE_ROLE_KEY=... \
 *   OWNER_EMAIL=owner@shop.local \
 *   OWNER_RESET_CODE='choose-a-temporary-code' \
 *   BACKUP_FILE=./shop-manager-backup.json \
 *   node scripts/restore.mjs
 *
 * Prerequisites: run all migrations 0001-0008 on the new project first.
 * The service_role key bypasses RLS and must never be shared or committed.
 */
import { readFile } from "node:fs/promises";

const url = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const ownerEmail = (process.env.OWNER_EMAIL || "owner@shop.local").trim().toLowerCase();
const ownerCode = process.env.OWNER_RESET_CODE || "";
const backupFile = process.env.BACKUP_FILE || "";
if (!url || !serviceKey || !backupFile || ownerCode.length < 8) {
  console.error("Required: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, BACKUP_FILE, OWNER_RESET_CODE (8+ chars).");
  process.exit(1);
}

const restHeaders = {
  apikey: serviceKey,
  Authorization: `Bearer ${serviceKey}`,
  "Content-Type": "application/json",
};
const authHeaders = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" };

async function request(path, options = {}) {
  const res = await fetch(`${url}${path}`, options);
  const text = await res.text();
  if (!res.ok) throw new Error(`${options.method || "GET"} ${path} failed (${res.status}): ${text.slice(0, 800)}`);
  if (!text) return null;
  try { return JSON.parse(text); } catch { return text; }
}

const backup = JSON.parse(await readFile(backupFile, "utf8"));
const rows = (name) => (Array.isArray(backup[name]) ? backup[name] : []);

// Preflight: refuse to mix a restore into a database that already has staff/data.
const existingEmployees = await request("/rest/v1/employees?select=id&limit=1");
if (existingEmployees?.length) {
  console.error("Refusing to restore: this project already has employees. Restore only into a fresh migrated project.");
  process.exit(1);
}

// 1. Ensure the owner auth user exists and has the temporary code.
let users = await request("/auth/v1/admin/users?page=1&per_page=1000");
let ownerUser = (users?.users || users || []).find((u) => (u.email || "").toLowerCase() === ownerEmail);
if (ownerUser) {
  ownerUser = await request(`/auth/v1/admin/users/${ownerUser.id}`, {
    method: "PUT", headers: authHeaders, body: JSON.stringify({ password: ownerCode, email_confirm: true }),
  });
  console.log("Existing owner auth user updated with temporary code.");
} else {
  ownerUser = await request("/auth/v1/admin/users", {
    method: "POST", headers: authHeaders, body: JSON.stringify({ email: ownerEmail, password: ownerCode, email_confirm: true }),
  });
  console.log("Owner auth user created.");
}

// 2. Remove seeded catalog suggestions; the backup contains the shop's real rows and IDs.
await request("/rest/v1/categories?id=not.is.null", { method: "DELETE", headers: restHeaders });
await request("/rest/v1/brands?id=not.is.null", { method: "DELETE", headers: restHeaders });

async function upsert(table, data, { conflict = "id", batch = 300, merge = true } = {}) {
  if (!data.length) return;
  for (let i = 0; i < data.length; i += batch) {
    const chunk = data.slice(i, i + batch);
    const query = merge && conflict ? `?on_conflict=${encodeURIComponent(conflict)}` : "";
    const prefer = merge ? "resolution=merge-duplicates,return=minimal" : "return=minimal";
    await request(`/rest/v1/${table}${query}`, {
      method: "POST",
      headers: { ...restHeaders, Prefer: prefer },
      body: JSON.stringify(chunk),
    });
    console.log(`${table}: restored ${Math.min(i + batch, data.length)}/${data.length}`);
  }
}

const strip = (list, keys) => list.map((row) => {
  const copy = { ...row };
  for (const key of keys) delete copy[key];
  return copy;
});

const productRows = strip(rows("products"), ["wholesale_price", "quantity"]);
const customerRows = strip(rows("customers"), ["cnic"]);
const privateRows = rows("customers").filter((c) => c.cnic).map((c) => ({ customer_id: c.id, cnic: c.cnic }));

// 3. Restore in dependency order. stock_movements are inserted last among inventory tables:
//    the database trigger rebuilds product_stock from the append-only movement history.
await upsert("shop_settings", rows("shop_settings"), { conflict: "id" });
await upsert("categories", rows("categories"));
await upsert("brands", rows("brands"));
await upsert("employees", rows("employees"));
await upsert("vendors", rows("vendors"));
await upsert("products", productRows);
await upsert("product_costs", rows("product_costs"), { conflict: "product_id" });
await upsert("customers", customerRows);
await upsert("customer_private", privateRows, { conflict: "customer_id" });
await upsert("sales", rows("sales"));
await upsert("sale_items", rows("sale_items"));
await upsert("customer_accounts", rows("customer_accounts"));
await upsert("installments", rows("installments"));
await upsert("purchases", rows("purchases"));
await upsert("purchase_items", rows("purchase_items"));
await upsert("purchase_returns", rows("purchase_returns"));
await upsert("expenses", rows("expenses"));
await upsert("refunds", rows("refunds"));
await upsert("payments", rows("payments"));
await upsert("installment_allocations", rows("installment_allocations"));
await upsert("vendor_payment_allocations", rows("vendor_payment_allocations"));
await upsert("vendor_ledger", rows("vendor_ledger"));
await upsert("customer_ledger", rows("customer_ledger"));
await upsert("cash_sessions", rows("cash_sessions"));
await upsert("cash_adjustments", rows("cash_adjustments"));
await upsert("audit_logs", rows("audit_logs"));
// Stock history is restored with plain INSERT so its trigger runs exactly once per movement.
await upsert("stock_movements", rows("stock_movements").sort((a, b) => String(a.occurred_at).localeCompare(String(b.occurred_at))), { merge: false, batch: 200 });

// 4. Link the restored owner employee profile to the new Supabase Auth user.
const ownerEmployee = rows("employees").find((e) => e.role === "admin");
if (!ownerEmployee) throw new Error("Backup contains no owner employee row.");
await request(`/rest/v1/employees?id=eq.${ownerEmployee.id}`, {
  method: "PATCH",
  headers: { ...restHeaders, Prefer: "return=minimal" },
  body: JSON.stringify({ auth_user_id: ownerUser.id, must_change_password: true, active: true }),
});

// 5. Verify rebuilt stock against the quantities recorded in the backup.
const stockNow = await request("/rest/v1/product_stock?select=product_id,quantity");
const nowByProduct = new Map((stockNow || []).map((s) => [s.product_id, Number(s.quantity)]));
let mismatches = 0;
for (const p of rows("products")) {
  if (Number(p.quantity || 0) !== Number(nowByProduct.get(p.id) || 0)) mismatches += 1;
}
console.log(mismatches === 0 ? "Stock verification passed." : `WARNING: ${mismatches} product quantities differ. Inspect product_stock and stock_movements.`);

console.log("\nRestore complete. Run this once in the new project's SQL Editor so new bills continue after the highest restored bill number:");
console.log("select setval(pg_get_serial_sequence('sales','bill_no'), greatest(coalesce((select max(bill_no) from sales), 1), 1), (select count(*) > 0 from sales));");
console.log(`\nUnlock the app with ${ownerEmail} and the temporary OWNER_RESET_CODE. The app will force a new private code immediately.`);
console.log("Cashier devices are intentionally not restored; approve each shop device again from Employees & Devices.");
