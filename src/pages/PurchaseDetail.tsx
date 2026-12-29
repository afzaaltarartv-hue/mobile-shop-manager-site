import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, CreditCard, PackageX, RotateCcw, Truck, WalletCards } from "lucide-react";
import { supabase } from "../lib/supabase";
import { useRefreshTick } from "../lib/hooks";
import { dateShort, dateTime, errorMessage, money, num, uid } from "../lib/format";
import type { Purchase, PurchaseItem } from "../types";
import { Badge, Button, Card, Empty, ErrorBanner, Field, Input, Loading, Modal, PageHeader, Select, Textarea } from "../components/ui";

interface PurchaseItemRow extends PurchaseItem {
  returned_quantity?: number;
}
interface PaymentRow {
  id: string;
  amount: number;
  method: string;
  reference: string | null;
  paid_at: string;
}
interface ReturnRow {
  id: string;
  product_name: string;
  quantity: number;
  unit_cost: number;
  total: number;
  reason: string | null;
  created_at: string;
}

export default function PurchaseDetail() {
  const { purchaseId } = useParams();
  const navigate = useNavigate();
  const tick = useRefreshTick(["purchases", "purchase_items", "payments", "vendors"]);
  const [reload, setReload] = useState(0);
  const [purchase, setPurchase] = useState<Purchase | null>(null);
  const [items, setItems] = useState<PurchaseItemRow[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [returns, setReturns] = useState<ReturnRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [payOpen, setPayOpen] = useState(false);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState("cash");
  const [payRef, setPayRef] = useState("");
  const [payError, setPayError] = useState("");
  const [paySaving, setPaySaving] = useState(false);
  const [payRequest, setPayRequest] = useState(() => uid());
  const [returnItem, setReturnItem] = useState<PurchaseItemRow | null>(null);
  const [returnQty, setReturnQty] = useState("1");
  const [returnReason, setReturnReason] = useState("");
  const [returnError, setReturnError] = useState("");
  const [returnSaving, setReturnSaving] = useState(false);

  useEffect(() => {
    if (!purchaseId) return;
    let active = true;
    setLoading(true);
    setError("");
    (async () => {
      try {
        const sb = supabase();
        const [p, its, pays, rets] = await Promise.all([
          sb.from("purchases_view").select("*").eq("id", purchaseId).single(),
          sb.from("purchase_items_view").select("*").eq("purchase_id", purchaseId).order("created_at"),
          sb.from("payments").select("id,amount,method,reference,paid_at").eq("purchase_id", purchaseId).eq("direction", "out").order("paid_at"),
          sb.from("purchase_returns_view").select("*").eq("purchase_id", purchaseId).order("created_at", { ascending: false }),
        ]);
        if (p.error) throw p.error;
        if (its.error) throw its.error;
        if (pays.error) throw pays.error;
        if (rets.error && rets.error.code !== "42P01") throw rets.error;
        if (!active) return;
        setPurchase(p.data as Purchase);
        setItems((its.data as PurchaseItemRow[]) || []);
        setPayments((pays.data as PaymentRow[]) || []);
        setReturns((rets.data as ReturnRow[]) || []);
      } catch (err) {
        if (active) setError(errorMessage(err));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [purchaseId, tick, reload]);

  const returnable = useMemo(() => item_returnable(items), [items]);

  async function payVendor(e: FormEvent) {
    e.preventDefault();
    if (!purchase) return;
    setPayError("");
    const amount = num(payAmount);
    if (amount <= 0) return setPayError("Enter an amount greater than zero.");
    if (amount > num(purchase.balance) + 0.009) return setPayError(`This payment cannot exceed the invoice balance of ${money(purchase.balance)}.`);
    setPaySaving(true);
    try {
      const { error: err } = await supabase().rpc("pay_vendor", {
        p_vendor_id: purchase.vendor_id,
        p_purchase_id: purchase.id,
        p_amount: amount,
        p_method: payMethod,
        p_reference: payRef.trim() || null,
        p_client_request_id: payRequest,
      });
      if (err) throw err;
      setPayOpen(false);
      setPayAmount("");
      setPayRef("");
      setPayRequest(uid());
      setReload((n) => n + 1);
    } catch (err) {
      setPayError(errorMessage(err));
    } finally {
      setPaySaving(false);
    }
  }

  async function submitReturn(e: FormEvent) {
    e.preventDefault();
    if (!purchase || !returnItem || !purchaseId) return;
    setReturnError("");
    const qty = num(returnQty);
    const max = Math.max(0, num(returnItem.quantity) - num(returnItem.returned_quantity));
    if (!Number.isInteger(qty) || qty <= 0) return setReturnError("Enter a whole number of units to return.");
    if (qty > max) return setReturnError(`Only ${max} units of this item can still be returned.`);
    if (!returnReason.trim()) return setReturnError("Enter the reason for the supplier return.");
    setReturnSaving(true);
    try {
      const { error: err } = await supabase().rpc("create_purchase_return", {
        p_purchase_id: purchase.id,
        p_product_id: returnItem.product_id,
        p_quantity: qty,
        p_reason: returnReason.trim(),
      });
      if (err) throw err;
      setReturnItem(null);
      setReturnReason("");
      setReturnQty("1");
      setReload((n) => n + 1);
    } catch (err) {
      setReturnError(errorMessage(err));
    } finally {
      setReturnSaving(false);
    }
  }

  if (loading && !purchase) return <Loading label="Loading purchase…" />;
  if (error && !purchase) return <div><ErrorBanner message={error} /><div className="mt-4"><Button variant="secondary" onClick={() => navigate("/purchases")}>Back to Purchases</Button></div></div>;
  if (!purchase) return <Empty title="Purchase not found" />;

  return (
    <div>
      <PageHeader
        title="Purchase invoice"
        subtitle={`${purchase.vendor_name} · ${dateShort(purchase.purchase_date)}${purchase.invoice_no ? ` · Invoice ${purchase.invoice_no}` : ""}`}
        actions={
          <>
            <Button variant="secondary" icon={<ArrowLeft size={17} />} onClick={() => navigate("/purchases")}>Purchases</Button>
            <Button variant="secondary" icon={<Truck size={17} />} onClick={() => navigate(`/vendors/${purchase.vendor_id}`)}>Vendor khata</Button>
            {num(purchase.balance) > 0 && <Button icon={<WalletCards size={17} />} onClick={() => { setPayAmount(String(num(purchase.balance))); setPayMethod("cash"); setPayRef(""); setPayError(""); setPayRequest(uid()); setPayOpen(true); }}>Pay vendor</Button>}
          </>
        }
      />
      {error && <div className="mb-4"><ErrorBanner message={error} /></div>}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="p-4"><p className="text-xs text-slate-500">Invoice total</p><p className="mt-1 text-2xl font-bold text-white">{money(purchase.total)}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Paid so far</p><p className="mt-1 text-2xl font-bold text-mint">{money(purchase.amount_paid)}</p><p className="mt-1 text-[11px] text-slate-600">Supplier returns reduce the invoice balance separately.</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Remaining payable</p><p className="mt-1 text-2xl font-bold text-amber">{money(purchase.balance)}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Items / units</p><p className="mt-1 text-2xl font-bold text-white">{items.length} <span className="text-base font-medium text-slate-500">/ {items.reduce((s, i) => s + num(i.quantity), 0)}</span></p></Card>
      </div>

      <Card className="mt-4 p-4">
        <h2 className="font-bold text-white">Items received</h2>
        <div className="table-wrap mt-3">
          <table className="data-table">
            <thead><tr><th>Product</th><th className="text-right">Qty</th><th className="text-right">Returned</th><th className="text-right">Unit cost</th><th className="text-right">Line total</th><th></th></tr></thead>
            <tbody>
              {items.map((i) => {
                const left = Math.max(0, num(i.quantity) - num(i.returned_quantity));
                return (
                  <tr key={i.id || i.product_id}>
                    <td><p className="font-semibold text-white">{i.product_name}</p></td>
                    <td className="text-right">{num(i.quantity)}</td>
                    <td className="text-right text-slate-400">{num(i.returned_quantity)}</td>
                    <td className="text-right">{money(i.unit_cost)}</td>
                    <td className="text-right font-semibold text-white">{money(i.line_total)}</td>
                    <td className="text-right">{left > 0 && <Button size="sm" variant="ghost" icon={<RotateCcw size={14} />} onClick={() => { setReturnItem(i); setReturnQty("1"); setReturnReason(""); setReturnError(""); }}>Return</Button>}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot><tr><td colSpan={4} className="text-right">Invoice total</td><td className="text-right">{money(purchase.total)}</td><td /></tr></tfoot>
          </table>
        </div>
        {purchase.notes && <p className="mt-3 rounded-xl bg-ink/45 p-3 text-sm text-slate-400">{purchase.notes}</p>}
      </Card>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <Card className="p-4">
          <h2 className="flex items-center gap-2 font-bold text-white"><CreditCard size={17} className="text-mint" /> Payments on this invoice</h2>
          {payments.length === 0 ? (
            <p className="mt-3 rounded-xl border border-dashed border-line px-4 py-5 text-center text-sm text-slate-500">No payment has been made on this invoice. The full amount sits in vendor payable.</p>
          ) : (
            <div className="mt-3 divide-y divide-line/60">
              {payments.map((p) => (
                <div key={p.id} className="flex justify-between gap-3 py-3">
                  <div><p className="font-semibold text-white">{money(p.amount)} · {p.method.replace("_", " ")}</p><p className="mt-0.5 text-xs text-slate-500">{dateTime(p.paid_at)}{p.reference ? ` · Ref ${p.reference}` : ""}</p></div>
                  <Badge tone="green">Paid out</Badge>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-4">
          <h2 className="flex items-center gap-2 font-bold text-white"><PackageX size={17} className="text-amber" /> Supplier returns</h2>
          {returns.length === 0 ? (
            <p className="mt-3 rounded-xl border border-dashed border-line px-4 py-5 text-center text-sm text-slate-500">No items have been returned to this supplier.</p>
          ) : (
            <div className="mt-3 divide-y divide-line/60">
              {returns.map((r) => (
                <div key={r.id} className="flex justify-between gap-3 py-3">
                  <div><p className="font-semibold text-white">{r.product_name} × {r.quantity}</p><p className="mt-0.5 text-xs text-slate-500">{dateTime(r.created_at)} · {r.reason || "No reason recorded"}</p></div>
                  <p className="shrink-0 font-semibold text-amber">− {money(r.total)}</p>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <Modal open={payOpen} onClose={() => setPayOpen(false)} title="Pay vendor" footer={
        <>
          <Button variant="ghost" onClick={() => setPayOpen(false)}>Cancel</Button>
          <Button type="submit" form="vendor-pay-form" loading={paySaving} icon={<WalletCards size={17} />}>Record payment</Button>
        </>
      }>
        <form id="vendor-pay-form" onSubmit={payVendor} className="space-y-4">
          {payError && <ErrorBanner message={payError} />}
          <div className="rounded-xl bg-ink/45 p-3 text-sm"><span className="text-slate-400">Invoice balance:</span> <b className="text-amber">{money(purchase.balance)}</b></div>
          <Field label="Amount paid (PKR)"><Input type="number" min="0.01" max={num(purchase.balance)} step="0.01" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} required autoFocus className="text-lg font-bold" /></Field>
          <Field label="Payment method">
            <Select value={payMethod} onChange={(e) => setPayMethod(e.target.value)}><option value="cash">Cash</option><option value="easypaisa">Easypaisa</option><option value="jazzcash">JazzCash</option><option value="bank_transfer">Bank transfer</option></Select>
          </Field>
          {payMethod !== "cash" && <Field label="Transaction reference (optional)"><Input value={payRef} onChange={(e) => setPayRef(e.target.value)} /></Field>}
          <p className="text-xs text-slate-500">The payment reduces the invoice balance and vendor payable, and is counted as cash out only when the method is cash.</p>
        </form>
      </Modal>

      <Modal open={!!returnItem} onClose={() => setReturnItem(null)} title={`Return to supplier · ${returnItem?.product_name || ""}`} footer={
        <>
          <Button variant="ghost" onClick={() => setReturnItem(null)}>Cancel</Button>
          <Button type="submit" form="return-form" loading={returnSaving} variant="amber" icon={<RotateCcw size={17} />}>Record return</Button>
        </>
      }>
        <form id="return-form" onSubmit={submitReturn} className="space-y-4">
          {returnError && <ErrorBanner message={returnError} />}
          <div className="rounded-xl bg-ink/45 p-3 text-sm">
            <span className="text-slate-400">Purchased:</span> <b className="text-white">{num(returnItem?.quantity)}</b>
            <span className="ml-3 text-slate-400">Already returned:</span> <b className="text-white">{num(returnItem?.returned_quantity)}</b>
          </div>
          <Field label="Quantity returned"><Input type="number" min={1} max={Math.max(0, num(returnItem?.quantity) - num(returnItem?.returned_quantity))} step={1} value={returnQty} onChange={(e) => setReturnQty(e.target.value)} required /></Field>
          <Field label="Reason"><Textarea value={returnReason} onChange={(e) => setReturnReason(e.target.value)} required placeholder="e.g. defective on arrival, wrong model" /></Field>
          <p className="text-xs leading-relaxed text-slate-500">This removes the returned units from inventory and reduces what you owe the vendor by the original purchase cost. If the invoice was already paid, the vendor balance becomes an advance.</p>
        </form>
      </Modal>
    </div>
  );
}

function item_returnable(items: PurchaseItemRow[]): PurchaseItemRow[] {
  return items.filter((i) => num(i.quantity) - num(i.returned_quantity) > 0);
}
