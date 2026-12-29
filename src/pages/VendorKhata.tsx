import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Building2, Phone, Plus, Search, Truck, UserPlus, WalletCards } from "lucide-react";
import { supabase } from "../lib/supabase";
import { useRefreshTick } from "../lib/hooks";
import { errorMessage, money, num } from "../lib/format";
import type { Vendor } from "../types";
import { Badge, Button, Card, Empty, ErrorBanner, Field, Input, Loading, Modal, PageHeader, SearchBox, Textarea } from "../components/ui";

export default function VendorKhata() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tick = useRefreshTick(["vendors", "purchases", "payments"]);
  const [reload, setReload] = useState(0);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState({ name: "", company: "", phone: "", address: "", opening_balance: "0" });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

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
        const all: Vendor[] = [];
        for (let from = 0; ; from += 1000) {
          const { data, error: err } = await supabase().from("vendor_balances").select("*").order("name").range(from, from + 999);
          if (err) throw err;
          const chunk = (data as Vendor[]) || [];
          all.push(...chunk);
          if (chunk.length < 1000) break;
        }
        if (active) setVendors(all);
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

  async function addVendor(e: FormEvent) {
    e.preventDefault();
    setFormError("");
    if (!form.name.trim()) return setFormError("Vendor name is required.");
    setSaving(true);
    try {
      const { data, error: err } = await supabase().rpc("create_vendor", {
        p_name: form.name.trim(),
        p_company: form.company.trim() || null,
        p_phone: form.phone.trim() || null,
        p_address: form.address.trim() || null,
        p_opening_balance: num(form.opening_balance),
      });
      if (err) throw err;
      const row = Array.isArray(data) ? data[0] : data;
      setAddOpen(false);
      setForm({ name: "", company: "", phone: "", address: "", opening_balance: "0" });
      setReload((n) => n + 1);
      if (row?.id) navigate(`/vendors/${row.id}`);
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return vendors.filter((v) => !term || [v.name, v.company, v.phone].some((x) => (x || "").toLowerCase().includes(term)));
  }, [vendors, query]);

  const totals = useMemo(() => {
    const payable = vendors.reduce((s, v) => s + Math.max(0, num(v.balance)), 0);
    const advances = vendors.reduce((s, v) => s + Math.min(0, num(v.balance)), 0);
    const purchases = vendors.reduce((s, v) => s + num(v.total_purchases), 0);
    const paid = vendors.reduce((s, v) => s + num(v.total_payments), 0);
    return { payable, advances, purchases, paid };
  }, [vendors]);

  if (loading && vendors.length === 0) return <Loading label="Loading vendor khata…" />;

  return (
    <div>
      <PageHeader
        title="Vendor Khata"
        subtitle="Suppliers, credit purchases, payments and outstanding payables."
        actions={
          <>
            <Button variant="secondary" icon={<Plus size={17} />} onClick={() => setAddOpen(true)}>Add vendor</Button>
            <Button icon={<Truck size={17} />} onClick={() => navigate("/purchases?new=1")}>Record purchase</Button>
          </>
        }
      />
      {error && <div className="mb-4"><ErrorBanner message={error} onRetry={() => setReload((n) => n + 1)} /></div>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="p-4"><p className="text-xs text-slate-400">Total outstanding payables</p><p className="mt-1.5 text-2xl font-bold text-amber">{money(totals.payable)}</p>{totals.advances < 0 && <p className="mt-1 text-xs text-mint">Advances with vendors: {money(Math.abs(totals.advances))}</p>}</Card>
        <Card className="p-4"><p className="text-xs text-slate-400">Total purchases</p><p className="mt-1.5 text-2xl font-bold text-white">{money(totals.purchases)}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-400">Payments made</p><p className="mt-1.5 text-2xl font-bold text-mint">{money(totals.paid)}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-400">Vendors</p><p className="mt-1.5 text-2xl font-bold text-white">{vendors.length}</p><p className="mt-1 text-xs text-slate-500">{vendors.filter((v) => num(v.balance) > 0).length} with balance due</p></Card>
      </div>

      <Card className="mt-4 p-4">
        <SearchBox value={query} onChange={setQuery} placeholder="Search vendor name, company or phone…" />
      </Card>

      {filtered.length === 0 ? (
        <div className="mt-4"><Empty title={vendors.length ? "No vendor matches" : "No vendors yet"} text="Add the businesses you buy stock from. Credit purchases create a payable automatically." action={<Button icon={<UserPlus size={17} />} onClick={() => setAddOpen(true)}>Add vendor</Button>} /></div>
      ) : (
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map((v) => (
            <button key={v.id} type="button" onClick={() => navigate(`/vendors/${v.id}`)} className="card p-4 text-left transition hover:border-mint/40">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate font-bold text-white">{v.name}</p>
                  {v.company && <p className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-slate-400"><Building2 size={12} /> {v.company}</p>}
                  {v.phone && <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-500"><Phone size={12} /> {v.phone}</p>}
                </div>
                <Badge tone={num(v.balance) > 0 ? "amber" : num(v.balance) < 0 ? "green" : "slate"}>
                  {num(v.balance) > 0 ? `Payable ${money(v.balance)}` : num(v.balance) < 0 ? `Advance ${money(Math.abs(num(v.balance)))}` : "Clear"}
                </Badge>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-ink/40 p-2.5 text-xs">
                <div><p className="text-slate-500">Purchases</p><p className="mt-0.5 font-semibold text-white">{money(v.total_purchases)}</p></div>
                <div><p className="text-slate-500">Payments</p><p className="mt-0.5 font-semibold text-mint">{money(v.total_payments)}</p></div>
              </div>
            </button>
          ))}
        </div>
      )}

      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Add vendor" footer={
        <>
          <Button variant="ghost" onClick={() => setAddOpen(false)}>Cancel</Button>
          <Button type="submit" form="vendor-form" loading={saving} icon={<UserPlus size={17} />}>Save vendor</Button>
        </>
      }>
        <form id="vendor-form" onSubmit={addVendor} className="space-y-3.5">
          {formError && <ErrorBanner message={formError} />}
          <Field label="Vendor / shop name"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus required /></Field>
          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field label="Company (optional)"><Input value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} /></Field>
            <Field label="Contact number (optional)"><Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} inputMode="tel" /></Field>
          </div>
          <Field label="Address (optional)"><Textarea value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="min-h-[72px]" /></Field>
          <Field label="Opening payable balance (PKR)" hint="Leave at 0 for a new vendor. Amount already owed to this supplier before using the app.">
            <Input type="number" step="0.01" value={form.opening_balance} onChange={(e) => setForm({ ...form, opening_balance: e.target.value })} />
          </Field>
        </form>
      </Modal>
    </div>
  );
}
