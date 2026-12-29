import { useEffect, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, MessageCircle, PackagePlus, Phone, Printer, Truck, WalletCards } from "lucide-react";
import { supabase } from "../lib/supabase";
import { useRefreshTick } from "../lib/hooks";
import { dateShort, dateTime, errorMessage, karachiToday, money, num, uid } from "../lib/format";
import type { Purchase, Vendor } from "../types";
import { Badge, Button, Card, Empty, ErrorBanner, Field, Input, Loading, Modal, PageHeader, Select, Textarea } from "../components/ui";

interface VendorPaymentRow {
  id: string;
  amount: number;
  method: string;
  reference: string | null;
  paid_at: string;
  purchase_id: string | null;
  received_by_name?: string | null;
}
interface LedgerRow {
  id: string;
  entry_type: string;
  amount: number;
  balance_after: number;
  notes: string | null;
  created_at: string;
}

export default function VendorDetail() {
  const { vendorId } = useParams();
  const navigate = useNavigate();
  const tick = useRefreshTick(["vendors", "purchases", "payments"]);
  const [reload, setReload] = useState(0);
  const [vendor, setVendor] = useState<Vendor | null>(null);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [payments, setPayments] = useState<VendorPaymentRow[]>([]);
  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [shop, setShop] = useState<{ shop_name: string; address: string | null; phone: string | null; receipt_footer: string | null } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [payOpen, setPayOpen] = useState(false);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState("cash");
  const [payRef, setPayRef] = useState("");
  const [payError, setPayError] = useState("");
  const [paySaving, setPaySaving] = useState(false);
  const [payRequest, setPayRequest] = useState(() => uid());

  useEffect(() => {
    if (!vendorId) return;
    let active = true;
    setLoading(true);
    setError("");
    (async () => {
      try {
        const sb = supabase();
        const [v, purch, pays, led, settings] = await Promise.all([
          sb.from("vendor_balances").select("*").eq("id", vendorId).single(),
          sb.from("purchases_view").select("*").eq("vendor_id", vendorId).order("purchase_date", { ascending: false }),
          sb.from("vendor_payment_history").select("*").eq("vendor_id", vendorId).order("paid_at", { ascending: false }),
          sb.from("vendor_ledger").select("id,entry_type,amount,balance_after,notes,created_at").eq("vendor_id", vendorId).order("created_at"),
          sb.from("shop_settings").select("shop_name,address,phone,receipt_footer").eq("id", 1).maybeSingle(),
        ]);
        if (v.error) throw v.error;
        if (purch.error) throw purch.error;
        if (pays.error) throw pays.error;
        if (led.error) throw led.error;
        if (!active) return;
        setVendor(v.data as Vendor);
        setPurchases((purch.data as Purchase[]) || []);
        setPayments((pays.data as VendorPaymentRow[]) || []);
        setLedger((led.data as LedgerRow[]) || []);
        setShop(settings.data as typeof shop);
      } catch (err) {
        if (active) setError(errorMessage(err));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [vendorId, tick, reload]);

  function statement(): string {
    if (!vendor) return "";
    const lines = [
      `*${shop?.shop_name || "Shop"}* — Vendor statement`,
      `Vendor: ${vendor.name}`,
      vendor.company ? `Company: ${vendor.company}` : "",
      `Date: ${karachiToday()}`,
      "",
      `Opening balance: ${money(vendor.opening_balance)}`,
      `Total purchases: ${money(vendor.total_purchases)}`,
      `Total payments: ${money(vendor.total_payments)}`,
      `Outstanding payable: ${money(vendor.balance)}`,
      "",
      purchases.slice(0, 15).map((p) => `Purchase ${p.purchase_date}${p.invoice_no ? ` #${p.invoice_no}` : ""}: ${money(p.total)} (paid ${money(p.amount_paid)})`).join("\n"),
      "",
      shop?.receipt_footer || "Thank you.",
    ];
    return lines.filter(Boolean).join("\n");
  }

  async function payVendor(e: FormEvent) {
    e.preventDefault();
    if (!vendor) return;
    setPayError("");
    const amount = num(payAmount);
    if (amount <= 0) return setPayError("Enter an amount greater than zero.");
    if (amount > num(vendor.balance) + 0.009) return setPayError(`Payment cannot exceed the outstanding payable of ${money(vendor.balance)}.`);
    setPaySaving(true);
    try {
      const { error: err } = await supabase().rpc("pay_vendor", {
        p_vendor_id: vendor.id,
        p_purchase_id: null,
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

  if (loading && !vendor) return <Loading label="Loading vendor khata…" />;
  if (error && !vendor) return <div><ErrorBanner message={error} /><div className="mt-4"><Button variant="secondary" onClick={() => navigate("/vendors")}>Back to Vendor Khata</Button></div></div>;
  if (!vendor) return <Empty title="Vendor not found" action={<Button onClick={() => navigate("/vendors")}>Back</Button>} />;

  return (
    <div>
      <PageHeader
        title={vendor.name}
        subtitle={[vendor.company, vendor.phone].filter(Boolean).join(" · ") || "Vendor account"}
        actions={
          <>
            <Button variant="secondary" icon={<ArrowLeft size={17} />} onClick={() => navigate("/vendors")}>Vendors</Button>
            <Button variant="secondary" icon={<PackagePlus size={17} />} onClick={() => navigate(`/purchases?new=1&vendor=${vendor.id}`)}>New purchase</Button>
            {num(vendor.balance) > 0 && <Button icon={<WalletCards size={17} />} onClick={() => { setPayAmount(String(num(vendor.balance))); setPayMethod("cash"); setPayRef(""); setPayError(""); setPayRequest(uid()); setPayOpen(true); }}>Pay vendor</Button>}
          </>
        }
      />
      {error && <div className="mb-4"><ErrorBanner message={error} /></div>}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="p-4"><p className="text-xs text-slate-500">Opening payable</p><p className="mt-1 text-xl font-bold text-white">{money(vendor.opening_balance)}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Total purchases</p><p className="mt-1 text-xl font-bold text-white">{money(vendor.total_purchases)}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Total payments</p><p className="mt-1 text-xl font-bold text-mint">{money(vendor.total_payments)}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Current balance</p><p className={`mt-1 text-xl font-bold ${num(vendor.balance) > 0 ? "text-amber" : "text-mint"}`}>{num(vendor.balance) < 0 ? `${money(Math.abs(num(vendor.balance)))} advance` : money(vendor.balance)}</p></Card>
      </div>

      <Card className="mt-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1 text-sm">
            {vendor.phone && <p className="flex items-center gap-2 text-slate-300"><Phone size={15} className="text-mint" /> {vendor.phone}</p>}
            {vendor.address && <p className="text-slate-400">{vendor.address}</p>}
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" icon={<Printer size={16} />} onClick={() => window.print()}>Print statement</Button>
            <Button variant="secondary" icon={<MessageCircle size={16} />} onClick={() => window.open(`https://wa.me/${(vendor.phone || "").replace(/\D/g, "")}?text=${encodeURIComponent(statement())}`, "_blank", "noopener,noreferrer")}>WhatsApp</Button>
          </div>
        </div>
      </Card>

      <div className="mt-4 grid gap-4 xl:grid-cols-[1.25fr_.75fr]">
        <Card className="p-4">
          <h2 className="flex items-center gap-2 font-bold text-white"><Truck size={17} className="text-mint" /> Purchase history</h2>
          {purchases.length === 0 ? (
            <p className="mt-3 rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-slate-500">No purchases from this vendor yet.</p>
          ) : (
            <div className="table-wrap mt-3">
              <table className="data-table min-w-[600px]">
                <thead><tr><th>Date</th><th>Invoice</th><th className="text-right">Total</th><th className="text-right">Paid</th><th className="text-right">Balance</th><th></th></tr></thead>
                <tbody>
                  {purchases.map((p) => (
                    <tr key={p.id}>
                      <td className="whitespace-nowrap">{dateShort(p.purchase_date)}</td>
                      <td>{p.invoice_no || "—"}</td>
                      <td className="text-right font-semibold text-white">{money(p.total)}</td>
                      <td className="text-right text-mint">{money(num(p.total) - num(p.balance))}</td>
                      <td className="text-right"><Badge tone={num(p.balance) > 0 ? "amber" : "green"}>{money(p.balance)}</Badge></td>
                      <td className="text-right"><Button size="sm" variant="secondary" onClick={() => navigate(`/purchases/${p.id}`)}>Open</Button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <div className="space-y-4">
          <Card className="p-4">
            <h2 className="font-bold text-white">Payments made</h2>
            {payments.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500">No vendor payments yet.</p>
            ) : (
              <div className="mt-3 divide-y divide-line/60">
                {payments.map((p) => (
                  <div key={p.id} className="py-3">
                    <div className="flex justify-between gap-2"><p className="font-semibold text-mint">{money(p.amount)}</p><span className="text-xs capitalize text-slate-500">{p.method.replace("_", " ")}</span></div>
                    <p className="mt-0.5 text-xs text-slate-500">{dateTime(p.paid_at)}{p.received_by_name ? ` · by ${p.received_by_name}` : ""}</p>
                    {p.reference && <p className="text-xs text-slate-600">Ref: {p.reference}</p>}
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-4">
            <h2 className="font-bold text-white">Vendor ledger</h2>
            {ledger.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500">No ledger entries.</p>
            ) : (
              <div className="mt-3 max-h-[360px] space-y-2.5 overflow-y-auto pr-1">
                {ledger.map((l) => (
                  <div key={l.id} className="flex justify-between gap-3 border-b border-line/50 pb-2.5 text-sm">
                    <div><p className="capitalize text-slate-200">{l.entry_type.replace("_", " ")}</p><p className="mt-0.5 text-[11px] text-slate-500">{dateTime(l.created_at)}{l.notes ? ` · ${l.notes}` : ""}</p></div>
                    <div className="text-right"><p className={num(l.amount) >= 0 ? "font-semibold text-amber" : "font-semibold text-mint"}>{num(l.amount) >= 0 ? "+" : "−"} {money(Math.abs(num(l.amount)))}</p><p className="text-[11px] text-slate-500">Bal {money(l.balance_after)}</p></div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>

      <Modal open={payOpen} onClose={() => setPayOpen(false)} title="Pay vendor" footer={
        <>
          <Button variant="ghost" onClick={() => setPayOpen(false)}>Cancel</Button>
          <Button type="submit" form="vendor-pay-form" loading={paySaving} icon={<WalletCards size={17} />}>Record payment</Button>
        </>
      }>
        <form id="vendor-pay-form" onSubmit={payVendor} className="space-y-4">
          {payError && <ErrorBanner message={payError} />}
          <div className="rounded-xl bg-ink/45 p-3 text-sm"><span className="text-slate-400">Outstanding payable:</span> <b className="text-amber">{money(vendor.balance)}</b></div>
          <Field label="Amount paid (PKR)"><Input type="number" min="0.01" max={num(vendor.balance)} step="0.01" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} required autoFocus className="text-lg font-bold" /></Field>
          <Field label="Payment method">
            <Select value={payMethod} onChange={(e) => setPayMethod(e.target.value)}><option value="cash">Cash</option><option value="easypaisa">Easypaisa</option><option value="jazzcash">JazzCash</option><option value="bank_transfer">Bank transfer</option></Select>
          </Field>
          {payMethod !== "cash" && <Field label="Transaction reference (optional)"><Input value={payRef} onChange={(e) => setPayRef(e.target.value)} /></Field>}
          <p className="text-xs text-slate-500">The payment is applied to the oldest unpaid invoices first and reduces the vendor payable.</p>
        </form>
      </Modal>

      {createPortal(
        <div className="print-area" aria-hidden="true">
          <div style={{ textAlign: "center", marginBottom: 8 }}>
            <div style={{ fontSize: 17, fontWeight: 800 }}>{shop?.shop_name || "Shop"}</div>
            {shop?.address && <div>{shop.address}</div>}
            {shop?.phone && <div>Tel: {shop.phone}</div>}
            <div style={{ marginTop: 4, fontWeight: 700 }}>VENDOR ACCOUNT STATEMENT</div>
            <div>Printed {karachiToday()}</div>
          </div>
          <div style={{ borderTop: "1px dashed #999", borderBottom: "1px dashed #999", padding: "5px 0", margin: "6px 0" }}>
            <div><b>{vendor.name}</b></div>
            {vendor.company && <div>{vendor.company}</div>}
            {vendor.phone && <div>{vendor.phone}</div>}
          </div>
          <div style={{ display: "flex", justifyContent: "space-between" }}><span>Opening balance</span><span>{money(vendor.opening_balance)}</span></div>
          <div style={{ display: "flex", justifyContent: "space-between" }}><span>Purchases</span><span>{money(vendor.total_purchases)}</span></div>
          <div style={{ display: "flex", justifyContent: "space-between" }}><span>Payments and returns</span><span>− {money(num(vendor.total_purchases) + num(vendor.opening_balance) - num(vendor.balance))}</span></div>
          <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 800, marginTop: 4 }}><span>OUTSTANDING PAYABLE</span><span>{money(vendor.balance)}</span></div>
          <div style={{ marginTop: 8, fontWeight: 700 }}>Recent purchases</div>
          {purchases.slice(0, 25).map((p) => <div key={p.id} style={{ display: "flex", justifyContent: "space-between", fontSize: 10 }}><span>{p.purchase_date} {p.invoice_no || ""}</span><span>{money(p.total)}</span></div>)}
          <div style={{ textAlign: "center", marginTop: 10, borderTop: "1px dashed #999", paddingTop: 6 }}>{shop?.receipt_footer || "Thank you."}</div>
        </div>,
        document.body
      )}
    </div>
  );
}
