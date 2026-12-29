import { useEffect, useState, type FormEvent } from "react";
import { AlertTriangle, CheckCircle2, Database, Download, FileJson, KeyRound, RefreshCw, Save, ShieldCheck, Store, Unplug } from "lucide-react";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { csvEscape, downloadBlob, errorMessage, num, safeFileName } from "../lib/format";
import { Button, Card, ErrorBanner, Field, Input, Loading, PageHeader, Textarea } from "../components/ui";

interface ShopSettings {
  shop_name: string;
  address: string | null;
  phone: string | null;
  receipt_footer: string | null;
  low_stock_coverage_days: number;
}

const EXPORTS: Array<{ key: string; label: string; description: string }> = [
  { key: "products", label: "Products", description: "Catalog, prices and current stock" },
  { key: "product_costs", label: "Product costs", description: "Wholesale cost records" },
  { key: "stock_movements", label: "Stock movements", description: "Complete stock history" },
  { key: "sales", label: "Sales", description: "Every bill with totals and cost snapshot" },
  { key: "sale_items", label: "Sale items", description: "Line items for every sale" },
  { key: "payments", label: "Payments", description: "Customer, sale and vendor payments" },
  { key: "purchases", label: "Purchases", description: "Supplier invoices and payments" },
  { key: "purchase_items", label: "Purchase items", description: "Line items received" },
  { key: "customers", label: "Customers", description: "Customer records including private identity fields" },
  { key: "customer_accounts", label: "Customer khata", description: "Udhaar and installment accounts" },
  { key: "installments", label: "Installments", description: "Installment schedules" },
  { key: "customer_ledger", label: "Customer ledger", description: "Every customer account entry" },
  { key: "vendors", label: "Vendors", description: "Supplier records" },
  { key: "vendor_ledger", label: "Vendor khata", description: "Every supplier ledger entry" },
  { key: "expenses", label: "Expenses", description: "Operating expense records" },
  { key: "refunds", label: "Refunds", description: "Refund records" },
  { key: "cash_sessions", label: "Cash sessions", description: "Daily cash openings and closings" },
  { key: "cash_adjustments", label: "Cash adjustments", description: "Owner withdrawals and deposits" },
  { key: "audit_logs", label: "Audit logs", description: "Recorded business actions" },
];

function rowsToCsv(rows: unknown[]): string {
  if (!Array.isArray(rows) || rows.length === 0) return "";
  const keys = Array.from(new Set(rows.flatMap((r) => (r && typeof r === "object" ? Object.keys(r as Record<string, unknown>) : ["value"]))));
  const line = (values: unknown[]) => values.map((v) => {
    if (v == null) return "";
    if (typeof v === "object") return csvEscape(JSON.stringify(v));
    return csvEscape(v);
  }).join(",");
  const body = rows.map((r) => line(keys.map((k) => (r && typeof r === "object" ? (r as Record<string, unknown>)[k] : r))));
  return `\uFEFF${[keys.map(csvEscape).join(","), ...body].join("\r\n")}`;
}

export default function Settings() {
  const { changeAdminCode, busy, signOut, resetConfig } = useAuth();
  const [settings, setSettings] = useState<ShopSettings | null>(null);
  const [shopName, setShopName] = useState("");
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState("");
  const [footer, setFooter] = useState("");
  const [coverage, setCoverage] = useState("14");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [formError, setFormError] = useState("");
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [code, setCode] = useState("");
  const [confirm, setConfirm] = useState("");
  const [codeError, setCodeError] = useState("");
  const [codeSaved, setCodeSaved] = useState(false);
  const [codeSaving, setCodeSaving] = useState(false);
  const [exportError, setExportError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [backup, setBackup] = useState<Record<string, unknown> | null>(null);
  const [sectionBusy, setSectionBusy] = useState("");

  useEffect(() => {
    supabase().from("shop_settings").select("shop_name,address,phone,receipt_footer,low_stock_coverage_days").eq("id", 1).single().then(({ data, error }) => {
      if (error) setLoadError(errorMessage(error));
      else {
        const s = data as ShopSettings;
        setSettings(s);
        setShopName(s.shop_name || "");
        setAddress(s.address || "");
        setPhone(s.phone || "");
        setFooter(s.receipt_footer || "");
        setCoverage(String(num(s.low_stock_coverage_days) || 14));
      }
      setLoading(false);
    });
  }, []);

  async function saveSettings(e: FormEvent) {
    e.preventDefault();
    setFormError("");
    setSaved(false);
    if (!shopName.trim()) return setFormError("Shop name is required for receipts and reports.");
    setSaving(true);
    try {
      const { error } = await supabase().rpc("update_shop_settings", {
        p_shop_name: shopName.trim(),
        p_address: address.trim() || null,
        p_phone: phone.trim() || null,
        p_receipt_footer: footer.trim() || null,
        p_low_stock_coverage_days: Math.max(1, Math.min(365, Math.trunc(num(coverage) || 14))),
      });
      if (error) throw error;
      setSaved(true);
      setSettings((s) => s ? { ...s, shop_name: shopName.trim(), address: address.trim() || null, phone: phone.trim() || null, receipt_footer: footer.trim() || null, low_stock_coverage_days: num(coverage) } : s);
      window.dispatchEvent(new CustomEvent("msm:refresh"));
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function updateCode(e: FormEvent) {
    e.preventDefault();
    setCodeError("");
    setCodeSaved(false);
    if (code !== confirm) return setCodeError("The two new codes do not match.");
    setCodeSaving(true);
    try {
      await changeAdminCode(code);
      setCode("");
      setConfirm("");
      setCodeSaved(true);
    } catch (err) {
      setCodeError(errorMessage(err));
    } finally {
      setCodeSaving(false);
    }
  }

  async function fetchBackup(): Promise<Record<string, unknown>> {
    if (backup) return backup;
    setExporting(true);
    setExportError("");
    try {
      const { data, error } = await supabase().rpc("export_business_data");
      if (error) throw error;
      const obj = data as Record<string, unknown>;
      if (!obj || typeof obj !== "object") throw new Error("The server returned no backup data.");
      setBackup(obj);
      return obj;
    } finally {
      setExporting(false);
    }
  }

  async function downloadFullBackup() {
    try {
      const data = await fetchBackup();
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      downloadBlob(JSON.stringify(data, null, 2), `shop-manager-backup-${stamp}.json`, "application/json;charset=utf-8");
    } catch (err) {
      setExportError(errorMessage(err));
    }
  }

  async function downloadSection(key: string) {
    setSectionBusy(key);
    setExportError("");
    try {
      const data = await fetchBackup();
      const rows = data[key];
      if (!Array.isArray(rows)) throw new Error("This export section is not available.");
      downloadBlob(rowsToCsv(rows), `${safeFileName(key)}-${new Date().toISOString().slice(0, 10)}.csv`, "text/csv;charset=utf-8");
    } catch (err) {
      setExportError(errorMessage(err));
    } finally {
      setSectionBusy("");
    }
  }

  async function downloadJsonSection(key: string) {
    setSectionBusy(key);
    setExportError("");
    try {
      const data = await fetchBackup();
      const rows = data[key];
      if (!Array.isArray(rows)) throw new Error("This export section is not available.");
      downloadBlob(JSON.stringify(rows, null, 2), `${safeFileName(key)}-${new Date().toISOString().slice(0, 10)}.json`, "application/json;charset=utf-8");
    } catch (err) {
      setExportError(errorMessage(err));
    } finally {
      setSectionBusy("");
    }
  }

  async function disconnect() {
    await signOut();
    resetConfig();
  }

  if (loading) return <Loading label="Loading shop settings…" />;

  return (
    <div>
      <PageHeader title="Settings" subtitle="Shop identity, receipt text, administrator security and complete business exports." />
      {loadError && <div className="mb-4"><ErrorBanner message={loadError} /></div>}

      <div className="grid gap-4 xl:grid-cols-2">
        <Card className="p-5">
          <h2 className="flex items-center gap-2 text-lg font-bold text-white"><Store size={19} className="text-mint" /> Shop &amp; receipt settings</h2>
          <form onSubmit={saveSettings} className="mt-4 space-y-3.5">
            {formError && <ErrorBanner message={formError} />}
            {saved && <div className="flex items-center gap-2 rounded-xl border border-mint/20 bg-mint/10 px-3.5 py-2.5 text-sm text-mint"><CheckCircle2 size={16} /> Shop settings saved.</div>}
            <Field label="Shop name"><Input value={shopName} onChange={(e) => setShopName(e.target.value)} required /></Field>
            <div className="grid gap-3.5 sm:grid-cols-2">
              <Field label="Phone number"><Input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" /></Field>
              <Field label="Low-stock coverage days" hint="Used in reorder suggestions and depletion estimates."><Input type="number" min={1} max={365} value={coverage} onChange={(e) => setCoverage(e.target.value)} /></Field>
            </div>
            <Field label="Shop address"><Textarea value={address} onChange={(e) => setAddress(e.target.value)} className="min-h-[70px]" /></Field>
            <Field label="Receipt footer message"><Input value={footer} onChange={(e) => setFooter(e.target.value)} placeholder="Thank you for shopping with us." /></Field>
            <Button type="submit" loading={saving} icon={<Save size={17} />}>Save shop settings</Button>
          </form>
          <div className="mt-4 grid grid-cols-2 gap-2 rounded-xl bg-ink/40 p-3 text-xs text-slate-500">
            <p>Currency: <b className="text-slate-300">PKR (Rs)</b></p><p>Timezone: <b className="text-slate-300">Asia/Karachi</b></p>
            <p>GST/VAT: <b className="text-slate-300">Not applied</b></p><p>Database: <b className="text-slate-300">Supabase PostgreSQL</b></p>
          </div>
        </Card>

        <Card className="p-5">
          <h2 className="flex items-center gap-2 text-lg font-bold text-white"><KeyRound size={19} className="text-mint" /> Administrator code</h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-400">Change the private code used to unlock the owner account. Supabase Auth stores it only as a secure hash; this app never stores or displays the code.</p>
          <form onSubmit={updateCode} className="mt-4 space-y-3.5">
            {codeError && <ErrorBanner message={codeError} />}
            {codeSaved && <div className="flex items-center gap-2 rounded-xl border border-mint/20 bg-mint/10 px-3.5 py-2.5 text-sm text-mint"><CheckCircle2 size={16} /> Administrator code updated.</div>}
            <Field label="New administrator code" hint="At least 8 characters. Avoid the initial setup code."><Input type="password" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="new-password" required /></Field>
            <Field label="Repeat new code"><Input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required /></Field>
            <Button type="submit" loading={codeSaving || busy} icon={<ShieldCheck size={17} />}>Update administrator code</Button>
          </form>
          <div className="mt-5 rounded-xl border border-line bg-ink/40 p-4 text-xs leading-relaxed text-slate-500">
            <p className="flex items-center gap-2 font-semibold text-slate-300"><AlertTriangle size={15} className="text-amber" /> Secure recovery procedure</p>
            <p className="mt-2">If the owner forgets the code, sign in to the shop's Supabase dashboard as the project owner. Open Authentication → Users, find the internal owner account (the email configured when this app connected), and reset its password. Then sign in to this app with the new code. Only the Supabase project owner can do this; no recovery secret is stored in the app or database.</p>
          </div>
        </Card>
      </div>

      <Card className="mt-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-white"><Database size={19} className="text-mint" /> Backups &amp; data export</h2>
            <p className="mt-1 max-w-3xl text-sm leading-relaxed text-slate-400">Download a complete JSON backup for safekeeping, or export any business record as CSV/JSON. A backup contains all shop data, including customer identity fields and audit history; store it privately.</p>
          </div>
          <Button loading={exporting} icon={<FileJson size={17} />} onClick={() => void downloadFullBackup()}>Download complete backup</Button>
        </div>
        {exportError && <div className="mt-3"><ErrorBanner message={exportError} /></div>}
        <div className="mt-4 grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {EXPORTS.map((x) => (
            <div key={x.key} className="flex items-center justify-between gap-3 rounded-xl border border-line bg-ink/35 px-3.5 py-3">
              <div className="min-w-0"><p className="truncate text-sm font-semibold text-white">{x.label}</p><p className="mt-0.5 truncate text-[11px] text-slate-500">{x.description}</p></div>
              <div className="flex shrink-0 gap-1">
                <Button size="sm" variant="ghost" className="px-2.5" loading={sectionBusy === x.key} onClick={() => void downloadSection(x.key)} title="Download CSV"><Download size={15} /></Button>
                <Button size="sm" variant="ghost" className="px-2.5 text-[11px]" onClick={() => void downloadJsonSection(x.key)} title="Download JSON">JSON</Button>
              </div>
            </div>
          ))}
        </div>
        <div className="mt-4 rounded-xl border border-amber/20 bg-amber/10 p-4 text-xs leading-relaxed text-amber/90">
          <p className="font-semibold text-amber">Free-tier backup warning</p>
          <p className="mt-1">The Supabase Free plan does not guarantee automatic database backups or point-in-time recovery. Download a complete backup regularly (at least after every busy week) and keep copies on a different device or cloud drive. A backup file plus the restoration guide in the repository is enough to move to a new Supabase project if hosting changes. See <span className="font-mono">docs/BACKUP_RESTORE.md</span> for the full restore procedure.</p>
        </div>
      </Card>

      <Card className="mt-4 p-5">
        <h2 className="flex items-center gap-2 text-lg font-bold text-white"><Unplug size={19} className="text-slate-400" /> This browser connection</h2>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-400">Disconnecting only removes the Supabase URL and public key from this browser. It does not delete any shop data, sales, customers or audit history.</p>
        <Button variant="secondary" className="mt-3" icon={<RefreshCw size={16} />} onClick={() => void disconnect()}>Sign out and disconnect this browser</Button>
      </Card>
    </div>
  );
}
