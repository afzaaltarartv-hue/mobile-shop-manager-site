import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Minus, PackagePlus, Plus, ReceiptText, Search, Trash2, Truck } from "lucide-react";
import { supabase } from "../lib/supabase";
import { useDebounced, useRefreshTick } from "../lib/hooks";
import { dateRangeFor, dateShort, errorMessage, karachiToday, money, num, uid } from "../lib/format";
import type { Product, Purchase, Vendor } from "../types";
import { Badge, Button, Card, Empty, ErrorBanner, Field, Input, Loading, Modal, PageHeader, SearchBox, Select, Textarea } from "../components/ui";

interface PurchaseLine {
  product_id: string;
  name: string;
  sku: string;
  quantity: string;
  unit_cost: string;
}

function clean(v: string): string {
  return v.replace(/[,%()*]/g, " ").replace(/\s+/g, " ").trim();
}

export default function Purchases() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tick = useRefreshTick(["purchases", "products", "product_stock", "vendors"]);
  const [reload, setReload] = useState(0);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [preset, setPreset] = useState("all");
  const [customFrom, setCustomFrom] = useState(karachiToday());
  const [customTo, setCustomTo] = useState(karachiToday());
  const [open, setOpen] = useState(false);
  const [vendorId, setVendorId] = useState("");
  const [invoiceNo, setInvoiceNo] = useState("");
  const [purchaseDate, setPurchaseDate] = useState(karachiToday());
  const [notes, setNotes] = useState("");
  const [amountPaid, setAmountPaid] = useState("0");
  const [method, setMethod] = useState("cash");
  const [reference, setReference] = useState("");
  const [lines, setLines] = useState<PurchaseLine[]>([]);
  const [productSearch, setProductSearch] = useState("");
  const debouncedProduct = useDebounced(productSearch, 200);
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [requestId, setRequestId] = useState(() => uid());

  useEffect(() => {
    if (params.get("new")) {
      openNew();
      const preselect = params.get("vendor");
      if (preselect) setVendorId(preselect);
      setParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.get("new")]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    (async () => {
      try {
        const sb = supabase();
        const purchasesAll: Purchase[] = [];
        for (let from = 0; ; from += 1000) {
          const { data, error: err } = await sb.from("purchases_view").select("*").order("purchase_date", { ascending: false }).order("created_at", { ascending: false }).range(from, from + 999);
          if (err) throw err;
          const chunk = (data as Purchase[]) || [];
          purchasesAll.push(...chunk);
          if (chunk.length < 1000) break;
        }
        const [vens, prods] = await Promise.all([
          sb.from("vendor_balances").select("id,name,company,phone,address,opening_balance,balance,active").eq("active", true).order("name"),
          sb.from("product_catalog_admin").select("*").eq("active", true).order("name"),
        ]);
        if (vens.error) throw vens.error;
        if (prods.error) throw prods.error;
        if (!active) return;
        setPurchases(purchasesAll);
        setVendors((vens.data as Vendor[]) || []);
        setProducts((prods.data as Product[]) || []);
      } catch (err) {
        if (active) setError(errorMessage(err));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [tick, reload]);

  function openNew() {
    setVendorId("");
    setInvoiceNo("");
    setPurchaseDate(karachiToday());
    setNotes("");
    setAmountPaid("0");
    setMethod("cash");
    setReference("");
    setLines([]);
    setProductSearch("");
    setFormError("");
    setRequestId(uid());
    setOpen(true);
  }

  function closeNew() {
    setOpen(false);
  }

  function addProduct(p: Product) {
    setLines((prev) => {
      const found = prev.find((l) => l.product_id === p.id);
      if (found) return prev.map((l) => (l.product_id === p.id ? { ...l, quantity: String(num(l.quantity) + 1) } : l));
      return [...prev, { product_id: p.id, name: p.name, sku: p.sku, quantity: "1", unit_cost: String(num(p.wholesale_price)) }];
    });
  }

  function updateLine(id: string, patch: Partial<PurchaseLine>) {
    setLines((prev) => prev.map((l) => (l.product_id === id ? { ...l, ...patch } : l)));
  }

  function removeLine(id: string) {
    setLines((prev) => prev.filter((l) => l.product_id !== id));
  }

  const total = useMemo(() => lines.reduce((sum, l) => sum + num(l.quantity) * num(l.unit_cost), 0), [lines]);
  const paidNum = num(amountPaid);
  const remaining = Math.max(0, total - paidNum);

  const productMatches = useMemo(() => {
    const term = clean(debouncedProduct).toLowerCase();
    if (!term) return products.slice(0, 8);
    return products.filter((p) => [p.name, p.sku, p.brand_name, p.model].some((v) => (v || "").toLowerCase().includes(term))).slice(0, 12);
  }, [products, debouncedProduct]);

  async function savePurchase(e: FormEvent) {
    e.preventDefault();
    setFormError("");
    if (!vendorId) return setFormError("Select the vendor.");
    if (!purchaseDate) return setFormError("Choose the purchase date.");
    if (!lines.length) return setFormError("Add at least one product to the purchase.");
    for (const l of lines) {
      if (!Number.isInteger(num(l.quantity)) || num(l.quantity) <= 0) return setFormError(`Quantity for ${l.name} must be a whole number greater than zero.`);
      if (num(l.unit_cost) < 0) return setFormError(`Wholesale cost for ${l.name} cannot be negative.`);
    }
    if (paidNum < 0) return setFormError("Amount paid cannot be negative.");
    if (paidNum > total + 0.009) return setFormError("Amount paid cannot be greater than the purchase total.");
    setSaving(true);
    try {
      const { data, error: err } = await supabase().rpc("create_purchase", {
        p_vendor_id: vendorId,
        p_invoice_no: invoiceNo.trim() || null,
        p_purchase_date: purchaseDate,
        p_items: lines.map((l) => ({ product_id: l.product_id, quantity: Number(l.quantity), unit_cost: num(l.unit_cost) })),
        p_amount_paid: paidNum,
        p_payment_method: method,
        p_payment_reference: reference.trim() || null,
        p_notes: notes.trim() || null,
        p_client_request_id: requestId,
      });
      if (err) throw err;
      const row = data as Purchase;
      const id = row?.id;
      setOpen(false);
      setReload((n) => n + 1);
      if (id) navigate(`/purchases/${id}`);
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const range = useMemo(() => {
    if (preset === "custom") return { from: customFrom || "2000-01-01", to: customTo || karachiToday() };
    return dateRangeFor(preset);
  }, [preset, customFrom, customTo]);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return purchases.filter((p) => {
      if (p.purchase_date < range.from || p.purchase_date > range.to) return false;
      if (!term) return true;
      return [p.vendor_name, p.invoice_no, String(p.id)].some((v) => (v || "").toLowerCase().includes(term));
    });
  }, [purchases, query, range]);

  const rangeTotals = useMemo(() => ({
    total: filtered.reduce((s, p) => s + num(p.total), 0),
    paid: filtered.reduce((s, p) => s + num(p.amount_paid), 0),
    due: filtered.reduce((s, p) => s + Math.max(0, num(p.balance)), 0),
  }), [filtered]);

  return (
    <div>
      <PageHeader
        title="Purchases"
        subtitle="Stock bought from vendors, supplier invoices and payable balances."
        actions={<Button icon={<PackagePlus size={18} />} onClick={openNew}>New purchase</Button>}
      />
      {error && <div className="mb-4"><ErrorBanner message={error} onRetry={() => setReload((n) => n + 1)} /></div>}

      <Card className="p-4">
        <div className="grid gap-3 md:grid-cols-[1fr_180px_auto]">
          <SearchBox value={query} onChange={setQuery} placeholder="Search vendor, invoice number…" />
          <Select value={preset} onChange={(e) => setPreset(e.target.value)} aria-label="Purchase date filter">
            <option value="all">All time</option>
            <option value="today">Today</option>
            <option value="week">This week</option>
            <option value="month">This month</option>
            <option value="year">This year</option>
            <option value="custom">Custom range</option>
          </Select>
          <div className="flex items-center gap-2 text-sm text-slate-400"><Truck size={16} className="text-mint" /> {filtered.length} invoices</div>
        </div>
        {preset === "custom" && (
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <Field label="From"><Input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} /></Field>
            <Field label="To"><Input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} /></Field>
          </div>
        )}
        <div className="mt-3 grid grid-cols-3 gap-2 border-t border-line pt-3 text-sm">
          <div><span className="text-slate-500">Purchases </span><b className="text-white">{money(rangeTotals.total)}</b></div>
          <div><span className="text-slate-500">Paid </span><b className="text-mint">{money(rangeTotals.paid)}</b></div>
          <div><span className="text-slate-500">Payable </span><b className="text-amber">{money(rangeTotals.due)}</b></div>
        </div>
      </Card>

      {loading ? (
        <Loading />
      ) : filtered.length === 0 ? (
        <div className="mt-4"><Empty title={purchases.length ? "No purchases in this period" : "No purchases recorded"} text="Record a supplier invoice when new stock arrives. Inventory and vendor khata update automatically." action={<Button icon={<PackagePlus size={17} />} onClick={openNew}>Record purchase</Button>} /></div>
      ) : (
        <div className="table-wrap mt-4 bg-panel/60">
          <table className="data-table">
            <thead><tr><th>Date</th><th>Vendor / invoice</th><th className="text-right">Total</th><th className="text-right">Paid</th><th className="text-right">Balance</th><th></th></tr></thead>
            <tbody>
              {filtered.map((p) => (
                <tr key={p.id}>
                  <td className="whitespace-nowrap text-slate-300">{dateShort(p.purchase_date)}</td>
                  <td><p className="font-semibold text-white">{p.vendor_name}</p><p className="mt-0.5 text-xs text-slate-500">Invoice {p.invoice_no || "—"}</p></td>
                  <td className="text-right font-semibold text-white">{money(p.total)}</td>
                  <td className="text-right text-mint">{money(p.amount_paid)}</td>
                  <td className="text-right"><Badge tone={num(p.balance) > 0 ? "amber" : "green"}>{money(p.balance)}</Badge></td>
                  <td className="text-right"><Button size="sm" variant="secondary" onClick={() => navigate(`/purchases/${p.id}`)}>Open</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={open} onClose={closeNew} title="Record purchase" wide footer={
        <>
          <Button variant="ghost" onClick={closeNew}>Cancel</Button>
          <Button type="submit" form="purchase-form" loading={saving} icon={<PackagePlus size={17} />}>Save purchase</Button>
        </>
      }>
        <form id="purchase-form" onSubmit={savePurchase} className="space-y-4">
          {formError && <ErrorBanner message={formError} />}
          <div className="grid gap-3.5 sm:grid-cols-3">
            <Field label="Vendor" className="sm:col-span-2">
              <Select value={vendorId} onChange={(e) => setVendorId(e.target.value)} required>
                <option value="">Select vendor</option>
                {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}{v.company ? ` · ${v.company}` : ""}</option>)}
              </Select>
            </Field>
            <Field label="Purchase date"><Input type="date" value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} required /></Field>
            <Field label="Invoice number (optional)"><Input value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} placeholder="Supplier invoice / bill no" /></Field>
            <Field label="Amount paid now (PKR)">
              <Input type="number" min={0} max={total} step="0.01" value={amountPaid} onChange={(e) => setAmountPaid(e.target.value)} inputMode="decimal" />
            </Field>
            <Field label="Payment method">
              <Select value={method} onChange={(e) => setMethod(e.target.value)}>
                <option value="cash">Cash</option><option value="easypaisa">Easypaisa</option><option value="jazzcash">JazzCash</option><option value="bank_transfer">Bank transfer</option>
              </Select>
            </Field>
            {paidNum > 0 && method !== "cash" && (
              <Field label="Payment reference"><Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Transaction ID" /></Field>
            )}
          </div>

          <div className="rounded-2xl border border-line bg-ink/35 p-3.5">
            <p className="mb-2 text-sm font-semibold text-white">Add products to this purchase</p>
            <SearchBox value={productSearch} onChange={setProductSearch} placeholder="Search product name, SKU or brand…" />
            <div className="mt-2 grid max-h-44 gap-1.5 overflow-y-auto sm:grid-cols-2">
              {productMatches.map((p) => (
                <button key={p.id} type="button" onClick={() => addProduct(p)} className="flex items-center justify-between gap-2 rounded-xl border border-line bg-panel/60 px-3 py-2.5 text-left hover:border-mint/40">
                  <span className="min-w-0"><span className="block truncate text-sm font-medium text-white">{p.name}</span><span className="text-[11px] text-slate-500">{p.sku} · stock {num(p.quantity)} · last cost {money(p.wholesale_price)}</span></span>
                  <Plus size={17} className="shrink-0 text-mint" />
                </button>
              ))}
              {productMatches.length === 0 && <p className="text-xs text-slate-500">No product matches. Add the product first from Products.</p>}
            </div>
          </div>

          {lines.length > 0 && (
            <div className="space-y-2">
              {lines.map((l) => (
                <div key={l.product_id} className="grid grid-cols-[1fr_84px_112px_auto] items-center gap-2 rounded-xl border border-line bg-ink/40 p-2.5">
                  <div className="min-w-0"><p className="truncate text-sm font-semibold text-white">{l.name}</p><p className="text-[11px] text-slate-500">{l.sku}</p></div>
                  <Input type="number" min={1} step={1} value={l.quantity} onChange={(e) => updateLine(l.product_id, { quantity: e.target.value })} className="min-h-[42px] px-2 py-1.5 text-center" aria-label={`Quantity of ${l.name}`} />
                  <Input type="number" min={0} step="0.01" value={l.unit_cost} onChange={(e) => updateLine(l.product_id, { unit_cost: e.target.value })} className="min-h-[42px] px-2 py-1.5 text-right" aria-label={`Unit cost of ${l.name}`} />
                  <button type="button" onClick={() => removeLine(l.product_id)} className="rounded-lg p-2 text-slate-500 hover:bg-red-500/10 hover:text-red-300" aria-label={`Remove ${l.name}`}><Trash2 size={17} /></button>
                </div>
              ))}
              <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl bg-ink/45 px-4 py-3">
                <div><p className="text-xs text-slate-500">Purchase total</p><p className="text-xl font-extrabold text-white">{money(total)}</p></div>
                <div className="text-right"><p className="text-xs text-slate-500">Paid now</p><p className="font-semibold text-mint">{money(paidNum)}</p></div>
                <div className="text-right"><p className="text-xs text-slate-500">Added to vendor payable</p><p className="font-semibold text-amber">{money(remaining)}</p></div>
              </div>
            </div>
          )}

          <Field label="Notes (optional)"><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} className="min-h-[70px]" /></Field>
          <p className="text-xs leading-relaxed text-slate-500">Saving this purchase adds stock immediately, preserves the old purchase prices in history, records the vendor payable and counts only the amount actually paid as cash out.</p>
        </form>
      </Modal>
    </div>
  );
}
