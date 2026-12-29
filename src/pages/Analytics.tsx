import { useEffect, useMemo, useState } from "react";
import { BarChart3, Boxes, DollarSign, FileDown, Printer, TrendingDown, TrendingUp, Users, WalletCards } from "lucide-react";
import { supabase } from "../lib/supabase";
import { useRefreshTick } from "../lib/hooks";
import { dateRangeFor, dateShort, errorMessage, karachiToday, money, num, pct } from "../lib/format";
import { Badge, Button, Card, Empty, ErrorBanner, Field, Input, Loading, PageHeader, Select, cx } from "../components/ui";

interface NamedMetric { name: string; revenue: number; profit: number; units: number }
interface PaymentMetric { method: string; amount: number; count: number }
interface ProductMetric { product_id?: string; name: string; category?: string; brand?: string; units: number; revenue: number; profit: number; quantity?: number; units_sold_30d?: number; days_left?: number | null }
interface Analytics {
  period: { revenue: number; cogs: number; gross_profit: number; expenses: number; net_profit: number; discounts: number; refunds: number; bills: number; units: number; avg_bill: number; credit_sales: number; cash_collected: number; receivables: number };
  snapshots: { today: number; week: number; month: number; year: number };
  top_sold: ProductMetric[];
  top_profit: ProductMetric[];
  slow_moving: ProductMetric[];
  by_category: NamedMetric[];
  by_brand: NamedMetric[];
  by_employee: NamedMetric[];
  by_payment: PaymentMetric[];
  most_sold_today: { name: string; units: number } | null;
  most_sold_week: { name: string; units: number } | null;
  most_sold_month: { name: string; units: number } | null;
  most_profitable: { name: string; profit: number } | null;
  depleting: ProductMetric[];
}

function Bars({ rows, valueKey = "revenue", labelKey = "name", moneyFormat = true }: { rows: Array<Record<string, unknown>>; valueKey?: string; labelKey?: string; moneyFormat?: boolean }) {
  const max = Math.max(1, ...rows.map((r) => num(r[valueKey] as number)));
  if (!rows.length) return <p className="py-4 text-sm text-slate-500">No data for this period.</p>;
  return (
    <div className="space-y-3">
      {rows.slice(0, 8).map((r, i) => {
        const value = num(r[valueKey] as number);
        return (
          <div key={i}>
            <div className="mb-1 flex items-center justify-between gap-3 text-sm">
              <span className="truncate text-slate-300">{String(r[labelKey] || "—")}</span>
              <span className="shrink-0 font-semibold text-white">{moneyFormat ? money(value) : value}{r.units != null ? <span className="ml-2 text-xs font-normal text-slate-500">{num(r.units as number)} sold</span> : null}</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-ink/70"><div className="h-full rounded-full bg-mint/80" style={{ width: `${Math.max(2, (value / max) * 100)}%` }} /></div>
          </div>
        );
      })}
    </div>
  );
}

export default function Analytics() {
  const tick = useRefreshTick(["sales", "payments", "expenses", "purchases"]);
  const [preset, setPreset] = useState("month");
  const [customFrom, setCustomFrom] = useState(karachiToday());
  const [customTo, setCustomTo] = useState(karachiToday());
  const [reload, setReload] = useState(0);
  const [data, setData] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const range = useMemo(() => preset === "custom" ? { from: customFrom || "2000-01-01", to: customTo || karachiToday(), label: "Custom range" } : dateRangeFor(preset), [preset, customFrom, customTo]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    supabase()
      .rpc("analytics_summary", { p_from: range.from, p_to: range.to, p_today: karachiToday() })
      .then(({ data: result, error: err }) => {
        if (!active) return;
        if (err) setError(errorMessage(err));
        else setData(result as Analytics);
        setLoading(false);
      });
    return () => { active = false; };
  }, [range.from, range.to, tick, reload]);

  if (loading && !data) return <Loading label="Calculating business analytics…" />;
  if (error && !data) return <ErrorBanner message={error} onRetry={() => setReload((n) => n + 1)} />;
  if (!data) return <Empty title="No analytics data" />;

  const p = data.period;
  return (
    <div>
      <PageHeader
        title="Analytics"
        subtitle="Revenue, gross profit, net profit and cash are shown separately — they are never the same number."
        actions={<Button variant="secondary" icon={<Printer size={17} />} onClick={() => window.print()}>Print</Button>}
      />
      {error && <div className="mb-4"><ErrorBanner message={error} /></div>}

      <Card className="no-print p-4">
        <div className="grid gap-3 sm:grid-cols-[200px_1fr]">
          <Field label="Analytics period">
            <Select value={preset} onChange={(e) => setPreset(e.target.value)}>
              <option value="today">Today</option><option value="yesterday">Yesterday</option><option value="week">This week</option><option value="last_week">Previous week</option><option value="month">This month</option><option value="last_month">Previous month</option><option value="year">This year</option><option value="last_year">Previous year</option><option value="all">All time</option><option value="custom">Custom range</option>
            </Select>
          </Field>
          {preset === "custom" ? (
            <div className="grid grid-cols-2 gap-2">
              <Field label="From"><Input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} /></Field>
              <Field label="To"><Input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} /></Field>
            </div>
          ) : (
            <div className="flex items-end pb-2 text-sm text-slate-500"><span>{range.label}: <b className="text-slate-300">{dateShort(range.from)}</b> to <b className="text-slate-300">{dateShort(range.to)}</b></span></div>
          )}
        </div>
      </Card>

      <section className="mt-4">
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Revenue snapshots (net of refunds)</h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Card className="p-4"><p className="text-xs text-slate-500">Revenue today</p><p className="mt-1 text-2xl font-bold text-mint">{money(data.snapshots.today)}</p></Card>
          <Card className="p-4"><p className="text-xs text-slate-500">Revenue this week</p><p className="mt-1 text-2xl font-bold text-mint">{money(data.snapshots.week)}</p></Card>
          <Card className="p-4"><p className="text-xs text-slate-500">Revenue this month</p><p className="mt-1 text-2xl font-bold text-mint">{money(data.snapshots.month)}</p></Card>
          <Card className="p-4"><p className="text-xs text-slate-500">Revenue this year</p><p className="mt-1 text-2xl font-bold text-mint">{money(data.snapshots.year)}</p></Card>
        </div>
      </section>

      <section className="mt-4">
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Selected period · {range.label}</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-5">
          <Card className="p-4"><p className="text-xs text-slate-500">Revenue (sales − refunds)</p><p className="mt-1 text-xl font-bold text-white">{money(p.revenue)}</p><p className="mt-1 text-[11px] text-slate-600">Gross sales billed, net of approved refunds</p></Card>
          <Card className="p-4"><p className="text-xs text-slate-500">Cost of goods sold</p><p className="mt-1 text-xl font-bold text-white">{money(p.cogs)}</p><p className="mt-1 text-[11px] text-slate-600">Historical wholesale cost at sale time</p></Card>
          <Card className="p-4"><p className="text-xs text-slate-500">Gross profit</p><p className="mt-1 text-xl font-bold text-mint">{money(p.gross_profit)}</p><p className="mt-1 text-[11px] text-slate-600">Revenue − cost of goods sold</p></Card>
          <Card className="p-4"><p className="text-xs text-slate-500">Recorded expenses</p><p className="mt-1 text-xl font-bold text-amber">{money(p.expenses)}</p><p className="mt-1 text-[11px] text-slate-600">Rent, salaries, bills and other costs</p></Card>
          <Card className="p-4"><p className="text-xs text-slate-500">Net profit (after expenses)</p><p className={cx("mt-1 text-xl font-bold", num(p.net_profit) >= 0 ? "text-mint" : "text-danger")}>{money(p.net_profit)}</p><p className="mt-1 text-[11px] text-slate-600">Gross profit − recorded expenses</p></Card>
          <Card className="p-4"><p className="text-xs text-slate-500">Average bill value</p><p className="mt-1 text-xl font-bold text-white">{money(p.avg_bill)}</p></Card>
          <Card className="p-4"><p className="text-xs text-slate-500">Bills / units sold</p><p className="mt-1 text-xl font-bold text-white">{num(p.bills)} <span className="text-sm font-normal text-slate-500">/ {num(p.units)}</span></p></Card>
          <Card className="p-4"><p className="text-xs text-slate-500">Credit sales</p><p className="mt-1 text-xl font-bold text-amber">{money(p.credit_sales)}</p><p className="mt-1 text-[11px] text-slate-600">Receivable, not cash received</p></Card>
          <Card className="p-4"><p className="text-xs text-slate-500">Cash collected</p><p className="mt-1 text-xl font-bold text-white">{money(p.cash_collected)}</p><p className="mt-1 text-[11px] text-slate-600">Bill payments + customer khata collections</p></Card>
          <Card className="p-4"><p className="text-xs text-slate-500">Outstanding receivables</p><p className="mt-1 text-xl font-bold text-amber">{money(p.receivables)}</p><p className="mt-1 text-[11px] text-slate-600">Current customer udhaar + installments</p></Card>
        </div>
      </section>

      <section className="mt-4 grid gap-3 sm:grid-cols-3">
        <Card className="p-4"><p className="text-[11px] uppercase tracking-wide text-slate-500">Most sold today</p><p className="mt-1 font-bold text-white">{data.most_sold_today?.name || "No sales today"}</p>{data.most_sold_today && <p className="text-xs text-mint">{data.most_sold_today.units} units</p>}</Card>
        <Card className="p-4"><p className="text-[11px] uppercase tracking-wide text-slate-500">Most sold this week</p><p className="mt-1 font-bold text-white">{data.most_sold_week?.name || "No sales this week"}</p>{data.most_sold_week && <p className="text-xs text-mint">{data.most_sold_week.units} units</p>}</Card>
        <Card className="p-4"><p className="text-[11px] uppercase tracking-wide text-slate-500">Most sold this month</p><p className="mt-1 font-bold text-white">{data.most_sold_month?.name || "No sales this month"}</p>{data.most_sold_month && <p className="text-xs text-mint">{data.most_sold_month.units} units</p>}</Card>
      </section>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <Card className="p-4">
          <h2 className="flex items-center gap-2 font-bold text-white"><TrendingUp size={17} className="text-mint" /> Best-selling products</h2>
          <div className="table-wrap mt-3">
            <table className="data-table min-w-[520px]">
              <thead><tr><th>Product</th><th className="text-right">Units</th><th className="text-right">Revenue</th><th className="text-right">Gross profit</th></tr></thead>
              <tbody>{data.top_sold.slice(0, 10).map((r) => <tr key={r.product_id || r.name}><td><p className="font-medium text-white">{r.name}</p><p className="text-xs text-slate-600">{[r.brand, r.category].filter(Boolean).join(" · ")}</p></td><td className="text-right">{num(r.units)}</td><td className="text-right text-slate-300">{money(r.revenue)}</td><td className="text-right text-mint">{money(r.profit)}</td></tr>)}</tbody>
            </table>
          </div>
          {data.top_sold.length === 0 && <p className="mt-3 text-sm text-slate-500">No sales in this period.</p>}
        </Card>

        <Card className="p-4">
          <h2 className="flex items-center gap-2 font-bold text-white"><DollarSign size={17} className="text-mint" /> Most profitable products</h2>
          <div className="table-wrap mt-3">
            <table className="data-table min-w-[520px]">
              <thead><tr><th>Product</th><th className="text-right">Units</th><th className="text-right">Revenue</th><th className="text-right">Gross profit</th></tr></thead>
              <tbody>{data.top_profit.slice(0, 10).map((r) => <tr key={r.product_id || r.name}><td><p className="font-medium text-white">{r.name}</p><p className="text-xs text-slate-600">{[r.brand, r.category].filter(Boolean).join(" · ")}</p></td><td className="text-right">{num(r.units)}</td><td className="text-right text-slate-300">{money(r.revenue)}</td><td className="text-right text-mint">{money(r.profit)}</td></tr>)}</tbody>
            </table>
          </div>
          {data.most_profitable && <p className="mt-3 rounded-xl bg-mint/10 px-3 py-2 text-sm text-mint">Most profitable item: <b>{data.most_profitable.name}</b> · {money(data.most_profitable.profit)} gross profit</p>}
          {data.top_profit.length === 0 && <p className="mt-3 text-sm text-slate-500">No sales in this period.</p>}
        </Card>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <Card className="p-4"><h2 className="mb-3 flex items-center gap-2 font-bold text-white"><Boxes size={17} className="text-mint" /> Sales by category</h2><Bars rows={data.by_category as unknown as Array<Record<string, unknown>>} /></Card>
        <Card className="p-4"><h2 className="mb-3 flex items-center gap-2 font-bold text-white"><Boxes size={17} className="text-mint" /> Sales by brand</h2><Bars rows={data.by_brand as unknown as Array<Record<string, unknown>>} /></Card>
        <Card className="p-4"><h2 className="mb-3 flex items-center gap-2 font-bold text-white"><Users size={17} className="text-mint" /> Sales by employee</h2><Bars rows={data.by_employee as unknown as Array<Record<string, unknown>>} /></Card>
        <Card className="p-4"><h2 className="mb-3 flex items-center gap-2 font-bold text-white"><WalletCards size={17} className="text-mint" /> Sales by payment method</h2><Bars rows={data.by_payment as unknown as Array<Record<string, unknown>>} labelKey="method" valueKey="amount" /></Card>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <Card className="p-4">
          <h2 className="flex items-center gap-2 font-bold text-white"><TrendingDown size={17} className="text-amber" /> Products approaching stock depletion</h2>
          {data.depleting.length === 0 ? <p className="mt-3 text-sm text-slate-500">No product is projected to run out within the configured coverage window based on recent sales.</p> : (
            <div className="mt-3 space-y-2">
              {data.depleting.map((d) => (
                <div key={d.product_id || d.name} className="flex items-center justify-between gap-3 rounded-xl bg-ink/40 px-3.5 py-3">
                  <div className="min-w-0"><p className="truncate font-medium text-white">{d.name}</p><p className="text-xs text-slate-500">{num(d.units_sold_30d)} sold in last 30 days</p></div>
                  <div className="text-right"><p className="font-semibold text-amber">{num(d.quantity)} left</p><p className="text-[11px] text-slate-500">{d.days_left != null ? `~${Math.max(0, Math.round(num(d.days_left)))} days cover` : "No recent velocity"}</p></div>
                </div>
              ))}
            </div>
          )}
        </Card>
        <Card className="p-4">
          <h2 className="flex items-center gap-2 font-bold text-white"><TrendingDown size={17} className="text-slate-400" /> Slow-moving products</h2>
          {data.slow_moving.length === 0 ? <p className="mt-3 text-sm text-slate-500">No slow-moving stock with positive quantity was found.</p> : (
            <div className="table-wrap mt-3">
              <table className="data-table min-w-[480px]">
                <thead><tr><th>Product</th><th className="text-right">Stock</th><th className="text-right">Units sold</th><th className="text-right">Stock cost</th></tr></thead>
                <tbody>{data.slow_moving.slice(0, 10).map((r) => <tr key={r.product_id || r.name}><td className="text-white">{r.name}</td><td className="text-right">{num(r.quantity)}</td><td className="text-right text-slate-400">{num(r.units)}</td><td className="text-right text-slate-300">{money(num(r.quantity) * num((r as unknown as { wholesale_price?: number }).wholesale_price))}</td></tr>)}</tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <p className="mt-5 rounded-xl border border-line bg-panel/40 px-4 py-3 text-xs leading-relaxed text-slate-500">
        Revenue is net sales after refunds. Gross profit is revenue minus the historical wholesale cost stored on each sale. Net profit is gross profit minus expenses recorded in the selected period. Cash collected includes counter payments and customer khata collections; credit sales and outstanding receivables are money owed, not cash. {data.period.refunds > 0 ? `Refunds in this period: ${money(p.refunds)}. ` : ""}{data.period.discounts > 0 ? `Discounts given: ${money(p.discounts)}.` : ""}
      </p>
    </div>
  );
}
