import { useEffect, useMemo, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import {
  ArrowDownToLine,
  CalendarDays,
  ChevronDown,
  FileSpreadsheet,
  FileText,
  Printer,
  ReceiptText,
  Search,
  TrendingUp,
} from "lucide-react";
import { supabase } from "../lib/supabase";
import { useStaff } from "../lib/auth";
import { useRefreshTick } from "../lib/hooks";
import { csvEscape, dateRangeFor, dateShort, dateTime, downloadBlob, errorMessage, karachiToday, money, num, pct, safeFileName, uid } from "../lib/format";
import type { ReceiptData } from "../components/Receipt";
import { ReceiptModal } from "../components/Receipt";
import { Badge, Button, Card, Empty, ErrorBanner, Field, Input, Loading, Modal, PageHeader, Select, Textarea, Toggle, cx } from "../components/ui";

interface SalesRow {
  id: string;
  bill_no: number;
  transaction_id?: string;
  created_at: string;
  cashier_id?: string;
  cashier_name?: string | null;
  customer_id?: string | null;
  customer_name?: string | null;
  subtotal: number;
  discount: number;
  total: number;
  cost_total?: number | null;
  gross_profit?: number | null;
  amount_paid: number;
  credit_amount: number;
  payment_status: string;
  sale_type: string;
  status: string;
  business_date: string;
  items_summary?: string | null;
  total_qty?: number | null;
  payment_methods?: string | null;
  refund_amount?: number | null;
  notes?: string | null;
}

interface Summary {
  total_sales: number;
  accessible_sales?: number;
  bills: number;
  units: number;
  cogs?: number | null;
  gross_profit?: number | null;
  discounts: number;
  refunds: number;
  cash: number;
  easypaisa: number;
  jazzcash: number;
  bank_transfer: number;
  credit_sales: number;
}

const PRESETS = [
  ["today", "Today"],
  ["yesterday", "Yesterday"],
  ["week", "This week"],
  ["last_week", "Previous week"],
  ["month", "This month"],
  ["last_month", "Previous month"],
  ["year", "This year"],
  ["last_year", "Previous year"],
  ["exact", "Exact date"],
  ["custom", "Custom date range"],
  ["all", "All time"],
] as const;

function methodLabel(m: string): string {
  return { cash: "Cash", easypaisa: "Easypaisa", jazzcash: "JazzCash", bank_transfer: "Bank transfer", split: "Split", credit: "Credit" }[m] || m;
}

export default function SalesReports() {
  const staff = useStaff();
  const isAdmin = staff?.role === "admin";
  const [params, setParams] = useSearchParams();
  const tick = useRefreshTick(["sales", "payments", "refunds"]);
  const [preset, setPreset] = useState("today");
  const [customFrom, setCustomFrom] = useState(karachiToday());
  const [customTo, setCustomTo] = useState(karachiToday());
  const [exactDate, setExactDate] = useState(karachiToday());
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("newest");
  const [statusFilter, setStatusFilter] = useState("all");
  const [rows, setRows] = useState<SalesRow[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [shop, setShop] = useState<{ shop_name: string; address: string | null; phone: string | null; receipt_footer: string | null } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [detail, setDetail] = useState<SalesRow | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  const [reload, setReload] = useState(0);
  const [refundSale, setRefundSale] = useState<SalesRow | null>(null);
  const [refundMethod, setRefundMethod] = useState("cash");
  const [refundRestock, setRefundRestock] = useState(false);
  const [refundReason, setRefundReason] = useState("");
  const [refundError, setRefundError] = useState("");
  const [refundSaving, setRefundSaving] = useState(false);
  const [refundRequest, setRefundRequest] = useState(() => uid());

  const range = useMemo(() => {
    if (preset === "custom") return { from: customFrom || "2000-01-01", to: customTo || karachiToday(), label: "Custom range" };
    if (preset === "exact") return { from: exactDate, to: exactDate, label: dateShort(exactDate) };
    return dateRangeFor(preset);
  }, [preset, customFrom, customTo, exactDate]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    (async () => {
      try {
        const sb = supabase();
        const table = isAdmin ? "sales_view" : "cashier_sales";
        const all: SalesRow[] = [];
        for (let from = 0; ; from += 1000) {
          const { data, error: err } = await sb
            .from(table)
            .select("*")
            .gte("business_date", range.from)
            .lte("business_date", range.to)
            .order("created_at", { ascending: false })
            .range(from, from + 999);
          if (err) throw err;
          const chunk = (data as SalesRow[]) || [];
          all.push(...chunk);
          if (chunk.length < 1000) break;
        }
        const sumRes = await sb.rpc(isAdmin ? "sales_report_summary" : "cashier_sales_summary", { p_from: range.from, p_to: range.to });
        if (sumRes.error) throw sumRes.error;
        const settings = await sb.from("shop_settings").select("shop_name,address,phone,receipt_footer").eq("id", 1).maybeSingle();
        if (active) {
          setRows(all);
          setSummary(sumRes.data as Summary);
          setShop(settings.data as typeof shop);
        }
      } catch (err) {
        if (active) setError(errorMessage(err));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [isAdmin, range.from, range.to, tick, reload]);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    let list = rows.filter((s) => {
      if (statusFilter !== "all" && s.status !== statusFilter) return false;
      if (!term) return true;
      return [String(s.bill_no), s.customer_name, s.cashier_name, s.items_summary, s.payment_methods, s.notes].some((v) => (v || "").toLowerCase().includes(term));
    });
    list = [...list].sort((a, b) => {
      if (sort === "oldest") return a.created_at.localeCompare(b.created_at);
      if (sort === "highest") return num(b.total) - num(a.total);
      if (sort === "lowest") return num(a.total) - num(b.total);
      return b.created_at.localeCompare(a.created_at);
    });
    return list;
  }, [rows, query, sort, statusFilter]);

  useEffect(() => {
    const billId = params.get("bill");
    if (billId && rows.length && !detail) {
      const found = rows.find((r) => r.id === billId);
      if (found) void openDetail(found);
      setParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, params.get("bill")]);

  async function openDetail(row: SalesRow) {
    setDetail(row);
    setDetailLoading(true);
    try {
      const sb = supabase();
      const [itemsRes, paysRes, accRes] = await Promise.all([
        sb.from(isAdmin ? "sale_items" : "cashier_sale_items").select("*").eq("sale_id", row.id).order("created_at"),
        sb.from(isAdmin ? "payments" : "cashier_sale_payments").select("method,amount,reference").eq("sale_id", row.id).order("paid_at"),
        sb.from("customer_accounts_view").select("*").eq("sale_id", row.id).maybeSingle(),
      ]);
      if (itemsRes.error) throw itemsRes.error;
      if (paysRes.error) throw paysRes.error;
      const items = ((itemsRes.data || []) as Array<Record<string, unknown>>).map((i) => ({
        product_name: String(i.product_name_snapshot || i.product_name || "Item"),
        quantity: Number(i.quantity),
        unit_price: Number(i.unit_price),
        line_total: Number(i.line_total),
      }));
      const payments = ((paysRes.data || []) as Array<Record<string, unknown>>).map((p) => ({
        method: String(p.method),
        amount: Number(p.amount),
        reference: p.reference ? String(p.reference) : null,
      }));
      const acc = accRes.data as { account_type?: string; balance?: number; next_due_date?: string | null } | null;
      const data: ReceiptData = {
        sale_id: row.id,
        bill_no: row.bill_no,
        transaction_id: row.transaction_id,
        created_at: row.created_at,
        cashier_name: row.cashier_name || undefined,
        customer_name: row.customer_name,
        subtotal: num(row.subtotal),
        discount: num(row.discount),
        total: num(row.total),
        amount_paid: num(row.amount_paid),
        credit_amount: num(row.credit_amount),
        payment_status: row.payment_status,
        sale_type: row.sale_type,
        items,
        payments,
        account: acc ? { type: acc.account_type || "udhaar", balance: num(acc.balance), next_due_date: acc.next_due_date } : null,
        shop: shop ? { name: shop.shop_name, address: shop.address, phone: shop.phone, footer: shop.receipt_footer } : undefined,
      };
      setReceipt(data);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setDetailLoading(false);
    }
  }

  function exportRows(kind: "csv" | "excel") {    const headers = [
      "Bill No", "Date", "Time", "Cashier", "Customer", "Items", "Units", "Payment methods", "Subtotal", "Discount", "Total",
      ...(isAdmin ? ["Cost of goods", "Gross profit"] : []), "Credit amount", "Status",
    ];
    const body = filtered.map((r) => [
      r.bill_no,
      r.business_date,
      dateTime(r.created_at),
      r.cashier_name || "",
      r.customer_name || "Walk-in",
      r.items_summary || "",
      num(r.total_qty),
      (r.payment_methods || "").split(",").map((m) => methodLabel(m.trim())).filter(Boolean).join(", "),
      num(r.subtotal), num(r.discount), num(r.total),
      ...(isAdmin ? [num(r.cost_total), num(r.gross_profit)] : []),
      num(r.credit_amount), r.status,
    ]);
    const name = `sales-${range.from}-to-${range.to}`;
    if (kind === "csv") {
      const csv = [headers, ...body].map((line) => line.map(csvEscape).join(",")).join("\r\n");
      downloadBlob(`\uFEFF${csv}`, `${safeFileName(name)}.csv`, "text/csv;charset=utf-8");
    } else {
      const escapeHtml = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const html = `<html><head><meta charset="utf-8"></head><body><table border="1"><thead><tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead><tbody>${body.map((row) => `<tr>${row.map((c) => `<td>${escapeHtml(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></body></html>`;
      downloadBlob(html, `${safeFileName(name)}.xls`, "application/vnd.ms-excel");
    }
  }

  async function processRefund(e: FormEvent) {
    e.preventDefault();
    if (!refundSale) return;
    setRefundError("");
    if (!refundReason.trim()) return setRefundError("Enter the reason for this refund.");
    setRefundSaving(true);
    try {
      const { error: err } = await supabase().rpc("process_refund", {
        p_sale_id: refundSale.id,
        p_amount: num(refundSale.total),
        p_reason: refundReason.trim(),
        p_restock: refundRestock,
        p_method: refundMethod,
        p_client_request_id: refundRequest,
      });
      if (err) throw err;
      setRefundSale(null);
      setRefundReason("");
      setRefundRestock(false);
      setRefundMethod("cash");
      setRefundRequest(uid());
      setReload((n) => n + 1);
      window.dispatchEvent(new CustomEvent("msm:refresh"));
    } catch (err) {
      setRefundError(errorMessage(err));
    } finally {
      setRefundSaving(false);
    }
  }

  const shown = summary;
  const avgBill = shown && shown.bills > 0 ? num(shown.total_sales) / shown.bills : 0;

  return (
    <div>
      <PageHeader
        title={isAdmin ? "Sales Reports" : "My Sales"}
        subtitle={isAdmin ? "Every bill, historical price, cost, profit, payment method and refund." : "Your own bills and receipts. Cost and profit are visible only to the owner."}
        actions={
          <>
            <Button variant="secondary" icon={<FileText size={17} />} onClick={() => window.print()}>Print / PDF</Button>
            <Button variant="secondary" icon={<ArrowDownToLine size={17} />} onClick={() => exportRows("excel")}>Excel</Button>
            <Button variant="secondary" icon={<FileSpreadsheet size={17} />} onClick={() => exportRows("csv")}>CSV</Button>
          </>
        }
      />
      {error && <div className="mb-4"><ErrorBanner message={error} onRetry={() => setReload((n) => n + 1)} /></div>}

      <Card className="p-4">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
          <Field label="Date period" className="xl:col-span-1">
            <Select value={preset} onChange={(e) => setPreset(e.target.value)}>
              {PRESETS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </Select>
          </Field>
          {preset === "exact" && <Field label="Exact date"><Input type="date" value={exactDate} onChange={(e) => setExactDate(e.target.value)} /></Field>}
          {preset === "custom" && (
            <>
              <Field label="From date"><Input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} /></Field>
              <Field label="To date"><Input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} /></Field>
            </>
          )}
          <Field label="Search transactions">
            <div className="relative">
              <Search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Bill, customer, cashier, product…" className="pl-9" />
            </div>
          </Field>
          <Field label="Payment status">
            <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="all">All statuses</option><option value="completed">Completed</option><option value="refunded">Refunded</option><option value="reversed">Reversed</option>
            </Select>
          </Field>
          <Field label="Sort">
            <Select value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="highest">Highest total</option><option value="lowest">Lowest total</option>
            </Select>
          </Field>
        </div>
        <p className="mt-3 flex items-center gap-2 text-xs text-slate-500"><CalendarDays size={14} /> {range.label}: {dateShort(range.from)} to {dateShort(range.to)} · {filtered.length} of {rows.length} bills shown</p>
      </Card>

      {shown && (
        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
          <Card className="p-3.5"><p className="text-[11px] text-slate-500">Net sales</p><p className="mt-1 text-xl font-bold text-mint">{money(shown.total_sales)}</p></Card>
          <Card className="p-3.5"><p className="text-[11px] text-slate-500">Bills</p><p className="mt-1 text-xl font-bold text-white">{num(shown.bills)}</p><p className="text-[10px] text-slate-600">Avg {money(avgBill)}</p></Card>
          <Card className="p-3.5"><p className="text-[11px] text-slate-500">Units sold</p><p className="mt-1 text-xl font-bold text-white">{num(shown.units)}</p></Card>
          {isAdmin && <Card className="p-3.5"><p className="text-[11px] text-slate-500">Cost of goods</p><p className="mt-1 text-xl font-bold text-white">{money(shown.cogs)}</p></Card>}
          {isAdmin && <Card className="p-3.5"><p className="text-[11px] text-slate-500">Gross profit</p><p className="mt-1 text-xl font-bold text-mint">{money(shown.gross_profit)}</p></Card>}
          <Card className="p-3.5"><p className="text-[11px] text-slate-500">Credit sales</p><p className="mt-1 text-xl font-bold text-amber">{money(shown.credit_sales)}</p></Card>
          <Card className="p-3.5"><p className="text-[11px] text-slate-500">Refunds</p><p className="mt-1 text-xl font-bold text-danger">{money(shown.refunds)}</p></Card>
        </div>
      )}

      {shown && (
        <Card className="mt-3 p-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Payment breakdown on bills</p>
          <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            <span className="text-slate-400">Cash <b className="ml-1 text-white">{money(shown.cash)}</b></span>
            <span className="text-slate-400">Easypaisa <b className="ml-1 text-white">{money(shown.easypaisa)}</b></span>
            <span className="text-slate-400">JazzCash <b className="ml-1 text-white">{money(shown.jazzcash)}</b></span>
            <span className="text-slate-400">Bank transfer <b className="ml-1 text-white">{money(shown.bank_transfer)}</b></span>
            <span className="text-slate-400">Discounts <b className="ml-1 text-amber">{money(shown.discounts)}</b></span>
          </div>
        </Card>
      )}

      {loading ? (
        <Loading label="Loading sales history…" />
      ) : filtered.length === 0 ? (
        <div className="mt-4"><Empty title={rows.length ? "No bills match these filters" : "No sales in this period"} text="Change the date period or search text. Completed sales appear here permanently." /></div>
      ) : (
        <div className="table-wrap mt-4 bg-panel/60">
          <table className="data-table">
            <thead>
              <tr>
                <th>Bill / time</th><th>Customer</th><th>Cashier</th><th>Items</th><th>Payment</th>
                <th className="text-right">Total</th>{isAdmin && <th className="text-right">Gross profit</th>}<th>Status</th><th></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((s) => (
                <tr key={s.id}>
                  <td className="whitespace-nowrap">
                    <p className="font-bold text-white">#{s.bill_no}</p>
                    <p className="mt-0.5 text-xs text-slate-500">{dateTime(s.created_at)}</p>
                  </td>
                  <td>{s.customer_name || <span className="text-slate-600">Walk-in</span>}</td>
                  <td className="text-slate-400">{s.cashier_name || "—"}</td>
                  <td><p className="max-w-[240px] truncate text-slate-300">{s.items_summary || "—"}</p><p className="text-xs text-slate-600">{num(s.total_qty)} units</p></td>
                  <td className="text-xs text-slate-400">{(s.payment_methods || "").split(",").filter(Boolean).map(methodLabel).join(" + ") || "—"}</td>
                  <td className="text-right font-bold text-white">{money(s.total)}</td>
                  {isAdmin && <td className="text-right font-semibold text-mint">{money(s.gross_profit)}</td>}
                  <td><Badge tone={s.status === "refunded" ? "red" : s.status === "reversed" ? "violet" : s.credit_amount > 0 ? "amber" : "green"}>{s.status === "refunded" ? "Refunded" : s.status === "reversed" ? "Reversed" : s.credit_amount > 0 ? "Credit" : "Completed"}</Badge></td>
                  <td className="text-right"><Button size="sm" variant="secondary" onClick={() => void openDetail(s)}>Open</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={!!detail} onClose={() => setDetail(null)} title={`Bill #${detail?.bill_no || ""}`} wide>
        {detailLoading || !receipt ? <Loading label="Loading bill…" /> : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl bg-ink/45 p-3"><p className="text-[10px] uppercase text-slate-500">Total</p><p className="mt-1 font-bold text-white">{money(receipt.total)}</p></div>
              <div className="rounded-xl bg-ink/45 p-3"><p className="text-[10px] uppercase text-slate-500">Paid</p><p className="mt-1 font-bold text-mint">{money(receipt.amount_paid)}</p></div>
              <div className="rounded-xl bg-ink/45 p-3"><p className="text-[10px] uppercase text-slate-500">Credit</p><p className="mt-1 font-bold text-amber">{money(receipt.credit_amount)}</p></div>
              {isAdmin && <div className="rounded-xl bg-ink/45 p-3"><p className="text-[10px] uppercase text-slate-500">Gross profit</p><p className="mt-1 font-bold text-mint">{money(detail?.gross_profit)}</p></div>}
            </div>
            <div className="table-wrap">
              <table className="data-table min-w-[500px]">
                <thead><tr><th>Item</th><th className="text-right">Qty</th><th className="text-right">Unit price</th><th className="text-right">Line total</th></tr></thead>
                <tbody>
                  {receipt.items.map((i, idx) => <tr key={idx}><td>{i.product_name}</td><td className="text-right">{i.quantity}</td><td className="text-right">{money(i.unit_price)}</td><td className="text-right font-semibold text-white">{money(i.line_total)}</td></tr>)}
                </tbody>
              </table>
            </div>
            <div className="space-y-1 text-sm text-slate-400">
              <p>Cashier: <span className="text-white">{receipt.cashier_name || "—"}</span> · {dateTime(receipt.created_at)}</p>
              {receipt.customer_name && <p>Customer: <span className="text-white">{receipt.customer_name}</span></p>}
              {receipt.payments.map((p, i) => <p key={i}>{methodLabel(p.method)}: <span className="text-white">{money(p.amount)}</span>{p.reference ? ` · Ref ${p.reference}` : ""}</p>)}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button icon={<Printer size={17} />} onClick={() => { setReceipt({ ...receipt }); setDetail(null); }} className="flex-1">Open printable receipt</Button>
              {isAdmin && detail?.status === "completed" && num(detail.credit_amount) === 0 && (
                <Button variant="danger" onClick={() => { setRefundSale(detail); setRefundMethod("cash"); setRefundRestock(false); setRefundReason(""); setRefundError(""); setRefundRequest(uid()); setDetail(null); setReceipt(null); }} className="flex-1">Refund bill</Button>
              )}
              <Button variant="secondary" onClick={() => { setDetail(null); setReceipt(null); }} className="flex-1">Close</Button>
            </div>
            {isAdmin && detail && num(detail.credit_amount) > 0 ? <p className="text-xs text-amber">This is a credit bill. Settle the Customer Khata account first; credit refunds are not posted automatically.</p> : null}
            <p className="text-xs leading-relaxed text-slate-600">Historical prices and wholesale costs are stored with this bill. Editing a product later never changes these figures.</p>
          </div>
        )}
      </Modal>

      <Modal open={!!refundSale} onClose={() => setRefundSale(null)} title={`Refund bill #${refundSale?.bill_no || ""}`} footer={
        <>
          <Button variant="ghost" onClick={() => setRefundSale(null)}>Cancel</Button>
          <Button type="submit" form="refund-form" variant="danger" loading={refundSaving}>Approve full refund</Button>
        </>
      }>
        <form id="refund-form" onSubmit={processRefund} className="space-y-4">
          {refundError && <ErrorBanner message={refundError} />}
          <div className="rounded-xl border border-red-400/20 bg-red-500/10 p-3.5 text-sm text-red-100">
            <div className="flex justify-between"><span>Bill total</span><b>{money(refundSale?.total)}</b></div>
            <p className="mt-1 text-xs leading-relaxed text-red-200/75">The original bill and its stock history stay in the audit trail. The sale is marked refunded and is excluded from net sales and gross profit. Only the owner can approve refunds.</p>
          </div>
          <Field label="Refund paid by">
            <Select value={refundMethod} onChange={(e) => setRefundMethod(e.target.value)}>
              <option value="cash">Cash</option><option value="easypaisa">Easypaisa</option><option value="jazzcash">JazzCash</option><option value="bank_transfer">Bank transfer</option>
            </Select>
          </Field>
          <Toggle checked={refundRestock} onChange={setRefundRestock} label="Return items to sellable stock" hint="Leave off if the item is damaged, used or unsellable. Refunds never automatically restore stock." />
          <Field label="Refund reason (required)"><Textarea value={refundReason} onChange={(e) => setRefundReason(e.target.value)} required placeholder="Explain why the bill is being refunded." /></Field>
        </form>
      </Modal>

      <ReceiptModal receipt={receipt && !detail ? receipt : null} onClose={() => setReceipt(null)} />

      {!receipt && createPortal(
        <div className="print-area" aria-hidden="true">
          <div style={{ textAlign: "center", marginBottom: 8 }}>
            <div style={{ fontSize: 17, fontWeight: 800 }}>{shop?.shop_name || "Shop"}</div>
            <div style={{ fontWeight: 700 }}>{isAdmin ? "SALES REPORT" : "MY SALES REPORT"}</div>
            <div>{range.label}: {range.from} to {range.to}</div>
          </div>
          {summary && (
            <div style={{ borderTop: "1px dashed #999", borderBottom: "1px dashed #999", padding: "5px 0", margin: "6px 0", fontSize: 10 }}>
              <div>Net sales: {money(summary.total_sales)} · Bills: {summary.bills} · Units: {summary.units}</div>
              {isAdmin && <div>Cost of goods: {money(summary.cogs)} · Gross profit: {money(summary.gross_profit)}</div>}
              <div>Cash: {money(summary.cash)} · Easypaisa: {money(summary.easypaisa)} · JazzCash: {money(summary.jazzcash)} · Bank: {money(summary.bank_transfer)}</div>
              <div>Credit sales: {money(summary.credit_sales)} · Discounts: {money(summary.discounts)} · Refunds: {money(summary.refunds)}</div>
            </div>
          )}
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 9 }}>
            <thead><tr><th style={{ textAlign: "left" }}>Bill</th><th style={{ textAlign: "left" }}>Date</th><th style={{ textAlign: "left" }}>Items</th><th style={{ textAlign: "right" }}>Total</th>{isAdmin && <th style={{ textAlign: "right" }}>Profit</th>}<th style={{ textAlign: "right" }}>Status</th></tr></thead>
            <tbody>
              {filtered.slice(0, 120).map((s) => (
                <tr key={s.id}><td>#{s.bill_no}</td><td>{dateTime(s.created_at)}</td><td>{s.items_summary}</td><td style={{ textAlign: "right" }}>{Number(s.total).toLocaleString()}</td>{isAdmin && <td style={{ textAlign: "right" }}>{Number(s.gross_profit || 0).toLocaleString()}</td>}<td style={{ textAlign: "right" }}>{s.status}</td></tr>
              ))}
            </tbody>
          </table>
          <div style={{ textAlign: "center", marginTop: 10, borderTop: "1px dashed #999", paddingTop: 6 }}>{shop?.receipt_footer || "Thank you."}</div>
        </div>,
        document.body
      )}
    </div>
  );
}
