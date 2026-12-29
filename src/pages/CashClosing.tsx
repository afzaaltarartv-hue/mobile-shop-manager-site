import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, ArrowDownCircle, ArrowUpCircle, Calculator, CheckCircle2, Clock3, LockKeyhole, WalletCards } from "lucide-react";
import { supabase } from "../lib/supabase";
import { useRefreshTick } from "../lib/hooks";
import { dateShort, dateTime, errorMessage, karachiToday, money, num } from "../lib/format";
import { Badge, Button, Card, Empty, ErrorBanner, Field, Input, Loading, Modal, PageHeader, Select, Textarea, cx } from "../components/ui";

interface CashSummary {
  business_date: string;
  session_id: string | null;
  status: "none" | "open" | "closed";
  opening_cash: number;
  cash_sales: number;
  customer_collections: number;
  cash_additions: number;
  vendor_payments: number;
  cash_expenses: number;
  cash_refunds: number;
  cash_withdrawals: number;
  digital_received: number;
  expected_cash: number;
  counted_cash: number | null;
  difference: number | null;
  notes: string | null;
  closed_at: string | null;
  closed_by_name: string | null;
}

interface SessionRow {
  id: string;
  business_date: string;
  status: string;
  opening_cash: number;
  expected_cash: number | null;
  counted_cash: number | null;
  difference: number | null;
}

function Line({ label, value, sign = "", strong = false }: { label: string; value: number; sign?: string; strong?: boolean }) {
  return (
    <div className={cx("flex items-center justify-between gap-3 py-2.5", strong && "border-t border-line pt-3 text-base font-bold")}>
      <span className={strong ? "text-white" : "text-slate-400"}>{label}</span>
      <span className={cx(strong ? "text-white" : "text-slate-300", "tabular-nums")}>{sign}{money(Math.abs(num(value)))}</span>
    </div>
  );
}

export default function CashClosing() {
  const navigate = useNavigate();
  const tick = useRefreshTick(["cash_sessions", "payments", "expenses", "refunds", "cash_adjustments"]);
  const [reload, setReload] = useState(0);
  const [date, setDate] = useState(karachiToday());
  const [summary, setSummary] = useState<CashSummary | null>(null);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [opening, setOpening] = useState("0");
  const [counted, setCounted] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState("");
  const [adjustOpen, setAdjustOpen] = useState<"withdrawal" | "addition" | null>(null);
  const [adjustAmount, setAdjustAmount] = useState("");
  const [adjustReason, setAdjustReason] = useState("");
  const [adjustSaving, setAdjustSaving] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    (async () => {
      try {
        const sb = supabase();
        const [sum, sess] = await Promise.all([
          sb.rpc("cash_summary", { p_date: date }),
          sb.from("cash_sessions").select("id,business_date,status,opening_cash,expected_cash,counted_cash,difference").order("business_date", { ascending: false }).limit(14),
        ]);
        if (sum.error) throw sum.error;
        if (sess.error) throw sess.error;
        if (!active) return;
        const s = sum.data as CashSummary;
        setSummary(s);
        setSessions((sess.data as SessionRow[]) || []);
        setOpening(s.status === "none" ? "0" : String(num(s.opening_cash)));
        setCounted(s.status === "closed" ? String(num(s.counted_cash)) : s.counted_cash != null ? String(num(s.counted_cash)) : "");
        setNotes(s.notes || "");
      } catch (err) {
        if (active) setError(errorMessage(err));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [date, tick, reload]);

  const countedNum = counted === "" ? null : num(counted);
  const difference = summary && countedNum != null ? countedNum - num(summary.expected_cash) : null;

  async function startDay(e: FormEvent) {
    e.preventDefault();
    setActionError("");
    if (num(opening) < 0) return setActionError("Opening cash cannot be negative.");
    setSaving(true);
    try {
      const { error: err } = await supabase().rpc("open_cash_session", { p_date: date, p_opening_cash: num(opening) });
      if (err) throw err;
      setReload((n) => n + 1);
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function closeDay(e: FormEvent) {
    e.preventDefault();
    if (!summary) return;
    setActionError("");
    if (countedNum == null) return setActionError("Enter the actual cash counted in the drawer.");
    if (countedNum < 0) return setActionError("Counted cash cannot be negative.");
    if (difference != null && Math.abs(difference) > 0.009 && !notes.trim()) return setActionError("Explain the cash difference before closing the day.");
    setSaving(true);
    try {
      const { error: err } = await supabase().rpc("close_cash_session", { p_date: date, p_counted_cash: countedNum, p_notes: notes.trim() || null });
      if (err) throw err;
      setReload((n) => n + 1);
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function saveAdjustment(e: FormEvent) {
    e.preventDefault();
    if (!adjustOpen) return;
    setActionError("");
    if (num(adjustAmount) <= 0) return setActionError("Enter an amount greater than zero.");
    if (!adjustReason.trim()) return setActionError("A reason is required.");
    setAdjustSaving(true);
    try {
      const { error: err } = await supabase().rpc("record_cash_adjustment", {
        p_business_date: date,
        p_adjustment_type: adjustOpen === "withdrawal" ? "withdrawal" : "deposit",
        p_amount: num(adjustAmount),
        p_reason: adjustReason.trim(),
      });
      if (err) throw err;
      setAdjustOpen(null);
      setAdjustAmount("");
      setAdjustReason("");
      setReload((n) => n + 1);
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setAdjustSaving(false);
    }
  }

  if (loading && !summary) return <Loading label="Calculating cash position…" />;

  return (
    <div>
      <PageHeader
        title="Daily Cash Closing"
        subtitle="Expected drawer cash from real transactions, counted cash and discrepancy control."
        actions={<Button variant="secondary" icon={<Calculator size={17} />} onClick={() => navigate("/expenses")}>Expenses</Button>}
      />
      {error && <div className="mb-4"><ErrorBanner message={error} onRetry={() => setReload((n) => n + 1)} /></div>}

      <Card className="mt-0 p-4">
        <div className="grid gap-3 sm:grid-cols-[220px_1fr] sm:items-end">
          <Field label="Business date" hint="PKR · Asia/Karachi business day"><Input type="date" max={karachiToday()} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <div className="flex flex-wrap items-center gap-2 pb-0.5">
            {summary?.status === "closed" ? <Badge tone="green"><CheckCircle2 size={13} /> Day closed</Badge> : summary?.status === "open" ? <Badge tone="amber"><Clock3 size={13} /> Day open</Badge> : <Badge tone="slate">Not started</Badge>}
            <span className="text-xs text-slate-500">Only cash payments affect the drawer; Easypaisa, JazzCash and bank receipts are shown separately.</span>
          </div>
        </div>
      </Card>

      {summary && summary.status === "none" && (
        <Card className="mt-4 p-5 sm:p-6">
          <div className="flex items-center gap-2 text-mint"><WalletCards size={20} /><h2 className="text-xl font-bold text-white">Start {dateShort(date)}</h2></div>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-400">Enter the physical cash already in the shop drawer at the start of this business day. This becomes the opening balance for expected closing cash.</p>
          {actionError && <div className="mt-3"><ErrorBanner message={actionError} /></div>}
          <form onSubmit={startDay} className="mt-4 flex max-w-md flex-col gap-3 sm:flex-row sm:items-end">
            <Field label="Opening cash (PKR)" className="flex-1"><Input type="number" min={0} step="0.01" value={opening} onChange={(e) => setOpening(e.target.value)} className="text-lg font-bold" required /></Field>
            <Button type="submit" size="lg" loading={saving} icon={<ArrowUpCircle size={18} />}>Start day</Button>
          </form>
        </Card>
      )}

      {summary && summary.status !== "none" && (
        <>
          <div className="mt-4 grid gap-4 xl:grid-cols-[1.15fr_.85fr]">
            <Card className="p-4 sm:p-5">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-bold text-white">Cash movement · {dateShort(date)}</h2>
                {summary.status === "open" && (
                  <div className="flex gap-2">
                    <Button size="sm" variant="secondary" icon={<ArrowUpCircle size={15} />} onClick={() => { setAdjustAmount(""); setAdjustReason(""); setActionError(""); setAdjustOpen("addition"); }}>Add cash</Button>
                    <Button size="sm" variant="secondary" icon={<ArrowDownCircle size={15} />} onClick={() => { setAdjustAmount(""); setAdjustReason(""); setActionError(""); setAdjustOpen("withdrawal"); }}>Withdraw</Button>
                  </div>
                )}
              </div>
              <div className="mt-2 divide-y divide-line/50">
                <Line label="Opening cash" value={summary.opening_cash} />
                <Line label="Cash from sales" value={summary.cash_sales} sign="+" />
                <Line label="Customer payments collected in cash" value={summary.customer_collections} sign="+" />
                <Line label="Cash additions / deposits" value={summary.cash_additions} sign="+" />
                <Line label="Payments to vendors / purchases (cash)" value={summary.vendor_payments} sign="−" />
                <Line label="Cash expenses" value={summary.cash_expenses} sign="−" />
                <Line label="Cash refunds" value={summary.cash_refunds} sign="−" />
                <Line label="Owner withdrawals" value={summary.cash_withdrawals} sign="−" />
              </div>
              <div className="mt-2 rounded-xl bg-ink/50 px-4 py-3">
                <Line label="Expected cash in drawer" value={summary.expected_cash} strong />
              </div>
              <div className="mt-3 rounded-xl border border-sky-400/20 bg-sky-500/10 px-3.5 py-3 text-sm text-sky-100">
                Digital receipts today (Easypaisa, JazzCash, bank): <b>{money(summary.digital_received)}</b>
              </div>
            </Card>

            <Card className="p-4 sm:p-5">
              {summary.status === "closed" ? (
                <>
                  <div className="flex items-center gap-2 text-mint"><LockKeyhole size={20} /><h2 className="text-xl font-bold text-white">Day closed</h2></div>
                  <div className="mt-4 space-y-3">
                    <div className="flex justify-between rounded-xl bg-ink/45 px-3.5 py-3"><span className="text-slate-400">Expected</span><span className="font-bold text-white">{money(summary.expected_cash)}</span></div>
                    <div className="flex justify-between rounded-xl bg-ink/45 px-3.5 py-3"><span className="text-slate-400">Counted</span><span className="font-bold text-white">{money(summary.counted_cash)}</span></div>
                    <div className={cx("flex justify-between rounded-xl px-3.5 py-3", num(summary.difference) === 0 ? "bg-mint/10 text-mint" : "bg-danger/10 text-red-300")}><span>Difference</span><span className="font-bold">{num(summary.difference) > 0 ? "+" : ""}{money(summary.difference)}</span></div>
                  </div>
                  {summary.notes && <p className="mt-3 rounded-xl bg-ink/45 p-3 text-sm leading-relaxed text-slate-400"><span className="font-semibold text-slate-300">Explanation:</span> {summary.notes}</p>}
                  <p className="mt-3 text-xs text-slate-500">Closed {summary.closed_at ? dateTime(summary.closed_at) : ""}{summary.closed_by_name ? ` by ${summary.closed_by_name}` : ""}</p>
                </>
              ) : (
                <form onSubmit={closeDay}>
                  <div className="flex items-center gap-2 text-mint"><Calculator size={20} /><h2 className="text-xl font-bold text-white">Count the drawer</h2></div>
                  <p className="mt-1.5 text-sm leading-relaxed text-slate-400">Enter only the physical cash you counted. The difference is calculated automatically.</p>
                  {actionError && <div className="mt-3"><ErrorBanner message={actionError} /></div>}
                  <div className="mt-4 space-y-3.5">
                    <Field label="Actual counted cash (PKR)"><Input type="number" min={0} step="0.01" value={counted} onChange={(e) => setCounted(e.target.value)} placeholder="0.00" className="text-lg font-bold" inputMode="decimal" /></Field>
                    <div className={cx("rounded-xl px-3.5 py-2.5 text-sm font-semibold", difference == null ? "bg-ink/45 text-slate-500" : Math.abs(difference) < 0.01 ? "bg-mint/10 text-mint" : "bg-danger/10 text-red-300")}>
                      Difference: {difference == null ? "Enter counted cash" : `${difference > 0 ? "+" : ""}${money(difference)}`}
                    </div>
                    <Field label="Explanation for discrepancy" hint="Required whenever counted cash does not match expected cash.">
                      <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Rs 200 change given without bill, owner took Rs 5,000" className="min-h-[72px]" />
                    </Field>
                    <Button type="submit" size="lg" className="w-full" loading={saving} icon={<LockKeyhole size={18} />}>Close day</Button>
                  </div>
                </form>
              )}
            </Card>
          </div>
          {difference != null && summary.status === "open" && Math.abs(difference) > 0.009 && (
            <p className="mt-3 flex items-center gap-2 rounded-xl border border-amber/20 bg-amber/10 px-3.5 py-2.5 text-sm text-amber"><AlertTriangle size={16} /> Drawer variance of {money(Math.abs(difference))}. A written explanation will be stored with the closed session.</p>
          )}
        </>
      )}

      <Card className="mt-4 p-4">
        <h2 className="font-bold text-white">Recent cash days</h2>
        {sessions.length === 0 ? <p className="mt-3 text-sm text-slate-500">No cash day has been started yet.</p> : (
          <div className="table-wrap mt-3">
            <table className="data-table min-w-[620px]">
              <thead><tr><th>Business date</th><th>Status</th><th className="text-right">Opening</th><th className="text-right">Expected</th><th className="text-right">Counted</th><th className="text-right">Difference</th></tr></thead>
              <tbody>
                {sessions.map((s) => (
                  <tr key={s.id} className="cursor-pointer" onClick={() => setDate(s.business_date)}>
                    <td className="font-medium text-white">{dateShort(s.business_date)}</td>
                    <td><Badge tone={s.status === "closed" ? "green" : "amber"}>{s.status}</Badge></td>
                    <td className="text-right">{money(s.opening_cash)}</td>
                    <td className="text-right">{s.expected_cash != null ? money(s.expected_cash) : "—"}</td>
                    <td className="text-right">{s.counted_cash != null ? money(s.counted_cash) : "—"}</td>
                    <td className={cx("text-right font-semibold", s.difference != null && num(s.difference) !== 0 ? "text-danger" : "text-mint")}>{s.difference != null ? money(s.difference) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={!!adjustOpen} onClose={() => { setAdjustOpen(null); setActionError(""); }} title={adjustOpen === "withdrawal" ? "Owner cash withdrawal" : "Add cash to drawer"} footer={
        <>
          <Button variant="ghost" onClick={() => setAdjustOpen(null)}>Cancel</Button>
          <Button type="submit" form="cash-adjust-form" loading={adjustSaving}>{adjustOpen === "withdrawal" ? "Record withdrawal" : "Add cash"}</Button>
        </>
      }>
        <form id="cash-adjust-form" onSubmit={saveAdjustment} className="space-y-4">
          {actionError && <ErrorBanner message={actionError} />}
          <Field label="Amount (PKR)"><Input type="number" min="0.01" step="0.01" value={adjustAmount} onChange={(e) => setAdjustAmount(e.target.value)} required autoFocus /></Field>
          <Field label="Reason"><Textarea value={adjustReason} onChange={(e) => setAdjustReason(e.target.value)} required placeholder={adjustOpen === "withdrawal" ? "e.g. owner took cash for personal use" : "e.g. change brought from bank"} /></Field>
          <p className="text-xs text-slate-500">This adjustment changes expected drawer cash and is saved with your employee identity and timestamp.</p>
        </form>
      </Modal>
    </div>
  );
}
