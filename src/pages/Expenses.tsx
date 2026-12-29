import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ArrowDownToLine, CircleDollarSign, FileSpreadsheet, Plus, ReceiptText, Trash2 } from "lucide-react";
import { supabase } from "../lib/supabase";
import { useRefreshTick } from "../lib/hooks";
import { csvEscape, dateRangeFor, dateShort, downloadBlob, errorMessage, karachiToday, money, num, safeFileName } from "../lib/format";
import type { Expense } from "../types";
import { Button, Card, Empty, ErrorBanner, Field, Input, Loading, Modal, PageHeader, SearchBox, Select, Textarea } from "../components/ui";

const CATEGORIES = ["Rent", "Electricity", "Internet", "Salaries", "Transport", "Repairs", "Packaging", "Marketing", "Miscellaneous"];

export default function Expenses() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tick = useRefreshTick(["expenses"]);
  const [reload, setReload] = useState(0);
  const [rows, setRows] = useState<Expense[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [preset, setPreset] = useState("month");
  const [customFrom, setCustomFrom] = useState(karachiToday());
  const [customTo, setCustomTo] = useState(karachiToday());
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState("Rent");
  const [customCategory, setCustomCategory] = useState("");
  const [amount, setAmount] = useState("");
  const [expenseDate, setExpenseDate] = useState(karachiToday());
  const [description, setDescription] = useState("");
  const [method, setMethod] = useState("cash");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  useEffect(() => {
    if (params.get("new")) {
      setOpen(true);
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
        const all: Expense[] = [];
        for (let from = 0; ; from += 1000) {
          const { data, error: err } = await supabase().from("expenses_view").select("*").order("expense_date", { ascending: false }).order("created_at", { ascending: false }).range(from, from + 999);
          if (err) throw err;
          const chunk = (data as Expense[]) || [];
          all.push(...chunk);
          if (chunk.length < 1000) break;
        }
        if (active) setRows(all);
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

  const range = useMemo(() => preset === "custom" ? { from: customFrom || "2000-01-01", to: customTo || karachiToday(), label: "Custom range" } : dateRangeFor(preset), [preset, customFrom, customTo]);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return rows.filter((e) => {
      if (e.expense_date < range.from || e.expense_date > range.to) return false;
      return !term || [e.category, e.description, e.payment_method, e.created_by_name].some((v) => (v || "").toLowerCase().includes(term));
    });
  }, [rows, range, query]);

  const total = filtered.reduce((s, e) => s + num(e.amount), 0);
  const byCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of filtered) map.set(e.category, (map.get(e.category) || 0) + num(e.amount));
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [filtered]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setFormError("");
    const cat = category === "__custom" ? customCategory.trim() : category;
    if (!cat) return setFormError("Enter an expense category.");
    if (num(amount) <= 0) return setFormError("Expense amount must be greater than zero.");
    setSaving(true);
    try {
      const { error: err } = await supabase().rpc("record_expense", {
        p_category: cat,
        p_amount: num(amount),
        p_expense_date: expenseDate,
        p_description: description.trim() || null,
        p_payment_method: method,
      });
      if (err) throw err;
      setOpen(false);
      setAmount("");
      setDescription("");
      setCategory("Rent");
      setCustomCategory("");
      setReload((n) => n + 1);
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  function exportCsv() {
    const body = [["Date", "Category", "Description", "Payment method", "Amount", "Recorded by"], ...filtered.map((e) => [e.expense_date, e.category, e.description || "", e.payment_method, num(e.amount), e.created_by_name || ""])];
    const csv = body.map((r) => r.map(csvEscape).join(",")).join("\r\n");
    downloadBlob(`\uFEFF${csv}`, `expenses-${range.from}-to-${range.to}.csv`, "text/csv;charset=utf-8");
  }

  function exportExcel() {
    const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;");
    const headers = ["Date", "Category", "Description", "Payment method", "Amount", "Recorded by"];
    const html = `<html><head><meta charset="utf-8"></head><body><table border="1"><tr>${headers.map((h) => `<th>${h}</th>`).join("")}</tr>${filtered.map((e) => `<tr><td>${esc(e.expense_date)}</td><td>${esc(e.category)}</td><td>${esc(e.description || "")}</td><td>${esc(e.payment_method)}</td><td>${num(e.amount)}</td><td>${esc(e.created_by_name || "")}</td></tr>`).join("")}</table></body></html>`;
    downloadBlob(html, `${safeFileName(`expenses-${range.from}-to-${range.to}`)}.xls`, "application/vnd.ms-excel");
  }

  return (
    <div>
      <PageHeader
        title="Expenses"
        subtitle="Operating costs kept separate from gross profit so net profit is only calculated when expenses are recorded."
        actions={
          <>
            <Button variant="secondary" icon={<ArrowDownToLine size={17} />} onClick={exportExcel}>Excel</Button>
            <Button variant="secondary" icon={<FileSpreadsheet size={17} />} onClick={exportCsv}>CSV</Button>
            <Button icon={<Plus size={18} />} onClick={() => { setExpenseDate(karachiToday()); setFormError(""); setOpen(true); }}>Record expense</Button>
          </>
        }
      />
      {error && <div className="mb-4"><ErrorBanner message={error} onRetry={() => setReload((n) => n + 1)} /></div>}

      <div className="grid gap-3 sm:grid-cols-3">
        <Card className="p-4"><p className="text-xs text-slate-500">Expenses in period</p><p className="mt-1 text-2xl font-bold text-amber">{money(total)}</p><p className="mt-1 text-xs text-slate-500">{range.label} · {filtered.length} entries</p></Card>
        <Card className="p-4 sm:col-span-2">
          <p className="text-xs text-slate-500">Largest categories</p>
          {byCategory.length === 0 ? <p className="mt-2 text-sm text-slate-500">No expenses in this period.</p> : (
            <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
              {byCategory.slice(0, 6).map(([name, value]) => <span key={name} className="text-slate-400">{name} <b className="text-white">{money(value)}</b></span>)}
            </div>
          )}
        </Card>
      </div>

      <Card className="mt-4 p-4">
        <div className="grid gap-3 md:grid-cols-[1fr_190px]">
          <SearchBox value={query} onChange={setQuery} placeholder="Search category, description or employee…" />
          <Select value={preset} onChange={(e) => setPreset(e.target.value)} aria-label="Expense date filter">
            <option value="today">Today</option><option value="week">This week</option><option value="month">This month</option><option value="last_month">Previous month</option><option value="year">This year</option><option value="all">All time</option><option value="custom">Custom range</option>
          </Select>
        </div>
        {preset === "custom" && <div className="mt-3 grid gap-2 sm:grid-cols-2"><Field label="From"><Input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} /></Field><Field label="To"><Input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} /></Field></div>}
      </Card>

      {loading ? <Loading /> : filtered.length === 0 ? (
        <div className="mt-4"><Empty title="No expenses in this period" text="Record rent, electricity, salaries, transport and other shop costs as they are paid." action={<Button icon={<Plus size={17} />} onClick={() => setOpen(true)}>Record expense</Button>} /></div>
      ) : (
        <div className="table-wrap mt-4 bg-panel/60">
          <table className="data-table">
            <thead><tr><th>Date</th><th>Category</th><th>Description</th><th>Paid by</th><th>Recorded by</th><th className="text-right">Amount</th></tr></thead>
            <tbody>
              {filtered.map((e) => (
                <tr key={e.id}>
                  <td className="whitespace-nowrap text-slate-300">{dateShort(e.expense_date)}</td>
                  <td><span className="pill bg-amber/15 text-amber">{e.category}</span></td>
                  <td className="text-slate-400">{e.description || "—"}</td>
                  <td className="capitalize text-slate-400">{e.payment_method.replace("_", " ")}</td>
                  <td className="text-slate-400">{e.created_by_name || "—"}</td>
                  <td className="text-right font-semibold text-white">{money(e.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Record business expense" footer={
        <>
          <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
          <Button type="submit" form="expense-form" loading={saving} icon={<CircleDollarSign size={17} />}>Save expense</Button>
        </>
      }>
        <form id="expense-form" onSubmit={save} className="space-y-3.5">
          {formError && <ErrorBanner message={formError} />}
          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field label="Category">
              <Select value={category} onChange={(e) => setCategory(e.target.value)}>
                {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                <option value="__custom">Other (type below)</option>
              </Select>
            </Field>
            {category === "__custom" && <Field label="Custom category"><Input value={customCategory} onChange={(e) => setCustomCategory(e.target.value)} placeholder="Expense category" /></Field>}
            <Field label="Amount (PKR)"><Input type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required autoFocus className="text-lg font-bold" /></Field>
            <Field label="Expense date"><Input type="date" value={expenseDate} max={karachiToday()} onChange={(e) => setExpenseDate(e.target.value)} required /></Field>
            <Field label="Paid by">
              <Select value={method} onChange={(e) => setMethod(e.target.value)}><option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option><option value="easypaisa">Easypaisa</option><option value="jazzcash">JazzCash</option></Select>
            </Field>
            <Field label="Description (optional)" className="sm:col-span-2"><Textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What was this expense for?" className="min-h-[72px]" /></Field>
          </div>
          <p className="text-xs leading-relaxed text-slate-500">Cash expenses reduce expected cash in the daily cash closing. Expenses never alter gross profit; they are reported separately to calculate net profit.</p>
        </form>
      </Modal>
    </div>
  );
}
