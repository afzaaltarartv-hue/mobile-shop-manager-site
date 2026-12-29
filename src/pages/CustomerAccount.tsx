import { useEffect, useMemo, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  Clock3,
  FileText,
  MessageCircle,
  Phone,
  Printer,
  ReceiptText,
  SlidersHorizontal,
  UserRound,
  WalletCards,
} from "lucide-react";
import { supabase } from "../lib/supabase";
import { useStaff } from "../lib/auth";
import { useRefreshTick } from "../lib/hooks";
import { dateShort, dateTime, errorMessage, karachiToday, money, num } from "../lib/format";
import type { Customer, CustomerAccount, Installment } from "../types";
import { Badge, Button, Card, Empty, ErrorBanner, Field, Input, Loading, Modal, PageHeader, Textarea } from "../components/ui";
import { CollectPaymentModal, type CollectTarget } from "../components/Payments";

interface PaymentRow {
  id: string;
  account_id: string;
  amount: number;
  method: string;
  reference: string | null;
  paid_at: string;
  received_by_name?: string | null;
}

interface LedgerRow {
  id: string;
  entry_type: string;
  debit: number;
  credit: number;
  balance_after: number;
  notes: string | null;
  created_at: string;
}

interface PrivateInfo {
  cnic: string | null;
}

function installmentTone(status: string): "green" | "amber" | "red" | "slate" {
  if (status === "paid") return "green";
  if (status === "overdue") return "red";
  if (status === "partial" || status === "due_today") return "amber";
  return "slate";
}

function installmentLabel(status: string): string {
  return { paid: "Paid", partial: "Partially paid", upcoming: "Upcoming", due_today: "Due today", overdue: "Overdue" }[status] || status;
}

function methodLabel(m: string): string {
  return { cash: "Cash", easypaisa: "Easypaisa", jazzcash: "JazzCash", bank_transfer: "Bank transfer", adjustment: "Adjustment" }[m] || m;
}

export default function CustomerAccountPage() {
  const { customerId } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const staff = useStaff();
  const tick = useRefreshTick(["customers", "customer_accounts", "installments", "payments"]);
  const [reload, setReload] = useState(0);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [privateInfo, setPrivateInfo] = useState<PrivateInfo | null>(null);
  const [accounts, setAccounts] = useState<CustomerAccount[]>([]);
  const [selectedId, setSelectedId] = useState<string>(params.get("account") || "");
  const [installments, setInstallments] = useState<Installment[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [shop, setShop] = useState<{ shop_name: string; address: string | null; phone: string | null; receipt_footer: string | null } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [collectAll, setCollectAll] = useState(false);
  const [collectInst, setCollectInst] = useState<Installment | null>(null);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [adjustDelta, setAdjustDelta] = useState("");
  const [adjustReason, setAdjustReason] = useState("");
  const [adjustError, setAdjustError] = useState("");
  const [adjustSaving, setAdjustSaving] = useState(false);
  const isAdmin = staff?.role === "admin";
  const canCollect = isAdmin || !!staff?.employee.can_collect_payments;

  const selected = useMemo(() => accounts.find((a) => a.id === selectedId) || accounts[0] || null, [accounts, selectedId]);

  useEffect(() => {
    if (selected && selected.id !== selectedId) setSelectedId(selected.id);
  }, [selected, selectedId]);

  useEffect(() => {
    if (!customerId) return;
    let active = true;
    setLoading(true);
    setError("");
    (async () => {
      try {
        const sb = supabase();
        const [cust, accs, settings] = await Promise.all([
          sb.from("customers").select("*").eq("id", customerId).single(),
          sb.from("customer_accounts_view").select("*").eq("customer_id", customerId).order("opened_at", { ascending: false }),
          sb.from("shop_settings").select("shop_name,address,phone,receipt_footer").eq("id", 1).maybeSingle(),
        ]);
        if (cust.error) throw cust.error;
        if (accs.error) throw accs.error;
        if (!active) return;
        setCustomer(cust.data as Customer);
        setAccounts((accs.data as CustomerAccount[]) || []);
        setShop(settings.data as typeof shop);
        if (isAdmin) {
          const priv = await sb.from("customer_private").select("cnic").eq("customer_id", customerId).maybeSingle();
          if (active) setPrivateInfo((priv.data as PrivateInfo) || null);
        } else if (active) setPrivateInfo(null);
      } catch (err) {
        if (active) setError(errorMessage(err));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [customerId, isAdmin, tick, reload]);

  useEffect(() => {
    if (!selected) {
      setInstallments([]);
      setPayments([]);
      setLedger([]);
      return;
    }
    let active = true;
    (async () => {
      const sb = supabase();
      const [inst, pays, led] = await Promise.all([
        sb.from("installments_view").select("*").eq("account_id", selected.id).order("seq"),
        sb.from("customer_payment_history").select("*").eq("account_id", selected.id).order("paid_at", { ascending: false }),
        isAdmin ? sb.from("customer_ledger").select("id,entry_type,debit,credit,balance_after,notes,created_at").eq("account_id", selected.id).order("created_at") : Promise.resolve({ data: [], error: null }),
      ]);
      if (!active) return;
      if (inst.error) setError(errorMessage(inst.error));
      if (pays.error) setError(errorMessage(pays.error));
      setInstallments((inst.data as Installment[]) || []);
      setPayments((pays.data as PaymentRow[]) || []);
      setLedger((led.data as LedgerRow[]) || []);
    })();
    return () => {
      active = false;
    };
  }, [selected?.id, isAdmin, tick, reload]);

  const totalPaid = selected ? num(selected.advance) + num(selected.paid_since) : 0;

  function statementText(): string {
    if (!customer || !selected) return "";
    const lines = [
      `*${shop?.shop_name || "Shop"}* — Customer statement`,
      `Customer: ${customer.full_name}`,
      `Phone: ${customer.phone}`,
      `Date: ${karachiToday()}`,
      "",
      `Account: ${selected.account_type === "installment" ? "Installment sale" : "Udhaar"}`,
      `Bill: #${selected.bill_no}`,
      `Products: ${selected.product_summary || "—"}`,
      `Sale total: ${money(selected.sale_total)}`,
      `Advance paid: ${money(selected.advance)}`,
      `Payments after sale: ${money(selected.paid_since)}`,
      `Total paid: ${money(totalPaid)}`,
      `Outstanding balance: ${money(selected.balance)}`,
      selected.next_due_date ? `Next due date: ${selected.next_due_date}` : "",
      "",
      installments.length ? "Installments:" : "",
      ...installments.map((i) => `#${i.seq} due ${i.due_date}: ${money(i.amount_due)} | paid ${money(i.amount_paid)} | ${installmentLabel(i.status)}`),
      "",
      shop?.receipt_footer || "Thank you.",
    ];
    return lines.filter(Boolean).join("\n");
  }

  function shareStatement() {
    window.open(`https://wa.me/${(customer?.phone || "").replace(/\D/g, "")}?text=${encodeURIComponent(statementText())}`, "_blank", "noopener,noreferrer");
  }

  async function saveAdjustment(e: FormEvent) {
    e.preventDefault();
    if (!selected) return;
    const delta = num(adjustDelta);
    if (!delta) return setAdjustError("Enter a non-zero adjustment. Positive increases the balance; negative reduces it.");
    if (!adjustReason.trim()) return setAdjustError("A reason is required for every account adjustment.");
    setAdjustSaving(true);
    setAdjustError("");
    try {
      const { error: err } = await supabase().rpc("adjust_customer_balance", {
        p_account_id: selected.id,
        p_amount_delta: delta,
        p_reason: adjustReason.trim(),
      });
      if (err) throw err;
      setAdjustOpen(false);
      setAdjustDelta("");
      setAdjustReason("");
      setReload((n) => n + 1);
    } catch (err) {
      setAdjustError(errorMessage(err));
    } finally {
      setAdjustSaving(false);
    }
  }

  if (loading && !customer) return <Loading label="Loading customer account…" />;
  if (error && !customer) return <div><ErrorBanner message={error} /><div className="mt-4"><Button variant="secondary" onClick={() => navigate("/customers")}>Back to Customer Khata</Button></div></div>;
  if (!customer) return <Empty title="Customer not found" action={<Button onClick={() => navigate("/customers")}>Back</Button>} />;

  const collectTarget: CollectTarget | null = selected
    ? { id: selected.id, customer_name: customer.full_name, customer_phone: customer.phone, balance: num(selected.balance), account_type: selected.account_type }
    : null;

  return (
    <div>
      <PageHeader
        title={customer.full_name}
        subtitle={`Customer since ${dateShort(customer.created_at)} · ${accounts.length} credit account${accounts.length === 1 ? "" : "s"}`}
        actions={
          <>
            <Button variant="secondary" icon={<ArrowLeft size={17} />} onClick={() => navigate("/customers")}>Khata</Button>
            <Button variant="secondary" icon={<ReceiptText size={17} />} onClick={() => navigate("/sale")}>New sale</Button>
          </>
        }
      />
      {error && <div className="mb-4"><ErrorBanner message={error} /></div>}

      <div className="grid gap-4 xl:grid-cols-[1fr_1.4fr]">
        <Card className="p-4 sm:p-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-400"><UserRound size={17} /> Customer details</div>
          <div className="mt-3 space-y-2.5 text-sm">
            <p className="flex items-center gap-2 text-slate-200"><Phone size={15} className="text-mint" /> {customer.phone}</p>
            {customer.phone2 && <p className="flex items-center gap-2 text-slate-400"><Phone size={15} /> {customer.phone2}</p>}
            {customer.address && <p className="leading-relaxed text-slate-400">{customer.address}</p>}
            {isAdmin && privateInfo?.cnic && <p className="text-slate-400"><span className="text-slate-500">CNIC:</span> {privateInfo.cnic}</p>}
            {customer.notes && <p className="rounded-lg bg-ink/45 p-2.5 text-xs leading-relaxed text-slate-500">{customer.notes}</p>}
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <Button variant="secondary" icon={<Printer size={16} />} onClick={() => window.print()} disabled={!selected}>Print statement</Button>
            <Button variant="secondary" icon={<MessageCircle size={16} />} onClick={shareStatement} disabled={!selected}>WhatsApp</Button>
          </div>
        </Card>

        <div className="space-y-4">
          {accounts.length === 0 ? (
            <Card><Empty title="No credit accounts for this customer" text="Cash sales do not create a khata. Use New Sale and leave an unpaid balance to open udhaar or installments." action={<Button onClick={() => navigate("/sale")}>New credit sale</Button>} /></Card>
          ) : (
            <>
              {accounts.length > 1 && (
                <div className="flex flex-wrap gap-2">
                  {accounts.map((a) => (
                    <button key={a.id} type="button" onClick={() => setSelectedId(a.id)} className={`rounded-xl border px-3.5 py-2 text-sm font-semibold ${selected?.id === a.id ? "border-mint bg-mint/10 text-mint" : "border-line text-slate-400"}`}>
                      Bill #{a.bill_no} · {money(a.balance)} {a.status === "settled" ? "· settled" : ""}
                    </button>
                  ))}
                </div>
              )}
              {selected && (
                <>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <Card className="p-3.5"><p className="text-[11px] text-slate-500">Sale total</p><p className="mt-1 text-lg font-bold text-white">{money(selected.sale_total)}</p></Card>
                    <Card className="p-3.5"><p className="text-[11px] text-slate-500">Advance</p><p className="mt-1 text-lg font-bold text-white">{money(selected.advance)}</p></Card>
                    <Card className="p-3.5"><p className="text-[11px] text-slate-500">Total paid</p><p className="mt-1 text-lg font-bold text-mint">{money(totalPaid)}</p></Card>
                    <Card className="p-3.5"><p className="text-[11px] text-slate-500">Outstanding</p><p className="mt-1 text-lg font-bold text-amber">{money(selected.balance)}</p></Card>
                  </div>

                  <Card className="p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-xs text-slate-500">Bill #{selected.bill_no} · {selected.account_type === "installment" ? "Installment account" : "Simple udhaar"}</p>
                        <p className="mt-1 font-semibold text-white">{selected.product_summary || "Credit sale"}</p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          <Badge tone={selected.status === "settled" ? "green" : num(selected.overdue_count) > 0 ? "red" : "amber"}>
                            {selected.status === "settled" ? "Fully settled" : num(selected.overdue_count) > 0 ? `${selected.overdue_count} overdue` : "Active"}
                          </Badge>
                          {selected.next_due_date && selected.status !== "settled" && <Badge tone="slate"><CalendarClock size={12} /> Next due {dateShort(selected.next_due_date)}</Badge>}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {canCollect && selected.status !== "settled" && collectTarget && (
                          <Button icon={<WalletCards size={17} />} onClick={() => setCollectAll(true)}>Collect payment</Button>
                        )}
                        {isAdmin && <Button variant="secondary" icon={<SlidersHorizontal size={16} />} onClick={() => { setAdjustDelta(""); setAdjustReason(""); setAdjustError(""); setAdjustOpen(true); }}>Adjust</Button>}
                      </div>
                    </div>
                  </Card>

                  {installments.length > 0 && (
                    <Card className="p-4">
                      <h2 className="flex items-center gap-2 font-bold text-white"><Clock3 size={17} className="text-mint" /> Installment schedule</h2>
                      <div className="table-wrap mt-3">
                        <table className="data-table min-w-[620px]">
                          <thead><tr><th>#</th><th>Due date</th><th className="text-right">Installment</th><th className="text-right">Paid</th><th className="text-right">Remaining</th><th>Status</th><th></th></tr></thead>
                          <tbody>
                            {installments.map((i) => {
                              const rem = Math.max(0, num(i.amount_due) - num(i.amount_paid));
                              return (
                                <tr key={i.id}>
                                  <td className="font-semibold text-white">{i.seq}</td>
                                  <td>{dateShort(i.due_date)}</td>
                                  <td className="text-right">{money(i.amount_due)}</td>
                                  <td className="text-right text-mint">{money(i.amount_paid)}</td>
                                  <td className="text-right font-semibold text-amber">{money(rem)}</td>
                                  <td><Badge tone={installmentTone(i.status)}>{installmentLabel(i.status)}</Badge></td>
                                  <td className="text-right">
                                    {canCollect && rem > 0.009 && (
                                      <Button size="sm" variant="secondary" onClick={() => setCollectInst(i)}>Collect</Button>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </Card>
                  )}

                  <Card className="p-4">
                    <h2 className="flex items-center gap-2 font-bold text-white"><ReceiptText size={17} className="text-mint" /> Payment history</h2>
                    {payments.length === 0 ? (
                      <p className="mt-3 rounded-xl border border-dashed border-line px-4 py-5 text-center text-sm text-slate-500">No payments recorded after the sale yet.</p>
                    ) : (
                      <div className="mt-3 divide-y divide-line/60">
                        {payments.map((p) => (
                          <div key={p.id} className="flex items-start justify-between gap-3 py-3">
                            <div>
                              <p className="text-sm font-semibold text-white">{money(p.amount)} · {methodLabel(p.method)}</p>
                              <p className="mt-0.5 text-xs text-slate-500">{dateTime(p.paid_at)}{p.received_by_name ? ` · received by ${p.received_by_name}` : ""}</p>
                              {p.reference && <p className="mt-0.5 text-xs text-slate-600">Ref: {p.reference}</p>}
                            </div>
                            <CheckCircle2 size={17} className="mt-0.5 shrink-0 text-mint" />
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>

                  {isAdmin && (
                    <Card className="p-4">
                      <h2 className="flex items-center gap-2 font-bold text-white"><FileText size={17} className="text-mint" /> Account ledger</h2>
                      {ledger.length === 0 ? (
                        <p className="mt-3 text-sm text-slate-500">No ledger entries.</p>
                      ) : (
                        <div className="table-wrap mt-3">
                          <table className="data-table min-w-[560px]">
                            <thead><tr><th>Date</th><th>Entry</th><th className="text-right">Debit</th><th className="text-right">Credit</th><th className="text-right">Balance</th></tr></thead>
                            <tbody>
                              {ledger.map((l) => (
                                <tr key={l.id}>
                                  <td className="text-xs text-slate-400">{dateTime(l.created_at)}</td>
                                  <td><span className="capitalize text-slate-200">{l.entry_type.replace("_", " ")}</span>{l.notes && <span className="block text-xs text-slate-600">{l.notes}</span>}</td>
                                  <td className="text-right">{num(l.debit) > 0 ? money(l.debit) : "—"}</td>
                                  <td className="text-right text-mint">{num(l.credit) > 0 ? money(l.credit) : "—"}</td>
                                  <td className="text-right font-semibold text-white">{money(l.balance_after)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </Card>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </div>

      <CollectPaymentModal open={collectAll} target={collectTarget} onClose={() => setCollectAll(false)} onPaid={() => setReload((n) => n + 1)} />
      <CollectPaymentModal open={!!collectInst} target={collectTarget} installment={collectInst ? { id: collectInst.id, seq: collectInst.seq, remaining: Math.max(0, num(collectInst.amount_due) - num(collectInst.amount_paid)) } : null} onClose={() => setCollectInst(null)} onPaid={() => setReload((n) => n + 1)} />

      <Modal open={adjustOpen} onClose={() => setAdjustOpen(false)} title="Adjust customer balance" footer={
        <>
          <Button variant="ghost" onClick={() => setAdjustOpen(false)}>Cancel</Button>
          <Button type="submit" form="adjust-form" loading={adjustSaving}>Save adjustment</Button>
        </>
      }>
        <form id="adjust-form" onSubmit={saveAdjustment} className="space-y-4">
          {adjustError && <ErrorBanner message={adjustError} />}
          <div className="rounded-xl bg-ink/45 p-3 text-sm"><span className="text-slate-400">Current outstanding:</span> <b className="text-white">{money(selected?.balance)}</b></div>
          <Field label="Balance adjustment (PKR)" hint="Positive number increases what the customer owes. Negative number reduces the balance (for example, an approved discount).">
            <Input type="number" step="0.01" value={adjustDelta} onChange={(e) => setAdjustDelta(e.target.value)} placeholder="e.g. -500 or 500" required />
          </Field>
          <Field label="Reason (saved in audit log)">
            <Textarea value={adjustReason} onChange={(e) => setAdjustReason(e.target.value)} required placeholder="Explain the adjustment and who approved it." />
          </Field>
          <p className="text-xs leading-relaxed text-slate-500">Adjustments are posted to the customer ledger with your identity and timestamp. They never delete the original sale or payments.</p>
        </form>
      </Modal>

      {selected && createPortal(
        <div className="print-area" aria-hidden="true">
          <div style={{ textAlign: "center", marginBottom: 8 }}>
            <div style={{ fontSize: 17, fontWeight: 800 }}>{shop?.shop_name || "Shop"}</div>
            {shop?.address && <div>{shop.address}</div>}
            {shop?.phone && <div>Tel: {shop.phone}</div>}
            <div style={{ marginTop: 4, fontWeight: 700 }}>CUSTOMER ACCOUNT STATEMENT</div>
            <div>Printed {karachiToday()}</div>
          </div>
          <div style={{ borderTop: "1px dashed #999", borderBottom: "1px dashed #999", padding: "5px 0", margin: "6px 0" }}>
            <div><b>{customer.full_name}</b></div>
            <div>Phone: {customer.phone}</div>
            {customer.address && <div>{customer.address}</div>}
          </div>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <tbody>
              <tr><td>Bill</td><td style={{ textAlign: "right" }}>#{selected.bill_no}</td></tr>
              <tr><td>Account type</td><td style={{ textAlign: "right" }}>{selected.account_type === "installment" ? "Installment sale" : "Simple udhaar"}</td></tr>
              <tr><td>Products</td><td style={{ textAlign: "right" }}>{selected.product_summary || "—"}</td></tr>
              <tr><td>Sale total</td><td style={{ textAlign: "right" }}>{money(selected.sale_total)}</td></tr>
              <tr><td>Advance paid</td><td style={{ textAlign: "right" }}>{money(selected.advance)}</td></tr>
              <tr><td>Payments after sale</td><td style={{ textAlign: "right" }}>{money(selected.paid_since)}</td></tr>
              <tr><td>Total paid</td><td style={{ textAlign: "right" }}>{money(totalPaid)}</td></tr>
              <tr style={{ fontWeight: 800 }}><td>OUTSTANDING BALANCE</td><td style={{ textAlign: "right" }}>{money(selected.balance)}</td></tr>
              {selected.next_due_date && <tr><td>Next payment due</td><td style={{ textAlign: "right" }}>{selected.next_due_date}</td></tr>}
            </tbody>
          </table>
          {installments.length > 0 && (
            <>
              <div style={{ marginTop: 8, fontWeight: 700 }}>Installment schedule</div>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 10 }}>
                <thead><tr><th style={{ textAlign: "left" }}>#</th><th style={{ textAlign: "left" }}>Due</th><th style={{ textAlign: "right" }}>Amount</th><th style={{ textAlign: "right" }}>Paid</th><th style={{ textAlign: "right" }}>Status</th></tr></thead>
                <tbody>
                  {installments.map((i) => (
                    <tr key={i.id}><td>{i.seq}</td><td>{i.due_date}</td><td style={{ textAlign: "right" }}>{Number(i.amount_due).toLocaleString()}</td><td style={{ textAlign: "right" }}>{Number(i.amount_paid).toLocaleString()}</td><td style={{ textAlign: "right" }}>{installmentLabel(i.status)}</td></tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {payments.length > 0 && (
            <>
              <div style={{ marginTop: 8, fontWeight: 700 }}>Payments received</div>
              {payments.map((p) => <div key={p.id} style={{ display: "flex", justifyContent: "space-between", fontSize: 10 }}><span>{dateTime(p.paid_at)} · {methodLabel(p.method)}</span><span>{money(p.amount)}</span></div>)}
            </>
          )}
          <div style={{ textAlign: "center", marginTop: 10, borderTop: "1px dashed #999", paddingTop: 6 }}>{shop?.receipt_footer || "Thank you."}</div>
        </div>,
        document.body
      )}
    </div>
  );
}
