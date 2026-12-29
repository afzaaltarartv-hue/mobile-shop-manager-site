import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Activity,
  CheckCircle2,
  Clock3,
  Edit3,
  Laptop,
  Plus,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  UserPlus,
  Users,
  XCircle,
} from "lucide-react";
import { supabase } from "../lib/supabase";
import { useRefreshTick } from "../lib/hooks";
import { dateShort, dateTime, errorMessage, money, num, pct } from "../lib/format";
import type { Device, Employee } from "../types";
import { Badge, Button, Card, Empty, ErrorBanner, Field, Input, Loading, Modal, PageHeader, Select, Toggle, cx } from "../components/ui";

interface DeviceRow {
  id: string;
  device_label: string;
  status: "pending" | "approved" | "revoked";
  employee_id: string | null;
  employee_name?: string | null;
  created_at: string;
  approved_at: string | null;
  revoked_at: string | null;
  last_seen_at: string | null;
}

interface ActivityData {
  total_sales: number;
  bills: number;
  units: number;
  gross_profit: number;
  cash_received: number;
  avg_bill: number;
  recent_sales: Array<{ bill_no: number; total: number; created_at: string; status: string }>;
  audit: Array<{ action: string; entity: string; created_at: string; details?: string | null }>;
}

interface AuditRow {
  id: string;
  employee_name?: string | null;
  action: string;
  entity: string;
  created_at: string;
}

export default function Employees() {
  const tick = useRefreshTick(["employees", "devices", "sales", "audit_logs"]);
  const [reload, setReload] = useState(0);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [addForm, setAddForm] = useState({ full_name: "", can_collect_payments: true, can_discount: false, max_discount_pct: "0" });
  const [addError, setAddError] = useState("");
  const [addSaving, setAddSaving] = useState(false);
  const [editEmp, setEditEmp] = useState<Employee | null>(null);
  const [editForm, setEditForm] = useState({ full_name: "", active: true, can_collect_payments: false, can_discount: false, max_discount_pct: "0" });
  const [editError, setEditError] = useState("");
  const [editSaving, setEditSaving] = useState(false);
  const [approveDevice, setApproveDevice] = useState<DeviceRow | null>(null);
  const [approveEmpId, setApproveEmpId] = useState("");
  const [approveError, setApproveError] = useState("");
  const [approveSaving, setApproveSaving] = useState(false);
  const [revokeDevice, setRevokeDevice] = useState<DeviceRow | null>(null);
  const [activityEmp, setActivityEmp] = useState<Employee | null>(null);
  const [activity, setActivity] = useState<ActivityData | null>(null);
  const [activityLoading, setActivityLoading] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    (async () => {
      try {
        const sb = supabase();
        const [emps, devs, logs] = await Promise.all([
          sb.from("employees").select("*").order("role").order("full_name"),
          sb.from("devices_admin_view").select("*").order("created_at", { ascending: false }),
          sb.from("audit_logs_view").select("*").order("created_at", { ascending: false }).limit(30),
        ]);
        if (emps.error) throw emps.error;
        if (devs.error) throw devs.error;
        if (logs.error && logs.error.code !== "42P01") throw logs.error;
        if (!active) return;
        setEmployees((emps.data as Employee[]) || []);
        setDevices((devs.data as DeviceRow[]) || []);
        setAudit((logs.data as AuditRow[]) || []);
      } catch (err) {
        if (active) setError(errorMessage(err));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [tick, reload]);

  const cashiers = useMemo(() => employees.filter((e) => e.role === "cashier"), [employees]);
  const activeCashiers = useMemo(() => cashiers.filter((e) => e.active), [cashiers]);
  const pending = useMemo(() => devices.filter((d) => d.status === "pending"), [devices]);

  async function addEmployee(e: FormEvent) {
    e.preventDefault();
    setAddError("");
    if (!addForm.full_name.trim()) return setAddError("Enter the cashier's full name.");
    const pct = Math.min(100, Math.max(0, num(addForm.max_discount_pct)));
    if (addForm.can_discount && pct <= 0) return setAddError("Set a discount limit above 0% or disable discounts.");
    setAddSaving(true);
    try {
      const { error: err } = await supabase().rpc("create_employee", {
        p_full_name: addForm.full_name.trim(),
        p_can_collect_payments: addForm.can_collect_payments,
        p_can_discount: addForm.can_discount,
        p_max_discount_pct: addForm.can_discount ? pct : 0,
      });
      if (err) throw err;
      setAddOpen(false);
      setAddForm({ full_name: "", can_collect_payments: true, can_discount: false, max_discount_pct: "0" });
      setReload((n) => n + 1);
    } catch (err) {
      setAddError(errorMessage(err));
    } finally {
      setAddSaving(false);
    }
  }

  function openEdit(e: Employee) {
    setEditEmp(e);
    setEditForm({ full_name: e.full_name, active: e.active, can_collect_payments: e.can_collect_payments, can_discount: e.can_discount, max_discount_pct: String(e.max_discount_pct || 0) });
    setEditError("");
  }

  async function saveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editEmp) return;
    setEditError("");
    if (!editForm.full_name.trim()) return setEditError("Name is required.");
    setEditSaving(true);
    try {
      const { error: err } = await supabase().rpc("update_employee", {
        p_id: editEmp.id,
        p_full_name: editForm.full_name.trim(),
        p_active: editForm.active,
        p_can_collect_payments: editForm.can_collect_payments,
        p_can_discount: editForm.can_discount,
        p_max_discount_pct: editForm.can_discount ? Math.min(100, Math.max(0, num(editForm.max_discount_pct))) : 0,
      });
      if (err) throw err;
      setEditEmp(null);
      setReload((n) => n + 1);
    } catch (err) {
      setEditError(errorMessage(err));
    } finally {
      setEditSaving(false);
    }
  }

  async function approve(e: FormEvent) {
    e.preventDefault();
    if (!approveDevice) return;
    setApproveError("");
    if (!approveEmpId) return setApproveError("Choose the cashier who will use this device.");
    setApproveSaving(true);
    try {
      const { error: err } = await supabase().rpc("approve_device", { p_device_id: approveDevice.id, p_employee_id: approveEmpId });
      if (err) throw err;
      setApproveDevice(null);
      setApproveEmpId("");
      setReload((n) => n + 1);
    } catch (err) {
      setApproveError(errorMessage(err));
    } finally {
      setApproveSaving(false);
    }
  }

  async function revoke() {
    if (!revokeDevice) return;
    setError("");
    try {
      const { error: err } = await supabase().rpc("revoke_device", { p_device_id: revokeDevice.id });
      if (err) throw err;
      setRevokeDevice(null);
      setReload((n) => n + 1);
    } catch (err) {
      setError(errorMessage(err));
      setRevokeDevice(null);
    }
  }

  async function openActivity(e: Employee) {
    setActivityEmp(e);
    setActivity(null);
    setActivityLoading(true);
    try {
      const { data, error: err } = await supabase().rpc("employee_activity", { p_employee_id: e.id, p_days: 30 });
      if (err) throw err;
      setActivity(data as ActivityData);
    } catch (err) {
      setError(errorMessage(err));
      setActivityEmp(null);
    } finally {
      setActivityLoading(false);
    }
  }

  if (loading && employees.length === 0) return <Loading label="Loading employees and devices…" />;

  return (
    <div>
      <PageHeader
        title="Employees & Devices"
        subtitle="Individual cashier identities, approved shop devices, permissions and full audit history."
        actions={<Button icon={<Plus size={18} />} onClick={() => { setAddError(""); setAddOpen(true); }}>Add cashier</Button>}
      />
      {error && <div className="mb-4"><ErrorBanner message={error} onRetry={() => setReload((n) => n + 1)} /></div>}

      {pending.length > 0 && (
        <Card className="mb-4 border-amber/30 bg-amber/5 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="flex items-center gap-2 font-bold text-amber"><Clock3 size={18} /> {pending.length} device{pending.length === 1 ? "" : "s"} waiting for approval</p>
              <p className="mt-1 text-sm text-slate-400">A device cannot use cashier mode until you approve it and assign the employee.</p>
            </div>
            <Button variant="amber" icon={<RefreshCw size={16} />} onClick={() => setReload((n) => n + 1)}>Refresh</Button>
          </div>
        </Card>
      )}

      <section>
        <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-slate-500"><Users size={15} /> Team</h2>
        <div className="grid gap-3 lg:grid-cols-2 xl:grid-cols-3">
          {employees.map((e) => (
            <Card key={e.id} className={cx("p-4", !e.active && "opacity-60")}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate font-bold text-white">{e.full_name}</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <Badge tone={e.role === "admin" ? "violet" : "blue"}>{e.role === "admin" ? "Owner / Admin" : "Cashier"}</Badge>
                    <Badge tone={e.active ? "green" : "red"}>{e.active ? "Active" : "Disabled"}</Badge>
                  </div>
                </div>
                <Button size="sm" variant="secondary" icon={<Edit3 size={14} />} onClick={() => openEdit(e)}>Edit</Button>
              </div>
              {e.role === "cashier" && (
                <div className="mt-3 space-y-1.5 text-xs text-slate-400">
                  <p>Collect customer payments: <b className={e.can_collect_payments ? "text-mint" : "text-slate-500"}>{e.can_collect_payments ? "Allowed" : "Not allowed"}</b></p>
                  <p>Discounts: <b className={e.can_discount ? "text-mint" : "text-slate-500"}>{e.can_discount ? `Allowed up to ${pct(e.max_discount_pct)}` : "Not allowed"}</b></p>
                  <p>Devices assigned: <b className="text-slate-200">{devices.filter((d) => d.employee_id === e.id && d.status === "approved").length}</b></p>
                </div>
              )}
              <Button size="sm" variant="ghost" className="mt-3 w-full" icon={<Activity size={15} />} onClick={() => void openActivity(e)}>View sales &amp; activity</Button>
            </Card>
          ))}
        </div>
      </section>

      <section className="mt-6">
        <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-slate-500"><Laptop size={15} /> Shop devices</h2>
        {devices.length === 0 ? (
          <Empty title="No devices registered" text="On the cashier device, open the app and tap Continue as Cashier. It will appear here for approval." />
        ) : (
          <div className="space-y-2.5">
            {devices.map((d) => (
              <Card key={d.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="flex min-w-0 items-start gap-3">
                  <div className={cx("flex h-10 w-10 shrink-0 items-center justify-center rounded-xl", d.status === "approved" ? "bg-mint/10 text-mint" : d.status === "pending" ? "bg-amber/10 text-amber" : "bg-danger/10 text-danger")}>
                    {d.status === "pending" ? <Smartphone size={19} /> : d.status === "approved" ? <CheckCircle2 size={19} /> : <XCircle size={19} />}
                  </div>
                  <div className="min-w-0">
                    <p className="font-semibold text-white">{d.employee_name || "Unassigned cashier"} <span className="font-normal text-slate-500">· {d.device_label}</span></p>
                    <p className="mt-0.5 break-all font-mono text-[10px] text-slate-600">{d.id}</p>
                    <p className="mt-1 text-xs text-slate-500">
                      Registered {dateTime(d.created_at)}{d.approved_at ? ` · approved ${dateTime(d.approved_at)}` : ""}{d.revoked_at ? ` · revoked ${dateTime(d.revoked_at)}` : ""}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={d.status === "approved" ? "green" : d.status === "pending" ? "amber" : "red"}>{d.status}</Badge>
                  {d.status !== "approved" && <Button size="sm" onClick={() => { setApproveDevice(d); setApproveEmpId(d.employee_id || ""); setApproveError(""); }}>Approve device</Button>}
                  {d.status === "approved" && <Button size="sm" variant="danger" onClick={() => setRevokeDevice(d)}>Revoke</Button>}
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>

      <section className="mt-6">
        <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-slate-500"><ShieldCheck size={15} /> Recent audit log</h2>
        <Card className="p-4">
          {audit.length === 0 ? <p className="text-sm text-slate-500">No audit entries yet.</p> : (
            <div className="divide-y divide-line/50">
              {audit.map((a) => (
                <div key={a.id} className="flex items-start justify-between gap-3 py-2.5 text-sm">
                  <div><p className="text-slate-200"><span className="font-semibold text-white">{a.employee_name || "System"}</span> · {a.action.replace(/_/g, " ")} <span className="text-slate-500">on {a.entity}</span></p></div>
                  <span className="shrink-0 text-xs text-slate-600">{dateTime(a.created_at)}</span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </section>

      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Add cashier" footer={
        <><Button variant="ghost" onClick={() => setAddOpen(false)}>Cancel</Button><Button type="submit" form="add-emp-form" loading={addSaving} icon={<UserPlus size={17} />}>Create cashier</Button></>
      }>
        <form id="add-emp-form" onSubmit={addEmployee} className="space-y-4">
          {addError && <ErrorBanner message={addError} />}
          <Field label="Cashier's full name"><Input value={addForm.full_name} onChange={(e) => setAddForm({ ...addForm, full_name: e.target.value })} autoFocus required /></Field>
          <Toggle checked={addForm.can_collect_payments} onChange={(v) => setAddForm({ ...addForm, can_collect_payments: v })} label="Can collect customer payments" hint="Allow this cashier to receive udhaar and installment payments." />
          <Toggle checked={addForm.can_discount} onChange={(v) => setAddForm({ ...addForm, can_discount: v, max_discount_pct: v ? (addForm.max_discount_pct === "0" ? "10" : addForm.max_discount_pct) : "0" })} label="Can give discounts" hint="The server enforces this limit on every sale." />
          {addForm.can_discount && <Field label="Maximum discount percent"><Input type="number" min={0} max={100} step="0.1" value={addForm.max_discount_pct} onChange={(e) => setAddForm({ ...addForm, max_discount_pct: e.target.value })} /></Field>}
          <p className="text-xs leading-relaxed text-slate-500">No code is needed for this cashier. They tap Continue as Cashier on a device you approve and assign to them. Wholesale cost, profit and reports remain blocked at the database level.</p>
        </form>
      </Modal>

      <Modal open={!!editEmp} onClose={() => setEditEmp(null)} title={`Edit ${editEmp?.full_name || "employee"}`} footer={
        <><Button variant="ghost" onClick={() => setEditEmp(null)}>Cancel</Button><Button type="submit" form="edit-emp-form" loading={editSaving}>Save changes</Button></>
      }>
        <form id="edit-emp-form" onSubmit={saveEdit} className="space-y-4">
          {editError && <ErrorBanner message={editError} />}
          <Field label="Full name"><Input value={editForm.full_name} onChange={(e) => setEditForm({ ...editForm, full_name: e.target.value })} required /></Field>
          {editEmp?.role === "cashier" ? (
            <>
              <Toggle checked={editForm.active} onChange={(v) => setEditForm({ ...editForm, active: v })} label="Employee active" hint="A disabled cashier cannot use approved devices." />
              <Toggle checked={editForm.can_collect_payments} onChange={(v) => setEditForm({ ...editForm, can_collect_payments: v })} label="Can collect customer payments" />
              <Toggle checked={editForm.can_discount} onChange={(v) => setEditForm({ ...editForm, can_discount: v, max_discount_pct: v ? (editForm.max_discount_pct === "0" ? "10" : editForm.max_discount_pct) : "0" })} label="Can give discounts" />
              {editForm.can_discount && <Field label="Maximum discount percent"><Input type="number" min={0} max={100} step="0.1" value={editForm.max_discount_pct} onChange={(e) => setEditForm({ ...editForm, max_discount_pct: e.target.value })} /></Field>}
            </>
          ) : <p className="rounded-xl bg-ink/45 p-3 text-xs leading-relaxed text-slate-500">The owner account cannot be disabled here. Change its code from Settings.</p>}
        </form>
      </Modal>

      <Modal open={!!approveDevice} onClose={() => setApproveDevice(null)} title="Approve shop device" footer={
        <><Button variant="ghost" onClick={() => setApproveDevice(null)}>Cancel</Button><Button type="submit" form="approve-form" loading={approveSaving} icon={<CheckCircle2 size={17} />}>Approve device</Button></>
      }>
        <form id="approve-form" onSubmit={approve} className="space-y-4">
          {approveError && <ErrorBanner message={approveError} />}
          <div className="rounded-xl border border-line bg-ink/45 p-3 text-sm"><p className="font-semibold text-white">{approveDevice?.device_label}</p><p className="mt-1 break-all font-mono text-[10px] text-slate-500">{approveDevice?.id}</p></div>
          <Field label="Assign to cashier">
            <Select value={approveEmpId} onChange={(e) => setApproveEmpId(e.target.value)} required>
              <option value="">Select active cashier</option>
              {activeCashiers.map((c) => <option key={c.id} value={c.id}>{c.full_name}{c.can_collect_payments ? " · collects payments" : ""}</option>)}
            </Select>
          </Field>
          {activeCashiers.length === 0 && <p className="text-xs text-amber">Add and activate a cashier first.</p>}
          <p className="text-xs leading-relaxed text-slate-500">This browser will immediately switch to cashier mode as the assigned employee. The owner can revoke this device at any time.</p>
        </form>
      </Modal>

      <Modal open={!!revokeDevice} onClose={() => setRevokeDevice(null)} title="Revoke device access" footer={
        <><Button variant="ghost" onClick={() => setRevokeDevice(null)}>Cancel</Button><Button variant="danger" onClick={() => void revoke()}>Revoke device</Button></>
      }>
        <p className="text-sm leading-relaxed text-slate-400">Revoking <b className="text-white">{revokeDevice?.employee_name || "this device"}</b> stops all cashier access from this browser immediately. Existing sales and audit records stay intact. The device must be approved again to use cashier mode.</p>
      </Modal>

      <Modal open={!!activityEmp} onClose={() => { setActivityEmp(null); setActivity(null); }} title={`Activity · ${activityEmp?.full_name || ""}`} wide>
        {activityLoading || !activity ? <Loading label="Loading employee activity…" /> : (
          <div className="space-y-4">
            <p className="text-xs text-slate-500">Last 30 days</p>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
              <div className="rounded-xl bg-ink/45 p-3"><p className="text-[10px] uppercase text-slate-500">Sales</p><p className="mt-1 font-bold text-white">{money(activity.total_sales)}</p></div>
              <div className="rounded-xl bg-ink/45 p-3"><p className="text-[10px] uppercase text-slate-500">Bills</p><p className="mt-1 font-bold text-white">{num(activity.bills)}</p></div>
              <div className="rounded-xl bg-ink/45 p-3"><p className="text-[10px] uppercase text-slate-500">Units</p><p className="mt-1 font-bold text-white">{num(activity.units)}</p></div>
              <div className="rounded-xl bg-ink/45 p-3"><p className="text-[10px] uppercase text-slate-500">Gross profit</p><p className="mt-1 font-bold text-mint">{money(activity.gross_profit)}</p></div>
              <div className="rounded-xl bg-ink/45 p-3"><p className="text-[10px] uppercase text-slate-500">Avg bill</p><p className="mt-1 font-bold text-white">{money(activity.avg_bill)}</p></div>
            </div>
            <div>
              <h3 className="mb-2 font-semibold text-white">Recent sales</h3>
              {activity.recent_sales?.length ? (
                <div className="divide-y divide-line/60">
                  {activity.recent_sales.map((s, i) => <div key={i} className="flex justify-between py-2 text-sm"><span className="text-slate-300">Bill #{s.bill_no} · {dateTime(s.created_at)}</span><span className="font-semibold text-white">{money(s.total)} <span className="text-xs font-normal capitalize text-slate-500">· {s.status}</span></span></div>)}
                </div>
              ) : <p className="text-sm text-slate-500">No sales in the last 30 days.</p>}
            </div>
            <div>
              <h3 className="mb-2 font-semibold text-white">Recent recorded actions</h3>
              {activity.audit?.length ? (
                <div className="divide-y divide-line/60">
                  {activity.audit.map((a, i) => <div key={i} className="flex justify-between gap-3 py-2 text-sm"><span className="text-slate-300">{a.action.replace(/_/g, " ")} <span className="text-slate-500">on {a.entity}</span>{a.details ? <span className="block text-xs text-slate-600">{a.details}</span> : null}</span><span className="shrink-0 text-xs text-slate-600">{dateTime(a.created_at)}</span></div>)}
                </div>
              ) : <p className="text-sm text-slate-500">No audit actions recorded in the last 30 days.</p>}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
