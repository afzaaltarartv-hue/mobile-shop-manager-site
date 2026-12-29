import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Clock3,
  Phone,
  Plus,
  Search,
  UserPlus,
  Users,
  WalletCards,
} from "lucide-react";
import { supabase } from "../lib/supabase";
import { useStaff } from "../lib/auth";
import { useDebounced, useRefreshTick } from "../lib/hooks";
import { dateShort, errorMessage, karachiToday, money, num } from "../lib/format";
import type { Customer, CustomerAccount } from "../types";
import { Badge, Button, Card, Empty, ErrorBanner, Field, Input, Loading, Modal, PageHeader, SearchBox, Select, Textarea } from "../components/ui";
import { CollectPaymentModal, type CollectTarget } from "../components/Payments";

interface KhataSummary {
  total_customers: number;
  total_udhaar: number;
  total_installment: number;
  payments_today: number;
  payments_week: number;
  payments_month: number;
  overdue_customers: number;
  upcoming_installments: number;
  upcoming_amount: number;
  fully_paid: number;
}

function SummaryCard({ label, value, sub, tone = "white" }: { label: string; value: string; sub?: string; tone?: string }) {
  const color = tone === "amber" ? "text-amber" : tone === "mint" ? "text-mint" : tone === "red" ? "text-danger" : "text-white";
  return (
    <Card className="p-4">
      <p className="text-[12px] font-medium leading-tight text-slate-400">{label}</p>
      <p className={`mt-1.5 text-xl font-bold ${color}`}>{value}</p>
      {sub && <p className="mt-1 text-[11px] text-slate-500">{sub}</p>}
    </Card>
  );
}

export default function CustomerKhata() {
  const staff = useStaff();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tick = useRefreshTick(["customers", "customer_accounts", "installments", "payments"]);
  const [reload, setReload] = useState(0);
  const [summary, setSummary] = useState<KhataSummary | null>(null);
  const [accounts, setAccounts] = useState<CustomerAccount[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const debounced = useDebounced(query, 200);
  const [tab, setTab] = useState<"active" | "settled" | "customers">("active");
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState({ full_name: "", phone: "", phone2: "", address: "", cnic: "", notes: "" });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [collect, setCollect] = useState<CollectTarget | null>(null);
  const canCollect = staff?.role === "admin" || !!staff?.employee.can_collect_payments;

  useEffect(() => {
    if (params.get("new")) {
      setAddOpen(true);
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
        const sum = await sb.rpc("customer_khata_dashboard", { p_today: karachiToday() });
        if (sum.error) throw sum.error;
        const accs: CustomerAccount[] = [];
        for (let from = 0; ; from += 1000) {
          const { data, error: err } = await sb.from("customer_accounts_view").select("*").order("opened_at", { ascending: false }).range(from, from + 999);
          if (err) throw err;
          const chunk = (data as CustomerAccount[]) || [];
          accs.push(...chunk);
          if (chunk.length < 1000) break;
        }
        const custs: Customer[] = [];
        for (let from = 0; ; from += 1000) {
          const { data, error: err } = await sb.from("customer_balances").select("id,full_name,phone,address,balance,active_credit_accounts,created_at").order("full_name").range(from, from + 999);
          if (err) throw err;
          const chunk = (data as Customer[]) || [];
          custs.push(...chunk);
          if (chunk.length < 1000) break;
        }
        if (!active) return;
        setSummary(sum.data as KhataSummary);
        setAccounts(accs);
        setCustomers(custs);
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

  async function addCustomer(e: FormEvent) {
    e.preventDefault();
    setFormError("");
    if (!form.full_name.trim() || !form.phone.trim()) return setFormError("Full name and phone number are required.");
    setSaving(true);
    try {
      const { data, error: err } = await supabase().rpc("create_customer", {
        p_full_name: form.full_name.trim(),
        p_phone: form.phone.trim(),
        p_address: form.address.trim() || null,
        p_cnic: form.cnic.trim() || null,
        p_notes: form.notes.trim() || null,
        p_phone2: form.phone2.trim() || null,
      });
      if (err) throw err;
      const row = Array.isArray(data) ? data[0] : data;
      setAddOpen(false);
      setForm({ full_name: "", phone: "", phone2: "", address: "", cnic: "", notes: "" });
      setReload((n) => n + 1);
      if (row?.id) navigate(`/customers/${row.id}`);
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const filteredAccounts = useMemo(() => {
    const term = debounced.trim().toLowerCase();
    return accounts.filter((a) => {
      if (tab === "settled" && a.status !== "settled") return false;
      if (tab !== "settled" && a.status === "settled") return false;
      if (!term) return true;
      return [a.customer_name, a.customer_phone, a.product_summary, String(a.bill_no || "")].some((v) => (v || "").toLowerCase().includes(term));
    });
  }, [accounts, debounced, tab]);

  const filteredCustomers = useMemo(() => {
    const term = debounced.trim().toLowerCase();
    return customers.filter((c) => !term || [c.full_name, c.phone].some((v) => (v || "").toLowerCase().includes(term)));
  }, [customers, debounced]);

  if (loading && !summary) return <Loading label="Loading customer khata…" />;

  return (
    <div>
      <PageHeader
        title="Customer Khata"
        subtitle="Udhaar, installment plans, payment collection and customer statements."
        actions={
          <>
            <Button variant="secondary" icon={<Plus size={17} />} onClick={() => setAddOpen(true)}>Add customer</Button>
            <Button icon={<WalletCards size={17} />} onClick={() => navigate("/sale")}>New credit sale</Button>
          </>
        }
      />
      {error && <div className="mb-4"><ErrorBanner message={error} onRetry={() => setReload((n) => n + 1)} /></div>}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <SummaryCard label="Customers with credit" value={num(summary?.total_customers).toString()} sub={`${num(summary?.fully_paid)} fully settled accounts`} />
        <SummaryCard label="Simple udhaar outstanding" value={money(summary?.total_udhaar)} tone="amber" />
        <SummaryCard label="Installment receivables" value={money(summary?.total_installment)} tone="amber" />
        <SummaryCard label="Collected today" value={money(summary?.payments_today)} tone="mint" sub={`Week ${money(summary?.payments_week)} · Month ${money(summary?.payments_month)}`} />
        <SummaryCard label="Overdue customers" value={num(summary?.overdue_customers).toString()} tone={num(summary?.overdue_customers) > 0 ? "red" : "white"} sub={`${num(summary?.upcoming_installments)} installments due in 7 days · ${money(summary?.upcoming_amount)}`} />
      </div>

      <Card className="mt-4 p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex rounded-xl border border-line bg-ink/40 p-1">
            {(["active", "settled", "customers"] as const).map((t) => (
              <button key={t} type="button" onClick={() => setTab(t)} className={`min-h-[40px] rounded-lg px-3.5 text-sm font-semibold capitalize ${tab === t ? "bg-mint text-ink" : "text-slate-400"}`}>
                {t === "active" ? "Active credit" : t === "settled" ? "Settled" : "All customers"}
              </button>
            ))}
          </div>
          <div className="w-full lg:max-w-md"><SearchBox value={query} onChange={setQuery} placeholder="Search customer, phone, bill or product…" /></div>
        </div>
      </Card>

      {tab !== "customers" ? (
        filteredAccounts.length === 0 ? (
          <div className="mt-4"><Empty title={tab === "settled" ? "No settled accounts yet" : "No active credit accounts"} text="When a customer takes udhaar or an installment plan through New Sale, the account appears here." action={<Button size="sm" onClick={() => navigate("/sale")}>Open New Sale</Button>} /></div>
        ) : (
          <div className="mt-4 grid gap-3 lg:grid-cols-2">
            {filteredAccounts.map((a) => {
              const overdue = num(a.overdue_count);
              return (
                <Card key={a.id} className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <button type="button" className="min-w-0 text-left" onClick={() => navigate(`/customers/${a.customer_id}?account=${a.id}`)}>
                      <p className="font-bold text-white">{a.customer_name}</p>
                      <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500"><Phone size={12} /> {a.customer_phone}</p>
                      <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-slate-400">{a.product_summary || "Credit sale"} · Bill #{a.bill_no}</p>
                    </button>
                    <Badge tone={a.status === "settled" ? "green" : overdue > 0 ? "red" : a.account_type === "installment" ? "amber" : "blue"}>
                      {a.status === "settled" ? "Fully settled" : overdue > 0 ? `${overdue} overdue` : a.account_type === "installment" ? "Installment" : "Udhaar"}
                    </Badge>
                  </div>
                  <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl bg-ink/45 p-3 text-center">
                    <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Sale total</p><p className="mt-0.5 text-sm font-bold text-white">{money(a.sale_total)}</p></div>
                    <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Paid</p><p className="mt-0.5 text-sm font-bold text-mint">{money(num(a.advance) + num(a.paid_since))}</p></div>
                    <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Outstanding</p><p className="mt-0.5 text-sm font-bold text-amber">{money(a.balance)}</p></div>
                  </div>
                  {a.account_type === "installment" && (
                    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                      <span className="flex items-center gap-1.5"><CalendarClock size={13} /> {num(a.installments_paid)}/{num(a.installments_total)} installments paid</span>
                      {a.next_due_date && <span>Next due {dateShort(a.next_due_date)}</span>}
                    </div>
                  )}
                  <div className="mt-3 flex gap-2">
                    <Button size="sm" variant="secondary" className="flex-1" onClick={() => navigate(`/customers/${a.customer_id}?account=${a.id}`)}>View account</Button>
                    {canCollect && a.status !== "settled" && (
                      <Button size="sm" className="flex-1" icon={<WalletCards size={15} />} onClick={() => setCollect({ id: a.id, customer_name: a.customer_name || "", customer_phone: a.customer_phone, balance: num(a.balance), account_type: a.account_type })}>Collect</Button>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        )
      ) : filteredCustomers.length === 0 ? (
        <div className="mt-4"><Empty title="No customers found" text="Add a customer to keep their purchases and payments together." action={<Button size="sm" icon={<UserPlus size={16} />} onClick={() => setAddOpen(true)}>Add customer</Button>} /></div>
      ) : (
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {filteredCustomers.map((c) => (
            <button key={c.id} type="button" onClick={() => navigate(`/customers/${c.id}`)} className="card p-4 text-left transition hover:border-mint/40">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0"><p className="truncate font-bold text-white">{c.full_name}</p><p className="mt-0.5 flex items-center gap-1.5 text-sm text-slate-400"><Phone size={13} /> {c.phone}</p></div>
                <Badge tone={num(c.balance) > 0 ? "amber" : "green"}>{num(c.balance) > 0 ? money(c.balance) : "Clear"}</Badge>
              </div>
              <p className="mt-2.5 flex items-center gap-1.5 text-xs text-slate-500"><Clock3 size={13} /> {num(c.active_credit_accounts)} active account{num(c.active_credit_accounts) === 1 ? "" : "s"}</p>
              {c.address && <p className="mt-1 line-clamp-1 text-xs text-slate-600">{c.address}</p>}
            </button>
          ))}
        </div>
      )}

      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Add customer" footer={
        <>
          <Button variant="ghost" onClick={() => setAddOpen(false)}>Cancel</Button>
          <Button type="submit" form="customer-add-form" loading={saving} icon={<UserPlus size={17} />}>Save customer</Button>
        </>
      }>
        <form id="customer-add-form" onSubmit={addCustomer} className="space-y-3.5">
          {formError && <ErrorBanner message={formError} />}
          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field label="Full name"><Input value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} autoFocus required /></Field>
            <Field label="Phone number"><Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} inputMode="tel" required /></Field>
            <Field label="Alternate phone (optional)"><Input value={form.phone2} onChange={(e) => setForm({ ...form, phone2: e.target.value })} inputMode="tel" /></Field>
            <Field label="CNIC (optional)" hint="Owner-only field. Only collect when genuinely required."><Input value={form.cnic} onChange={(e) => setForm({ ...form, cnic: e.target.value })} inputMode="numeric" /></Field>
            <Field label="Address (optional)" className="sm:col-span-2"><Textarea value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="min-h-[72px]" /></Field>
            <Field label="Notes (optional)" className="sm:col-span-2"><Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="min-h-[70px]" /></Field>
          </div>
        </form>
      </Modal>

      <CollectPaymentModal open={!!collect} target={collect} onClose={() => setCollect(null)} onPaid={() => setReload((n) => n + 1)} />
    </div>
  );
}
