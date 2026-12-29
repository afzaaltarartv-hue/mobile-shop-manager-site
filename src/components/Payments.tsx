import { useEffect, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, MessageCircle, Printer, WalletCards, X } from "lucide-react";
import { supabase } from "../lib/supabase";
import { dateTime, errorMessage, money, num, uid } from "../lib/format";
import { Button, ErrorBanner, Field, Input, Modal, Select } from "./ui";

export interface PaymentAllocation {
  seq: number;
  due_date: string;
  amount: number;
  status?: string;
}

export interface PaymentReceiptData {
  payment_id: string;
  account_id: string;
  customer_name: string;
  customer_phone?: string | null;
  amount: number;
  method: string;
  reference?: string | null;
  paid_at: string;
  remaining_balance: number;
  account_status: string;
  received_by?: string | null;
  allocations?: PaymentAllocation[];
  shop?: { name?: string; address?: string | null; phone?: string | null; footer?: string | null };
}

const METHODS = [
  { value: "cash", label: "Cash" },
  { value: "easypaisa", label: "Easypaisa" },
  { value: "jazzcash", label: "JazzCash" },
  { value: "bank_transfer", label: "Bank transfer" },
];

function methodLabel(m: string): string {
  return METHODS.find((x) => x.value === m)?.label || m;
}

function paymentText(r: PaymentReceiptData): string {
  const lines = [
    `*${r.shop?.name || "Shop"}* — Payment receipt`,
    `Customer: ${r.customer_name}`,
    `Amount received: ${money(r.amount)}`,
    `Method: ${methodLabel(r.method)}`,
    `Date: ${dateTime(r.paid_at)}`,
    r.reference ? `Reference: ${r.reference}` : "",
    r.allocations?.length ? `Applied to: ${r.allocations.map((a) => `#${a.seq} ${money(a.amount)}`).join(", ")}` : "",
    `Remaining balance: ${money(r.remaining_balance)}`,
    `Status: ${r.account_status === "settled" ? "Fully settled" : "Active"}`,
    r.received_by ? `Received by: ${r.received_by}` : "",
    "",
    r.shop?.footer || "Thank you.",
  ];
  return lines.filter(Boolean).join("\n");
}

export function PaymentReceiptModal({ receipt, onClose }: { receipt: PaymentReceiptData | null; onClose: () => void }) {
  if (!receipt) return null;
  const r = receipt;

  const printNode = (
    <div className="print-area" aria-hidden="true">
      <div style={{ textAlign: "center", marginBottom: 8 }}>
        <div style={{ fontSize: 17, fontWeight: 800 }}>{r.shop?.name || "Shop"}</div>
        {r.shop?.address && <div>{r.shop.address}</div>}
        {r.shop?.phone && <div>Tel: {r.shop.phone}</div>}
        <div style={{ marginTop: 4, fontWeight: 700 }}>PAYMENT RECEIPT</div>
      </div>
      <div style={{ borderTop: "1px dashed #999", borderBottom: "1px dashed #999", padding: "5px 0", margin: "6px 0" }}>
        <div><b>Customer:</b> {r.customer_name}{r.customer_phone ? ` (${r.customer_phone})` : ""}</div>
        <div><b>Date:</b> {dateTime(r.paid_at)}</div>
        <div><b>Received by:</b> {r.received_by || "—"}</div>
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 15, fontWeight: 800, margin: "8px 0" }}><span>AMOUNT RECEIVED</span><span>{money(r.amount)}</span></div>
      <div style={{ display: "flex", justifyContent: "space-between" }}><span>Method</span><span>{methodLabel(r.method)}</span></div>
      {r.reference && <div><b>Reference:</b> {r.reference}</div>}
      {r.allocations?.length ? (
        <div style={{ marginTop: 6, borderTop: "1px dashed #999", paddingTop: 5 }}>
          {r.allocations.map((a, i) => <div key={i} style={{ display: "flex", justifyContent: "space-between" }}><span>Installment #{a.seq} (due {a.due_date})</span><span>{money(a.amount)}</span></div>)}
        </div>
      ) : null}
      <div style={{ marginTop: 8, borderTop: "1px dashed #999", paddingTop: 5 }}>
        <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 800 }}><span>REMAINING BALANCE</span><span>{money(r.remaining_balance)}</span></div>
        <div>Account status: {r.account_status === "settled" ? "FULLY SETTLED" : "Active"}</div>
      </div>
      <div style={{ textAlign: "center", marginTop: 10, borderTop: "1px dashed #999", paddingTop: 6 }}>{r.shop?.footer || "Thank you."}</div>
    </div>
  );

  return (
    <>
      <div className="no-print fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        <div className="max-h-[94vh] w-full overflow-y-auto rounded-t-2xl border border-line bg-panel p-5 shadow-2xl sm:max-w-md sm:rounded-2xl">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-mint"><CheckCircle2 size={22} /><h2 className="text-xl font-bold text-white">Payment received</h2></div>
            <button type="button" onClick={onClose} className="rounded-lg p-2 text-slate-400 hover:bg-white/5 hover:text-white" aria-label="Close"><X size={20} /></button>
          </div>
          <div className="mt-4 rounded-2xl border border-line bg-[#f7f7f2] p-4 text-[#111]">
            <div className="text-center"><p className="text-lg font-extrabold">{r.shop?.name || "Shop"}</p><p className="text-xs">PAYMENT RECEIPT</p></div>
            <div className="my-3 border-y border-dashed border-neutral-400 py-2 text-xs">
              <div className="flex justify-between"><b>{r.customer_name}</b><span>{dateTime(r.paid_at)}</span></div>
              {r.customer_phone && <div>{r.customer_phone}</div>}
              <div className="mt-1">Received by: {r.received_by || "—"}</div>
            </div>
            <div className="flex justify-between text-xl font-extrabold"><span>Received</span><span>{money(r.amount)}</span></div>
            <div className="mt-1 flex justify-between text-sm"><span>Method</span><span>{methodLabel(r.method)}</span></div>
            {r.reference && <div className="text-xs text-neutral-600">Ref: {r.reference}</div>}
            {!!r.allocations?.length && (
              <div className="mt-3 space-y-1 border-t border-dashed border-neutral-400 pt-2 text-sm">
                {r.allocations.map((a, i) => <div key={i} className="flex justify-between"><span>Installment #{a.seq}</span><span>{money(a.amount)}</span></div>)}
              </div>
            )}
            <div className="mt-3 flex justify-between rounded-lg bg-emerald-50 px-3 py-2 text-sm font-bold text-emerald-900"><span>Remaining balance</span><span>{money(r.remaining_balance)}</span></div>
            {r.account_status === "settled" && <p className="mt-2 text-center text-sm font-bold text-emerald-700">Account fully settled</p>}
            <p className="mt-3 text-center text-xs text-neutral-600">{r.shop?.footer || "Thank you."}</p>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <Button icon={<Printer size={17} />} onClick={() => window.print()}>Print / PDF</Button>
            <Button variant="secondary" icon={<MessageCircle size={17} />} onClick={() => {
              const phone = (r.customer_phone || "").replace(/\D/g, "");
              window.open(`https://wa.me/${phone}?text=${encodeURIComponent(paymentText(r))}`, "_blank", "noopener,noreferrer");
            }}>WhatsApp</Button>
          </div>
          <Button variant="ghost" className="mt-2 w-full" onClick={onClose}>Done</Button>
        </div>
      </div>
      {createPortal(printNode, document.body)}
    </>
  );
}

export interface CollectTarget {
  id: string;
  customer_name: string;
  customer_phone?: string | null;
  balance: number;
  account_type?: string;
}

export function CollectPaymentModal({
  open,
  target,
  installment,
  onClose,
  onPaid,
}: {
  open: boolean;
  target: CollectTarget | null;
  installment?: { id: string; seq: number; remaining: number } | null;
  onClose: () => void;
  onPaid?: (receipt: PaymentReceiptData) => void;
}) {
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("cash");
  const [reference, setReference] = useState("");
  const [requestId, setRequestId] = useState(() => uid());
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [receipt, setReceipt] = useState<PaymentReceiptData | null>(null);
  const online = typeof navigator === "undefined" ? true : navigator.onLine;

  useEffect(() => {
    if (open && target) {
      const defaultAmount = installment ? Math.min(installment.remaining, num(target.balance)) : num(target.balance);
      setAmount(String(Math.max(0, defaultAmount)));
      setMethod("cash");
      setReference("");
      setError("");
      setRequestId(uid());
      setReceipt(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, target?.id, installment?.id]);

  if (!target) return null;
  const account = target;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    const value = num(amount);
    if (value <= 0) return setError("Enter a payment greater than zero.");
    if (value > num(account.balance) + 0.009) return setError(`Payment cannot exceed the outstanding balance of ${money(account.balance)}.`);
    if (!online) return setError("You are offline. Reconnect before recording a payment.");
    setSaving(true);
    try {
      const { data, error: err } = await supabase().rpc("collect_customer_payment", {
        p_account_id: account.id,
        p_amount: value,
        p_method: method,
        p_reference: reference.trim() || null,
        p_client_request_id: requestId,
        p_installment_id: installment?.id || null,
      });
      if (err) throw err;
      const r = data as PaymentReceiptData;
      if (!r || !r.payment_id) throw new Error("The server did not return a payment receipt.");
      setReceipt(r);
      onPaid?.(r);
      setRequestId(uid());
      window.dispatchEvent(new CustomEvent("msm:refresh"));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  if (receipt) {
    return <PaymentReceiptModal receipt={receipt} onClose={() => { setReceipt(null); onClose(); }} />;
  }

  return (
    <Modal open={open} onClose={onClose} title="Collect customer payment" footer={
      <>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button type="submit" form="collect-form" loading={saving} disabled={!online} icon={<WalletCards size={17} />}>Confirm payment</Button>
      </>
    }>
      <form id="collect-form" onSubmit={submit} className="space-y-4">
        {error && <ErrorBanner message={error} />}
        <div className="rounded-xl border border-line bg-ink/45 p-3.5">
          <div className="flex items-start justify-between gap-3">
            <div><p className="font-semibold text-white">{target.customer_name}</p><p className="text-xs text-slate-500">{target.customer_phone || "No phone"}</p></div>
            <div className="text-right"><p className="text-[10px] uppercase tracking-wide text-slate-500">Outstanding</p><p className="text-xl font-bold text-amber">{money(target.balance)}</p></div>
          </div>
          {installment && <p className="mt-2 rounded-lg bg-amber/10 px-2.5 py-1.5 text-xs text-amber">Applying to installment #{installment.seq} · {money(installment.remaining)} still due on this installment</p>}
        </div>
        <Field label="Amount received (PKR)">
          <Input type="number" min="0.01" step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus required className="text-lg font-bold" />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => setAmount(String(Math.min(target.balance, installment ? installment.remaining : target.balance)))} className="rounded-xl border border-line px-3 py-2 text-sm font-semibold text-slate-300 hover:border-mint/40">Full due</button>
          <button type="button" onClick={() => setAmount(String(Math.round((num(target.balance) / 2) * 100) / 100))} className="rounded-xl border border-line px-3 py-2 text-sm font-semibold text-slate-300 hover:border-mint/40">Half balance</button>
        </div>
        <Field label="Payment method">
          <Select value={method} onChange={(e) => setMethod(e.target.value)}>
            {METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </Select>
        </Field>
        {method !== "cash" && (
          <Field label="Transaction / reference ID (optional)"><Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="e.g. Easypaisa TID" /></Field>
        )}
        <p className="text-xs leading-relaxed text-slate-500">Payments are applied to the selected installment or to the oldest unpaid installments first. The receipt can be printed or shared after saving.</p>
      </form>
    </Modal>
  );
}
