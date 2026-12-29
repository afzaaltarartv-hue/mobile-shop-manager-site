import { createPortal } from "react-dom";
import { CheckCircle2, Download, MessageCircle, Printer, X } from "lucide-react";
import { dateTime, money, safeFileName, downloadBlob } from "../lib/format";
import { Button } from "./ui";

export interface ReceiptData {
  sale_id: string;
  bill_no: number;
  transaction_id?: string;
  created_at: string;
  cashier_name?: string;
  customer_name?: string | null;
  customer_phone?: string | null;
  subtotal: number;
  discount: number;
  total: number;
  amount_paid: number;
  credit_amount: number;
  payment_status: string;
  sale_type?: string;
  items: Array<{ product_name: string; quantity: number; unit_price: number; line_total: number }>;
  payments: Array<{ method: string; amount: number; reference?: string | null }>;
  account?: { type: string; balance: number; next_due_date?: string | null; installment_count?: number | null; installment_amount?: number | null } | null;
  shop?: { name: string; address?: string | null; phone?: string | null; footer?: string | null };
}

function paymentLabel(method: string): string {
  return (
    {
      cash: "Cash",
      easypaisa: "Easypaisa",
      jazzcash: "JazzCash",
      bank_transfer: "Bank transfer",
      credit: "Credit",
      other: "Other",
    }[method] || method
  );
}

export function receiptText(r: ReceiptData): string {
  const lines = [
    `*${r.shop?.name || "Shop"}*`,
    `Bill #${r.bill_no}`,
    dateTime(r.created_at),
    r.cashier_name ? `Cashier: ${r.cashier_name}` : "",
    "",
    ...r.items.map((i) => `${i.product_name} × ${i.quantity} = ${money(i.line_total)}`),
    "",
    `Subtotal: ${money(r.subtotal)}`,
    r.discount > 0 ? `Discount: ${money(r.discount)}` : "",
    `*Total: ${money(r.total)}*`,
    ...r.payments.map((p) => `${paymentLabel(p.method)}: ${money(p.amount)}`),
    r.credit_amount > 0 ? `Credit / udhar: ${money(r.credit_amount)}` : "",
    r.account ? `Outstanding balance: ${money(r.account.balance)}` : "",
    r.account?.next_due_date ? `Next due: ${r.account.next_due_date}` : "",
    "",
    r.shop?.footer || "Thank you for shopping with us.",
  ];
  return lines.filter((line) => line !== "").join("\n");
}

export function ReceiptModal({ receipt, onClose }: { receipt: ReceiptData | null; onClose: () => void }) {
  if (!receipt) return null;
  const r = receipt;

  function shareWhatsApp() {
    const text = encodeURIComponent(receiptText(r));
    const phone = (r.customer_phone || "").replace(/\D/g, "");
    const url = phone ? `https://wa.me/${phone}?text=${text}` : `https://wa.me/?text=${text}`;
    window.open(url, "_blank", "noopener,noreferrer");
  }

  function downloadText() {
    downloadBlob(receiptText(r).replace(/\*/g, ""), `${safeFileName(r.shop?.name || "shop")}-bill-${r.bill_no}.txt`, "text/plain;charset=utf-8");
  }

  const printNode = (
    <div className="print-area" aria-hidden="true">
      <div style={{ textAlign: "center", marginBottom: 8 }}>
        <div style={{ fontSize: 17, fontWeight: 800 }}>{r.shop?.name || "Shop"}</div>
        {r.shop?.address && <div>{r.shop.address}</div>}
        {r.shop?.phone && <div>Tel: {r.shop.phone}</div>}
      </div>
      <div style={{ borderTop: "1px dashed #999", borderBottom: "1px dashed #999", padding: "5px 0", margin: "6px 0" }}>
        <div><b>Bill #{r.bill_no}</b> &nbsp; {dateTime(r.created_at)}</div>
        <div>Cashier: {r.cashier_name || "—"}</div>
        {r.customer_name && <div>Customer: {r.customer_name}{r.customer_phone ? ` (${r.customer_phone})` : ""}</div>}
      </div>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
        <thead><tr><th style={{ textAlign: "left" }}>Item</th><th style={{ textAlign: "center" }}>Qty</th><th style={{ textAlign: "right" }}>Price</th><th style={{ textAlign: "right" }}>Amount</th></tr></thead>
        <tbody>
          {r.items.map((i, idx) => (
            <tr key={idx}>
              <td style={{ padding: "2px 0" }}>{i.product_name}</td>
              <td style={{ textAlign: "center" }}>{i.quantity}</td>
              <td style={{ textAlign: "right" }}>{Number(i.unit_price).toLocaleString()}</td>
              <td style={{ textAlign: "right" }}>{Number(i.line_total).toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div style={{ borderTop: "1px dashed #999", marginTop: 8, paddingTop: 5 }}>
        <div style={{ display: "flex", justifyContent: "space-between" }}><span>Subtotal</span><span>{money(r.subtotal)}</span></div>
        {r.discount > 0 && <div style={{ display: "flex", justifyContent: "space-between" }}><span>Discount</span><span>− {money(r.discount)}</span></div>}
        <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 800, fontSize: 14, marginTop: 3 }}><span>TOTAL</span><span>{money(r.total)}</span></div>
        {r.payments.map((p, idx) => (
          <div key={idx} style={{ display: "flex", justifyContent: "space-between" }}><span>{paymentLabel(p.method)}</span><span>{money(p.amount)}</span></div>
        ))}
        {r.credit_amount > 0 && <div style={{ display: "flex", justifyContent: "space-between" }}><span>Credit / udhar</span><span>{money(r.credit_amount)}</span></div>}
      </div>
      {r.account && (
        <div style={{ borderTop: "1px dashed #999", marginTop: 6, paddingTop: 5 }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700 }}><span>Outstanding balance</span><span>{money(r.account.balance)}</span></div>
          {r.account.next_due_date && <div>Next payment due: {r.account.next_due_date}</div>}
          {r.account.installment_count ? <div>{r.account.installment_count} installments · approx. {money(r.account.installment_amount || 0)} each</div> : null}
        </div>
      )}
      <div style={{ textAlign: "center", marginTop: 10, borderTop: "1px dashed #999", paddingTop: 6 }}>{r.shop?.footer || "Thank you for shopping with us."}</div>
    </div>
  );

  return (
    <>
      <div className="no-print fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        <div className="max-h-[94vh] w-full overflow-y-auto rounded-t-2xl border border-line bg-panel p-5 shadow-2xl sm:max-w-md sm:rounded-2xl">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-mint"><CheckCircle2 size={22} /><h2 className="text-xl font-bold text-white">Sale completed</h2></div>
            <button type="button" onClick={onClose} className="rounded-lg p-2 text-slate-400 hover:bg-white/5 hover:text-white" aria-label="Close receipt"><X size={20} /></button>
          </div>
          <div className="mt-4 rounded-2xl border border-line bg-[#f7f7f2] p-4 text-[#111]">
            <div className="text-center">
              <p className="text-lg font-extrabold">{r.shop?.name || "Shop"}</p>
              {r.shop?.address && <p className="text-xs">{r.shop.address}</p>}
              {r.shop?.phone && <p className="text-xs">Tel: {r.shop.phone}</p>}
            </div>
            <div className="my-3 border-y border-dashed border-neutral-400 py-2 text-xs">
              <div className="flex justify-between"><b>Bill #{r.bill_no}</b><span>{dateTime(r.created_at)}</span></div>
              <div className="mt-1">Cashier: {r.cashier_name || "—"}</div>
              {r.customer_name && <div>Customer: {r.customer_name}{r.customer_phone ? ` · ${r.customer_phone}` : ""}</div>}
            </div>
            <div className="space-y-1.5 text-sm">
              {r.items.map((i, idx) => (
                <div key={idx} className="flex justify-between gap-2">
                  <span className="min-w-0">{i.product_name} <span className="text-neutral-500">× {i.quantity}</span></span>
                  <span className="shrink-0 font-medium">{money(i.line_total)}</span>
                </div>
              ))}
            </div>
            <div className="mt-3 space-y-1 border-t border-dashed border-neutral-400 pt-2 text-sm">
              <div className="flex justify-between"><span>Subtotal</span><span>{money(r.subtotal)}</span></div>
              {r.discount > 0 && <div className="flex justify-between"><span>Discount</span><span>− {money(r.discount)}</span></div>}
              <div className="flex justify-between text-lg font-extrabold"><span>Total</span><span>{money(r.total)}</span></div>
              {r.payments.map((p, idx) => (
                <div key={idx} className="flex justify-between text-neutral-700"><span>{paymentLabel(p.method)}</span><span>{money(p.amount)}</span></div>
              ))}
              {r.credit_amount > 0 && <div className="flex justify-between font-semibold text-amber-700"><span>Credit / udhar</span><span>{money(r.credit_amount)}</span></div>}
            </div>
            {r.account && (
              <div className="mt-3 rounded-lg bg-amber-50 p-2.5 text-xs text-amber-900">
                <div className="flex justify-between font-bold"><span>Outstanding balance</span><span>{money(r.account.balance)}</span></div>
                {r.account.installment_count ? <p className="mt-1">{r.account.installment_count} installments · approx. {money(r.account.installment_amount || 0)} each</p> : null}
                {r.account.next_due_date && <p>Next due: {r.account.next_due_date}</p>}
              </div>
            )}
            <p className="mt-3 text-center text-xs text-neutral-600">{r.shop?.footer || "Thank you for shopping with us."}</p>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2">
            <Button size="md" icon={<Printer size={17} />} onClick={() => window.print()}>Print / PDF</Button>
            <Button size="md" variant="secondary" icon={<MessageCircle size={17} />} onClick={shareWhatsApp}>WhatsApp</Button>
          </div>
          <div className="mt-2 flex gap-2">
            <Button size="sm" variant="ghost" className="flex-1" icon={<Download size={15} />} onClick={downloadText}>Text copy</Button>
            <Button size="sm" variant="ghost" className="flex-1" onClick={onClose}>Done</Button>
          </div>
        </div>
      </div>
      {createPortal(printNode, document.body)}
    </>
  );
}
