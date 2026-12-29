import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import {
  Banknote,
  Check,
  ChevronRight,
  CreditCard,
  Minus,
  Plus,
  Search,
  ShoppingBag,
  Smartphone,
  Split,
  Trash2,
  UserPlus,
  Users,
  WalletCards,
  X,
} from "lucide-react";
import { supabase } from "../lib/supabase";
import { useStaff } from "../lib/auth";
import { useDebounced, useRefreshTick } from "../lib/hooks";
import { addDays, addMonths, errorMessage, karachiToday, money, num, uid } from "../lib/format";
import type { CartLine, Customer, Product } from "../types";
import { Badge, Button, Card, Empty, ErrorBanner, Field, Input, Loading, Modal, PageHeader, SearchBox, Select, Textarea } from "../components/ui";
import { ReceiptModal, type ReceiptData } from "../components/Receipt";

const METHODS = [
  { value: "cash", label: "Cash", icon: Banknote },
  { value: "easypaisa", label: "Easypaisa", icon: Smartphone },
  { value: "jazzcash", label: "JazzCash", icon: Smartphone },
  { value: "bank_transfer", label: "Bank transfer", icon: CreditCard },
] as const;

interface PaymentLine {
  method: string;
  amount: string;
  reference: string;
}

function cleanSearch(value: string): string {
  return value.replace(/[,%()*]/g, " ").replace(/\s+/g, " ").trim();
}

export default function POS() {
  const staff = useStaff();
  const navigate = useNavigate();
  const online = typeof navigator === "undefined" ? true : navigator.onLine;
  const [search, setSearch] = useState("");
  const debounced = useDebounced(search, 220);
  const [results, setResults] = useState<Product[]>([]);
  const [searching, setSearching] = useState(false);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [discount, setDiscount] = useState("0");
  const [payments, setPayments] = useState<PaymentLine[]>([{ method: "cash", amount: "0", reference: "" }]);
  const [autoPay, setAutoPay] = useState(true);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [customerSearch, setCustomerSearch] = useState("");
  const customerDebounced = useDebounced(customerSearch, 250);
  const [customerResults, setCustomerResults] = useState<Customer[]>([]);
  const [customerModal, setCustomerModal] = useState(false);
  const [newCustomer, setNewCustomer] = useState({ full_name: "", phone: "", address: "", cnic: "" });
  const [creditType, setCreditType] = useState<"udhaar" | "installment">("udhaar");
  const [installmentCount, setInstallmentCount] = useState("3");
  const [intervalUnit, setIntervalUnit] = useState<"month" | "week" | "day">("month");
  const [intervalCount, setIntervalCount] = useState("1");
  const [firstDue, setFirstDue] = useState(addMonths(karachiToday(), 1));
  const [txnId, setTxnId] = useState(() => uid());
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  const [customerBusy, setCustomerBusy] = useState(false);
  const tick = useRefreshTick(["products", "product_stock", "customers", "customer_accounts"]);
  const searchRef = useRef<HTMLInputElement>(null);

  const canDiscount = staff?.role === "admin" || !!staff?.employee.can_discount;
  const maxDiscountPct = staff?.role === "admin" ? 100 : Number(staff?.employee.max_discount_pct || 0);

  const subtotal = useMemo(() => cart.reduce((sum, l) => sum + l.unit_price * l.quantity, 0), [cart]);
  const discountNum = Math.max(0, Math.min(num(discount), subtotal));
  const total = Math.max(0, subtotal - discountNum);
  const paid = useMemo(() => payments.reduce((sum, p) => sum + num(p.amount), 0), [payments]);
  const remaining = Math.max(0, total - paid);
  const needsCredit = remaining > 0.009 && total > 0;
  const overPaid = paid - total > 0.009;

  useEffect(() => {
    let active = true;
    setSearching(true);
    const sb = supabase();
    let q = sb
      .from("product_catalog")
      .select("id,sku,name,brand_name,category_name,model,selling_price,quantity,low_stock_threshold")
      .eq("active", true)
      .order("name")
      .limit(30);
    const term = cleanSearch(debounced);
    if (term) {
      q = q.or(`name.ilike.%${term}%,sku.ilike.%${term}%,model.ilike.%${term}%,brand_name.ilike.%${term}%,category_name.ilike.%${term}%`);
    }
    q.then(({ data, error: err }) => {
      if (!active) return;
      if (err) setError(errorMessage(err));
      setResults((data as Product[]) || []);
      setSearching(false);
    });
    return () => {
      active = false;
    };
  }, [debounced, tick]);

  useEffect(() => {
    if (!needsCredit || !customerDebounced.trim()) {
      setCustomerResults([]);
      return;
    }
    let active = true;
    const term = cleanSearch(customerDebounced);
    supabase()
      .from("customer_balances")
      .select("id,full_name,phone,address,balance")
      .or(`full_name.ilike.%${term}%,phone.ilike.%${term}%`)
      .order("full_name")
      .limit(12)
      .then(({ data }) => {
        if (active) setCustomerResults((data as Customer[]) || []);
      });
    return () => {
      active = false;
    };
  }, [customerDebounced, needsCredit]);

  useEffect(() => {
    if (autoPay && payments.length === 1) {
      setPayments((prev) => [{ ...prev[0], amount: total > 0 ? String(total) : "0" }]);
    }
  }, [total, autoPay, payments.length]);

  function newTransaction() {
    setTxnId(uid());
  }

  function addProduct(p: Product) {
    setError("");
    const stock = num(p.quantity);
    if (stock <= 0) {
      setError(`${p.name} is out of stock.`);
      return;
    }
    newTransaction();
    setCart((prev) => {
      const found = prev.find((l) => l.product_id === p.id);
      if (found) {
        if (found.quantity + 1 > stock) {
          setError(`Only ${stock} units of ${p.name} are available.`);
          return prev;
        }
        return prev.map((l) => (l.product_id === p.id ? { ...l, quantity: l.quantity + 1, quantity_available: stock } : l));
      }
      return [...prev, { product_id: p.id, name: p.name, sku: p.sku, quantity: 1, unit_price: num(p.selling_price), quantity_available: stock }];
    });
  }

  function setQty(id: string, next: number) {
    setError("");
    newTransaction();
    setCart((prev) =>
      prev.map((l) => {
        if (l.product_id !== id) return l;
        const clamped = Math.max(1, Math.min(next, l.quantity_available));
        if (next > l.quantity_available) setError(`Only ${l.quantity_available} units of ${l.name} are available.`);
        return { ...l, quantity: clamped };
      })
    );
  }

  function removeLine(id: string) {
    newTransaction();
    setCart((prev) => prev.filter((l) => l.product_id !== id));
  }

  function setPayment(index: number, patch: Partial<PaymentLine>) {
    setAutoPay(false);
    setPayments((prev) => prev.map((p, i) => (i === index ? { ...p, ...patch } : p)));
  }

  function addSplit() {
    if (payments.length >= 4) return;
    setAutoPay(false);
    const first = payments[0];
    setPayments((prev) => [
      ...prev.map((p, i) => (i === 0 && num(p.amount) === total ? { ...p, amount: "0" } : p)),
      { method: first.method === "cash" ? "easypaisa" : "cash", amount: "0", reference: "" },
    ]);
  }

  function removePayment(index: number) {
    setPayments((prev) => prev.filter((_, i) => i !== index));
  }

  async function saveNewCustomer(e: FormEvent) {
    e.preventDefault();
    setCustomerBusy(true);
    setError("");
    try {
      if (!newCustomer.full_name.trim() || !newCustomer.phone.trim()) throw new Error("Name and phone number are required.");
      const { data, error: err } = await supabase().rpc("create_customer", {
        p_full_name: newCustomer.full_name.trim(),
        p_phone: newCustomer.phone.trim(),
        p_address: newCustomer.address.trim() || null,
        p_cnic: newCustomer.cnic.trim() || null,
        p_notes: null,
      });
      if (err) throw err;
      const row = Array.isArray(data) ? data[0] : data;
      setCustomer({ id: row.id, full_name: row.full_name, phone: row.phone, address: row.address || "", phone2: null, notes: null });
      setCustomerModal(false);
      setNewCustomer({ full_name: "", phone: "", address: "", cnic: "" });
      setCustomerSearch("");
    } catch (err) {
      setError(errorMessage(err));
      setCustomerModal(false);
    } finally {
      setCustomerBusy(false);
    }
  }

  function validate(): string | null {
    if (!cart.length) return "Add at least one product to the bill.";
    if (!online) return "You are offline. Reconnect before finalizing this sale.";
    if (discountNum > subtotal) return "Discount cannot exceed the bill subtotal.";
    if (canDiscount) {
      const pct = subtotal > 0 ? (discountNum / subtotal) * 100 : 0;
      if (pct > maxDiscountPct + 0.001) return `Your discount limit is ${maxDiscountPct}%. Ask the owner for approval.`;
    }
    if (overPaid) return "Payment total is greater than the bill total.";
    if (needsCredit) {
      if (!customer) return "Select or add a customer for the unpaid/credit amount.";
      const methodOk = payments.every((p) => METHODS.some((m) => m.value === p.method));
      if (!methodOk) return "Choose an authorized payment method.";
      if (creditType === "installment") {
        const count = Number(installmentCount);
        if (!Number.isInteger(count) || count < 2) return "Installment count must be a whole number of 2 or more.";
        if (!firstDue) return "Choose the first installment due date.";
        if (Number(intervalCount) < 1) return "Interval must be at least 1.";
      }
    }
    return null;
  }

  async function completeSale() {
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }
    setError("");
    setSubmitting(true);
    try {
      const usedPayments = payments.filter((p) => num(p.amount) > 0);
      const { data, error: err } = await supabase().rpc("create_sale", {
        p_client_transaction_id: txnId,
        p_items: cart.map((l) => ({ product_id: l.product_id, quantity: l.quantity })),
        p_discount: discountNum,
        p_payments: usedPayments.map((p) => ({ method: p.method, amount: num(p.amount), reference: p.reference.trim() || null })),
        p_customer_id: needsCredit ? customer?.id : null,
        p_credit_type: needsCredit ? creditType : null,
        p_installment_count: needsCredit && creditType === "installment" ? Number(installmentCount) : null,
        p_interval_unit: needsCredit && creditType === "installment" ? intervalUnit : null,
        p_interval_count: needsCredit && creditType === "installment" ? Number(intervalCount) : null,
        p_first_due_date: needsCredit && creditType === "installment" ? firstDue : null,
        p_notes: null,
      });
      if (err) throw err;
      const receiptData = data as ReceiptData;
      if (!receiptData || !receiptData.sale_id) throw new Error("The server did not return a completed bill.");
      setReceipt(receiptData);
      setCart([]);
      setDiscount("0");
      setCustomer(null);
      setCustomerSearch("");
      setPayments([{ method: "cash", amount: "0", reference: "" }]);
      setAutoPay(true);
      setCreditType("udhaar");
      setInstallmentCount("3");
      setFirstDue(addMonths(karachiToday(), 1));
      setTxnId(uid());
      setSearch("");
      void notifyRefresh();
      setTimeout(() => searchRef.current?.focus(), 100);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  function notifyRefresh() {
    window.dispatchEvent(new CustomEvent("msm:refresh"));
  }

  const financed = remaining;
  const installmentNumber = Math.max(1, Number(installmentCount) || 1);
  const approxInstallment = financed / installmentNumber;

  return (
    <div>
      <PageHeader
        title="New Sale"
        subtitle="Search, add to bill, take payment and print the receipt."
        actions={
          <Button variant="secondary" icon={<Search size={17} />} onClick={() => navigate("/price")}>Check Price</Button>
        }
      />
      {error && <div className="mb-4"><ErrorBanner message={error} /></div>}

      <div className="grid gap-5 xl:grid-cols-[1.15fr_.85fr]">
        <section>
          <Card className="p-4">
            <div className="relative">
              <Search size={20} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-mint" />
              <input
                ref={searchRef}
                className="field min-h-[56px] pl-12 pr-11 text-lg"
                placeholder="Search product, brand, model or SKU…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && results.length === 1) {
                    e.preventDefault();
                    addProduct(results[0]);
                  }
                }}
                autoFocus
                autoComplete="off"
                inputMode="search"
              />
              {search && (
                <button type="button" onClick={() => setSearch("")} className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-2 text-slate-500 hover:text-white" aria-label="Clear search">
                  <X size={18} />
                </button>
              )}
            </div>
            <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
              <span>{searching ? "Searching…" : `${results.length} product${results.length === 1 ? "" : "s"} available`}</span>
              <span>Tap a product to add it</span>
            </div>
          </Card>

          <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
            {results.map((p) => {
              const inCart = cart.find((l) => l.product_id === p.id);
              const stock = num(p.quantity);
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => addProduct(p)}
                  disabled={stock <= 0}
                  className="group flex items-start justify-between gap-3 rounded-2xl border border-line/80 bg-panel/70 p-4 text-left transition hover:border-mint/50 hover:bg-[#172539] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <div className="min-w-0">
                    <p className="font-semibold leading-snug text-white">{p.name}</p>
                    <p className="mt-1 truncate text-xs text-slate-500">{[p.brand_name, p.category_name, p.model].filter(Boolean).join(" · ") || p.sku}</p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <span className="text-lg font-bold text-mint">{money(p.selling_price)}</span>
                      <Badge tone={stock === 0 ? "red" : stock <= num(p.low_stock_threshold) ? "amber" : "slate"}>{stock === 0 ? "Out" : `${stock} in stock`}</Badge>
                    </div>
                  </div>
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-mint/10 text-mint group-hover:bg-mint group-hover:text-ink">
                    {inCart ? <span className="text-sm font-bold">{inCart.quantity}</span> : stock > 0 ? <Plus size={20} /> : <X size={18} />}
                  </span>
                </button>
              );
            })}
          </div>
          {!searching && results.length === 0 && (
            <div className="mt-3">
              <Empty title="No matching product" text="Check the spelling or add the product first. Cashiers cannot create or edit products." action={staff?.role === "admin" ? <Button size="sm" variant="secondary" onClick={() => navigate("/products?new=1")}>Add product</Button> : undefined} />
            </div>
          )}
        </section>

        <section>
          <Card className="p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-lg font-bold text-white"><ShoppingBag size={20} className="text-mint" /> Current bill</h2>
              <span className="text-xs text-slate-500">{cart.reduce((s, l) => s + l.quantity, 0)} units</span>
            </div>

            {cart.length === 0 ? (
              <div className="mt-4 rounded-xl border border-dashed border-line px-4 py-8 text-center text-sm text-slate-500">
                Search for a product on the left, then tap it to start the bill.
              </div>
            ) : (
              <div className="mt-3 divide-y divide-line/60">
                {cart.map((line) => (
                  <div key={line.product_id} className="py-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold leading-snug text-white">{line.name}</p>
                        <p className="mt-0.5 text-xs text-slate-500">{money(line.unit_price)} each · {line.sku}</p>
                      </div>
                      <button type="button" onClick={() => removeLine(line.product_id)} className="rounded-lg p-1.5 text-slate-500 hover:bg-red-500/10 hover:text-red-300" aria-label={`Remove ${line.name}`}>
                        <Trash2 size={16} />
                      </button>
                    </div>
                    <div className="mt-2.5 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-1.5">
                        <button type="button" onClick={() => setQty(line.product_id, line.quantity - 1)} className="flex h-10 w-10 items-center justify-center rounded-xl border border-line text-white hover:border-mint/50" aria-label="Decrease quantity"><Minus size={17} /></button>
                        <input
                          type="number"
                          inputMode="numeric"
                          value={line.quantity}
                          onChange={(e) => setQty(line.product_id, Number(e.target.value) || 1)}
                          className="field h-10 min-h-[40px] w-[62px] px-2 text-center font-bold"
                          aria-label={`Quantity of ${line.name}`}
                        />
                        <button type="button" onClick={() => setQty(line.product_id, line.quantity + 1)} className="flex h-10 w-10 items-center justify-center rounded-xl border border-line text-white hover:border-mint/50" aria-label="Increase quantity"><Plus size={17} /></button>
                      </div>
                      <p className="text-base font-bold text-white">{money(line.unit_price * line.quantity)}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {cart.length > 0 && (
              <>
                <div className="mt-4 space-y-2 border-t border-line pt-4">
                  <div className="flex justify-between text-sm text-slate-400"><span>Subtotal</span><span>{money(subtotal)}</span></div>
                  {canDiscount && (
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-sm text-slate-400">Discount</span>
                      <div className="flex items-center gap-2">
                        <Input type="number" min={0} max={subtotal} step={1} value={discount} onChange={(e) => setDiscount(e.target.value)} className="h-10 min-h-[40px] w-28 text-right" />
                      </div>
                    </div>
                  )}
                  <div className="flex justify-between pt-1 text-xl font-extrabold text-white"><span>Total</span><span>{money(total)}</span></div>
                </div>

                <div className="mt-4 border-t border-line pt-4">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-sm font-semibold text-white">Payment</p>
                    {!needsCredit && payments.length < 4 && (
                      <button type="button" onClick={addSplit} className="flex items-center gap-1.5 text-xs font-semibold text-mint"><Split size={14} /> Split payment</button>
                    )}
                  </div>
                  <div className="space-y-2">
                    {payments.map((p, index) => (
                      <div key={index} className="rounded-xl border border-line bg-ink/35 p-2.5">
                        <div className="flex gap-2">
                          <Select value={p.method} onChange={(e) => setPayment(index, { method: e.target.value })} className="min-h-[44px] flex-1 py-2 text-sm" aria-label="Payment method">
                            {METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                          </Select>
                          <Input
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step={1}
                            value={p.amount}
                            onChange={(e) => setPayment(index, { amount: e.target.value })}
                            className="h-11 min-h-[44px] w-32 text-right font-bold"
                            aria-label="Payment amount"
                          />
                          {payments.length > 1 && (
                            <button type="button" onClick={() => removePayment(index)} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-red-500/10 hover:text-red-300" aria-label="Remove payment line"><X size={17} /></button>
                          )}
                        </div>
                        {p.method !== "cash" && (
                          <Input value={p.reference} onChange={(e) => setPayment(index, { reference: e.target.value })} placeholder="Transaction / reference ID (optional)" className="mt-2 h-10 min-h-[40px] py-2 text-sm" />
                        )}
                      </div>
                    ))}
                  </div>

                  {remaining > 0 && total > 0 && (
                    <div className="mt-3 rounded-xl border border-amber/25 bg-amber/10 p-3.5">
                      <div className="flex items-center justify-between">
                        <p className="flex items-center gap-2 text-sm font-bold text-amber"><WalletCards size={17} /> Credit / udhaar</p>
                        <p className="text-lg font-bold text-amber">{money(remaining)}</p>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-amber/70">Unpaid amount becomes customer receivable. Stock is released now; cash is not counted as received.</p>

                      <div className="mt-3">
                        {customer ? (
                          <div className="flex items-center justify-between gap-2 rounded-xl bg-ink/50 px-3 py-2.5">
                            <div className="min-w-0"><p className="truncate text-sm font-semibold text-white">{customer.full_name}</p><p className="text-xs text-slate-500">{customer.phone}</p></div>
                            <button type="button" onClick={() => setCustomer(null)} className="text-xs font-semibold text-slate-400 hover:text-white">Change</button>
                          </div>
                        ) : (
                          <>
                            <div className="flex gap-2">
                              <div className="flex-1"><SearchBox value={customerSearch} onChange={setCustomerSearch} placeholder="Customer name or phone…" /></div>
                              <Button type="button" variant="secondary" size="md" className="px-3" onClick={() => setCustomerModal(true)} aria-label="Add new customer"><UserPlus size={18} /></Button>
                            </div>
                            {customerDebounced.trim() && (
                              <div className="mt-2 max-h-40 space-y-1 overflow-y-auto">
                                {customerResults.map((c) => (
                                  <button key={c.id} type="button" onClick={() => { setCustomer(c); setCustomerSearch(""); }} className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-white/5">
                                    <span className="min-w-0"><span className="block truncate text-white">{c.full_name}</span><span className="text-xs text-slate-500">{c.phone}</span></span>
                                    <span className="shrink-0 text-xs text-amber">Due {money(c.balance)}</span>
                                  </button>
                                ))}
                                {customerResults.length === 0 && <p className="px-2 py-2 text-xs text-slate-500">No customer found. Use the + button to add one.</p>}
                              </div>
                            )}
                          </>
                        )}
                      </div>

                      <div className="mt-3 grid grid-cols-2 gap-2">
                        <button type="button" onClick={() => setCreditType("udhaar")} className={`rounded-xl border px-3 py-2.5 text-sm font-semibold ${creditType === "udhaar" ? "border-amber bg-amber/15 text-amber" : "border-line text-slate-400"}`}>Simple udhaar</button>
                        <button type="button" onClick={() => setCreditType("installment")} className={`rounded-xl border px-3 py-2.5 text-sm font-semibold ${creditType === "installment" ? "border-amber bg-amber/15 text-amber" : "border-line text-slate-400"}`}>Installments</button>
                      </div>

                      {creditType === "installment" && (
                        <div className="mt-3 grid grid-cols-2 gap-2.5">
                          <Field label="Number of installments">
                            <Input type="number" min={2} max={120} value={installmentCount} onChange={(e) => setInstallmentCount(e.target.value)} className="min-h-[44px] py-2" />
                          </Field>
                          <Field label="Repeat every">
                            <div className="flex gap-1.5">
                              <Input type="number" min={1} value={intervalCount} onChange={(e) => setIntervalCount(e.target.value)} className="min-h-[44px] w-16 px-2 py-2" />
                              <Select value={intervalUnit} onChange={(e) => setIntervalUnit(e.target.value as "month" | "week" | "day")} className="min-h-[44px] py-2" aria-label="Installment interval">
                                <option value="month">Month(s)</option>
                                <option value="week">Week(s)</option>
                                <option value="day">Day(s)</option>
                              </Select>
                            </div>
                          </Field>
                          <Field label="First due date" className="col-span-2">
                            <Input type="date" value={firstDue} onChange={(e) => setFirstDue(e.target.value)} className="min-h-[44px] py-2" />
                          </Field>
                          <p className="col-span-2 rounded-lg bg-ink/40 px-3 py-2 text-xs leading-relaxed text-amber/80">
                            {installmentNumber} installments of about <b>{money(approxInstallment)}</b>. Any rounding difference is added to the final installment.
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                  {overPaid && <p className="mt-2 text-xs font-medium text-danger">Payment exceeds the total by {money(paid - total)}.</p>}
                </div>

                <Button size="lg" className="mt-4 w-full" loading={submitting} disabled={!online} icon={<Check size={20} />} onClick={() => void completeSale()}>
                  {online ? `Confirm sale · ${money(total)}` : "Offline — cannot finalize"}
                </Button>
                <p className="mt-2 text-center text-[11px] leading-relaxed text-slate-600">The sale is saved on the cloud server in one atomic transaction. Repeated taps are blocked automatically.</p>
              </>
            )}
          </Card>
        </section>
      </div>

      <Modal open={customerModal} onClose={() => setCustomerModal(false)} title="Add customer">
        <form onSubmit={saveNewCustomer} className="space-y-3.5">
          <Field label="Full name"><Input value={newCustomer.full_name} onChange={(e) => setNewCustomer({ ...newCustomer, full_name: e.target.value })} required autoFocus /></Field>
          <Field label="Phone number"><Input value={newCustomer.phone} onChange={(e) => setNewCustomer({ ...newCustomer, phone: e.target.value })} inputMode="tel" required /></Field>
          <Field label="Address (optional)"><Textarea value={newCustomer.address} onChange={(e) => setNewCustomer({ ...newCustomer, address: e.target.value })} className="min-h-[72px]" /></Field>
          <Field label="CNIC (optional)" hint="Stored separately with owner-only access. Only collect when it is genuinely needed."><Input value={newCustomer.cnic} onChange={(e) => setNewCustomer({ ...newCustomer, cnic: e.target.value })} inputMode="numeric" /></Field>
          <Button type="submit" className="w-full" loading={customerBusy} icon={<Users size={18} />}>Save customer</Button>
        </form>
      </Modal>

      <ReceiptModal receipt={receipt} onClose={() => { setReceipt(null); searchRef.current?.focus(); }} />
    </div>
  );
}
