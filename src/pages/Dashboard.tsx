import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BadgeDollarSign,
  Banknote,
  Boxes,
  CircleDollarSign,
  Clock3,
  CreditCard,
  PackageCheck,
  ReceiptText,
  Search,
  ShoppingCart,
  Smartphone,
  TrendingUp,
  Users,
  WalletCards,
  Warehouse,
} from "lucide-react";
import { supabase } from "../lib/supabase";
import { useStaff } from "../lib/auth";
import { useRefreshTick } from "../lib/hooks";
import { dateTime, errorMessage, karachiToday, money, num, todayLong } from "../lib/format";
import type { DashboardSummary } from "../types";
import { Badge, Button, Card, Empty, ErrorBanner, Loading, PageHeader, Stat } from "../components/ui";

function Trend({ now, previous, label }: { now: number; previous: number; label: string }) {
  const diff = now - previous;
  const pct = previous > 0 ? (diff / previous) * 100 : now > 0 ? 100 : 0;
  const good = diff >= 0;
  return (
    <p className="mt-2 flex items-center gap-1.5 text-xs text-slate-500">
      {good ? <ArrowUpRight size={14} className="text-mint" /> : <ArrowDownRight size={14} className="text-danger" />}
      <span className={good ? "text-mint" : "text-danger"}>{pct.toFixed(0)}%</span> vs previous week · {label}
    </p>
  );
}

export function AdminDashboard() {
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const tick = useRefreshTick();
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    setError("");
    supabase()
      .rpc("dashboard_summary", { p_today: karachiToday() })
      .then(({ data: result, error: err }) => {
        if (!active) return;
        if (err) setError(errorMessage(err));
        else setData(result as DashboardSummary);
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [tick]);

  if (loading) return <Loading label="Loading live business figures…" />;
  if (error && !data) return <ErrorBanner message={error} />;
  if (!data) return <Empty title="No dashboard data" text="The database returned no summary." />;

  const t = data.today;
  const w = data.week;
  const m = data.month;
  const inv = data.inventory;
  const cash = data.cash;
  const avgBill = t.bills > 0 ? t.sales / t.bills : 0;

  return (
    <div>
      <PageHeader
        title="Business dashboard"
        subtitle={todayLong()}
        actions={
          <>
            <Button variant="secondary" icon={<Search size={17} />} onClick={() => navigate("/price")}>Check price</Button>
            <Button icon={<ShoppingCart size={17} />} onClick={() => navigate("/sale")}>New sale</Button>
          </>
        }
      />
      {error && <div className="mb-4"><ErrorBanner message={error} /></div>}

      <section>
        <div className="mb-3 flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-slate-500"><Clock3 size={15} /> Today</div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
          <Stat label="Total sales" value={money(t.sales)} sub={`${t.bills} bills · avg ${money(avgBill)}`} tone="good" icon={<BadgeDollarSign size={18} />} />
          <Stat label="Gross profit" value={money(t.gross_profit)} sub={`Cost of goods ${money(t.cogs)}`} tone="good" icon={<TrendingUp size={18} />} />
          <Stat label="Units sold" value={num(t.units).toLocaleString()} sub="Pieces handed over" icon={<PackageCheck size={18} />} />
          <Stat label="Cash received" value={money(t.cash_received)} sub="Including customer collections" icon={<Banknote size={18} />} />
          <Stat label="Digital payments" value={money(t.digital_received)} sub="Easypaisa, JazzCash, bank" tone="info" icon={<Smartphone size={18} />} />
          <Stat label="Credit sales" value={money(t.credit_sales)} sub="Receivable, not cash" tone="warn" icon={<WalletCards size={18} />} />
          <Stat label="Customer collections" value={money(t.customer_collected)} sub="Udhaar and installments" icon={<Users size={18} />} />
          <Stat label="Expenses" value={money(t.expenses)} sub="Operating costs today" tone="warn" icon={<CircleDollarSign size={18} />} />
          <Stat label="Refunds" value={money(t.refunds)} sub="Approved refunds today" tone={t.refunds > 0 ? "bad" : "default"} icon={<ReceiptText size={18} />} />
          <Stat label="Cash expected in shop" value={money(cash.cash_expected_today)} sub="Opening + cash in − cash out" icon={<Warehouse size={18} />} />
        </div>
      </section>

      <section className="mt-6">
        <div className="mb-3 flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-slate-500"><TrendingUp size={15} /> This week</div>
        <div className="grid gap-3 md:grid-cols-4">
          <Card>
            <p className="text-[13px] text-slate-400">Total revenue</p>
            <p className="mt-1.5 text-2xl font-bold text-white">{money(w.revenue)}</p>
            <Trend now={w.revenue} previous={w.previous_revenue} label="revenue" />
          </Card>
          <Card>
            <p className="text-[13px] text-slate-400">Gross profit</p>
            <p className="mt-1.5 text-2xl font-bold text-mint">{money(w.gross_profit)}</p>
            <Trend now={w.gross_profit} previous={w.previous_gross_profit} label="profit" />
          </Card>
          <Card>
            <p className="text-[13px] text-slate-400">Units sold</p>
            <p className="mt-1.5 text-2xl font-bold text-white">{num(w.units).toLocaleString()}</p>
            <Trend now={w.units} previous={w.previous_units} label="units" />
          </Card>
          <Card>
            <p className="text-[13px] text-slate-400">Transactions</p>
            <p className="mt-1.5 text-2xl font-bold text-white">{num(w.bills).toLocaleString()}</p>
            <Trend now={w.bills} previous={w.previous_bills} label="bills" />
          </Card>
        </div>
      </section>

      <section className="mt-6 grid gap-4 xl:grid-cols-2">
        <Card>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-bold text-white">This month at a glance</h2>
            <Link to="/analytics" className="text-sm font-semibold text-mint">Full analytics →</Link>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl bg-ink/45 p-3"><p className="text-xs text-slate-500">Revenue</p><p className="mt-1 text-lg font-bold text-white">{money(m.revenue, true)}</p></div>
            <div className="rounded-xl bg-ink/45 p-3"><p className="text-xs text-slate-500">Gross profit</p><p className="mt-1 text-lg font-bold text-mint">{money(m.gross_profit, true)}</p></div>
            <div className="rounded-xl bg-ink/45 p-3"><p className="text-xs text-slate-500">Units sold</p><p className="mt-1 text-lg font-bold text-white">{num(m.units).toLocaleString()}</p></div>
            <div className="rounded-xl bg-ink/45 p-3"><p className="text-xs text-slate-500">Bills</p><p className="mt-1 text-lg font-bold text-white">{num(m.bills).toLocaleString()}</p></div>
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Best sellers this month</p>
              {m.top_products?.length ? (
                <div className="space-y-2">
                  {m.top_products.slice(0, 5).map((p, i) => (
                    <div key={`${p.name}-${i}`} className="flex items-center justify-between gap-2 text-sm">
                      <span className="min-w-0 truncate text-slate-300">{i + 1}. {p.name}</span>
                      <span className="shrink-0 text-slate-500">{p.units} sold · <span className="text-mint">{money(p.profit)}</span></span>
                    </div>
                  ))}
                </div>
              ) : <p className="text-sm text-slate-600">No sales recorded this month.</p>}
            </div>
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Category performance</p>
              {m.category_sales?.length ? (
                <div className="space-y-2">
                  {m.category_sales.slice(0, 5).map((c) => (
                    <div key={c.name} className="flex items-center justify-between gap-2 text-sm">
                      <span className="truncate text-slate-300">{c.name}</span>
                      <span className="shrink-0 text-slate-500">{c.units} pcs · <span className="text-white">{money(c.revenue, true)}</span></span>
                    </div>
                  ))}
                </div>
              ) : <p className="text-sm text-slate-600">No category sales yet.</p>}
            </div>
          </div>
        </Card>

        <div className="grid gap-4 sm:grid-cols-2">
          <Card>
            <div className="flex items-center gap-2 text-slate-400"><Boxes size={18} /><p className="text-sm font-medium">Inventory value</p></div>
            <p className="mt-3 text-2xl font-bold text-white">{money(inv.stock_cost)}</p>
            <p className="mt-1 text-xs text-slate-500">Wholesale cost of stock on hand</p>
            <div className="mt-4 space-y-2 border-t border-line pt-3 text-sm">
              <div className="flex justify-between"><span className="text-slate-500">Potential retail value</span><span className="font-semibold text-mint">{money(inv.retail_value)}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Potential gross profit</span><span className="font-semibold text-white">{money(inv.retail_value - inv.stock_cost)}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Unique products</span><span className="font-semibold text-white">{num(inv.unique_products)}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Available units</span><span className="font-semibold text-white">{num(inv.units).toLocaleString()}</span></div>
            </div>
          </Card>
          <Card>
            <div className="flex items-center gap-2 text-slate-400"><WalletCards size={18} /><p className="text-sm font-medium">Receivables &amp; payables</p></div>
            <div className="mt-3 space-y-3">
              <div><p className="text-xs text-slate-500">Customer udhaar</p><p className="text-xl font-bold text-amber">{money(cash.customer_outstanding)}</p></div>
              <div><p className="text-xs text-slate-500">Installment receivables</p><p className="text-xl font-bold text-amber">{money(cash.installment_receivable)}</p></div>
              <div><p className="text-xs text-slate-500">Overdue installments</p><p className="text-xl font-bold text-danger">{num(cash.overdue_installments)}</p></div>
              <div><p className="text-xs text-slate-500">Vendor payables</p><p className="text-xl font-bold text-white">{money(cash.vendor_outstanding)}</p></div>
            </div>
          </Card>
        </div>
      </section>

      <section className="mt-6 grid gap-4 xl:grid-cols-2">
        <Card>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 font-bold text-white"><AlertTriangle size={17} className="text-amber" /> Low stock</h2>
            <Link to="/stock?report=low" className="text-sm font-semibold text-mint">Reorder list →</Link>
          </div>
          {inv.low_stock?.length ? (
            <div className="space-y-2">
              {inv.low_stock.slice(0, 8).map((p) => (
                <button key={p.id} type="button" onClick={() => navigate(`/products?edit=${p.id}`)} className="flex w-full items-center justify-between gap-3 rounded-xl bg-ink/40 px-3.5 py-3 text-left hover:bg-white/[0.04]">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-white">{p.name}</span>
                    <span className="text-xs text-slate-500">Threshold {p.low_stock_threshold}</span>
                  </span>
                  <Badge tone={p.quantity === 0 ? "red" : "amber"}>{p.quantity === 0 ? "Out of stock" : `${p.quantity} left`}</Badge>
                </button>
              ))}
            </div>
          ) : <p className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-slate-500">All products are above their low-stock threshold.</p>}
        </Card>

        <Card>
          <h2 className="mb-3 flex items-center gap-2 font-bold text-white"><CreditCard size={17} className="text-mint" /> Quick actions</h2>
          <div className="grid grid-cols-2 gap-2.5">
            {[
              { to: "/sale", label: "New sale", icon: ShoppingCart },
              { to: "/products?new=1", label: "Add product", icon: Boxes },
              { to: "/purchases?new=1", label: "Record purchase", icon: Warehouse },
              { to: "/customers?new=1", label: "Add customer", icon: Users },
              { to: "/vendors?new=1", label: "Add vendor", icon: WalletCards },
              { to: "/expenses?new=1", label: "Record expense", icon: CircleDollarSign },
            ].map((a) => {
              const Icon = a.icon;
              return (
                <Link key={a.to} to={a.to} className="flex min-h-[58px] items-center gap-3 rounded-xl border border-line bg-ink/35 px-3.5 text-sm font-semibold text-slate-200 hover:border-mint/40 hover:text-white">
                  <Icon size={18} className="text-mint" /> {a.label}
                </Link>
              );
            })}
          </div>
          <p className="mt-4 text-xs leading-relaxed text-slate-500">All figures above are calculated from posted sales, payments, purchases, stock movements and expenses. Nothing on this dashboard is hardcoded.</p>
        </Card>
      </section>
    </div>
  );
}

export function CashierHome() {
  const staff = useStaff();
  const [sales, setSales] = useState<Array<{ id: string; bill_no: number; total: number; created_at: string; payment_status: string }>>([]);
  const [loading, setLoading] = useState(true);
  const tick = useRefreshTick();
  const navigate = useNavigate();
  const today = karachiToday();

  useEffect(() => {
    if (!staff) return;
    let active = true;
    supabase()
      .from("cashier_sales")
      .select("id,bill_no,total,created_at,payment_status")
      .eq("business_date", today)
      .order("created_at", { ascending: false })
      .limit(50)
      .then(({ data }) => {
        if (active) {
          setSales((data as typeof sales) || []);
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [tick, today, staff]);

  const total = sales.reduce((sum, s) => sum + Number(s.total), 0);
  const isCashier = staff?.role === "cashier";

  return (
    <div>
      <PageHeader title={`Hello, ${staff?.employee.full_name.split(" ")[0] || "there"}`} subtitle={`${todayLong()} · Ready to serve customers`} />
      <div className="grid gap-4 lg:grid-cols-[1.2fr_.8fr]">
        <Card className="overflow-hidden bg-gradient-to-br from-[#14243a] to-[#102033] p-5 sm:p-7">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-mint">Point of sale</p>
          <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-white">Start a new sale</h2>
          <p className="mt-2 max-w-md text-sm leading-relaxed text-slate-400">Search a product, add it to the bill, take payment and print the receipt in seconds.</p>
          <Button size="lg" className="mt-5 w-full sm:w-auto" icon={<ShoppingCart size={20} />} onClick={() => navigate("/sale")}>
            Open New Sale
          </Button>
        </Card>
        <div className="grid grid-cols-2 gap-3">
          <Stat label="My sales today" value={money(total)} sub={`${sales.length} bills`} tone="good" icon={<BadgeDollarSign size={18} />} />
          <Stat label="Mode" value={isCashier ? "Cashier" : "Admin"} sub={staff?.employee.full_name} icon={<Users size={18} />} />
          <Link to="/price" className="card flex min-h-[112px] flex-col justify-between p-4 hover:border-mint/40">
            <Search size={21} className="text-mint" /><span className="font-semibold text-white">Check Price</span><span className="text-xs text-slate-500">Look up any product</span>
          </Link>
          <Link to="/sales" className="card flex min-h-[112px] flex-col justify-between p-4 hover:border-mint/40">
            <ReceiptText size={21} className="text-mint" /><span className="font-semibold text-white">My Sales</span><span className="text-xs text-slate-500">Today's receipts</span>
          </Link>
          {staff?.employee.can_collect_payments && (
            <Link to="/customers" className="card col-span-2 flex min-h-[78px] items-center gap-3 p-4 hover:border-mint/40">
              <WalletCards size={21} className="text-amber" /><span><span className="block font-semibold text-white">Collect customer payment</span><span className="text-xs text-slate-500">Udhaar and installments</span></span>
            </Link>
          )}
        </div>
      </div>

      <Card className="mt-5">
        <h2 className="font-bold text-white">Recent bills today</h2>
        {loading ? (
          <Loading />
        ) : sales.length === 0 ? (
          <div className="mt-3"><Empty title="No bills yet" text="Your first sale today will appear here." /></div>
        ) : (
          <div className="mt-3 divide-y divide-line/60">
            {sales.slice(0, 10).map((s) => (
              <button key={s.id} type="button" onClick={() => navigate(`/sales?bill=${s.id}`)} className="flex w-full items-center justify-between gap-3 py-3 text-left">
                <div><p className="font-semibold text-white">Bill #{s.bill_no}</p><p className="text-xs text-slate-500">{dateTime(s.created_at)}</p></div>
                <div className="text-right"><p className="font-bold text-white">{money(s.total)}</p><p className="text-xs capitalize text-slate-500">{s.payment_status.replace("_", " ")}</p></div>
              </button>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
