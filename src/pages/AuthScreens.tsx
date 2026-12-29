import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight, CheckCircle2, Cloud, Database, KeyRound, LockKeyhole, RefreshCw, ShieldCheck, Store, UserRound, WifiOff } from "lucide-react";
import { useAuth } from "../lib/auth";
import { defaultConfig, hasBuildConfig } from "../lib/supabase";
import { errorMessage } from "../lib/format";
import { Button, Card, Divider, ErrorBanner, Field, Input } from "../components/ui";

export function SetupConfig() {
  const { configure, busy } = useAuth();
  const preset = defaultConfig();
  const [url, setUrl] = useState(preset?.url || "");
  const [anonKey, setAnonKey] = useState(preset?.anonKey || "");
  const [adminMail, setAdminMail] = useState(preset?.adminEmail || "owner@shop.local");
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setWorking(true);
    try {
      await configure({ url, anonKey, adminEmail: adminMail });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center px-4 py-10">
      <div className="mb-6 flex items-center gap-3">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-mint text-ink">
          <Store size={26} />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-white">Connect your shop cloud</h1>
          <p className="text-sm text-slate-400">One database shared securely by every approved device.</p>
        </div>
      </div>
      <Card>
        <form onSubmit={submit} className="space-y-4">
          <div className="rounded-xl border border-sky-400/20 bg-sky-500/10 p-4 text-sm leading-relaxed text-sky-100">
            <p className="flex items-center gap-2 font-semibold"><Cloud size={17} /> Supabase project settings</p>
            <p className="mt-1 text-sky-200/80">In Supabase, open Project Settings → API. Copy the Project URL and the anon / publishable key. Never paste the service_role or secret key here.</p>
          </div>
          {error && <ErrorBanner message={error} />}
          <Field label="Supabase project URL">
            <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://your-project.supabase.co" inputMode="url" autoCapitalize="none" autoCorrect="off" required />
          </Field>
          <Field label="Anon / publishable key" hint="This key is designed for browser apps. Row Level Security on the database protects your business data.">
            <Input value={anonKey} onChange={(e) => setAnonKey(e.target.value)} placeholder="sb_publishable_… or eyJ…" autoCapitalize="none" autoCorrect="off" required />
          </Field>
          <details className="rounded-xl border border-line bg-ink/35 p-4">
            <summary className="cursor-pointer text-sm font-medium text-slate-300">Advanced: internal owner login</summary>
            <div className="pt-3">
              <Field label="Owner account email" hint="Used only to sign in with the administrator code. It does not need to receive email.">
                <Input value={adminMail} onChange={(e) => setAdminMail(e.target.value)} type="email" autoCapitalize="none" />
              </Field>
            </div>
          </details>
          <Button type="submit" size="lg" className="w-full" loading={working || busy}>
            Connect to cloud <ArrowRight size={18} />
          </Button>
          <p className="text-center text-xs leading-relaxed text-slate-500">
            Before connecting, run the SQL migrations in <span className="font-mono text-slate-400">supabase/migrations</span> from the repository. The app will verify the schema automatically.
          </p>
        </form>
      </Card>
    </div>
  );
}

export function SchemaError({ message }: { message: string }) {
  const { resetConfig, retry } = useAuth();
  return (
    <div className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-4 py-10">
      <Card>
        <Database className="text-amber" size={32} />
        <h1 className="mt-3 text-2xl font-bold text-white">Database setup is not complete</h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-400">
          The cloud connection works, but the shop schema has not been installed in this Supabase project yet. Open the Supabase SQL Editor and run the migrations in order from the repository's <span className="font-mono text-slate-300">supabase/migrations</span> folder.
        </p>
        <div className="mt-4 rounded-xl border border-line bg-ink/50 p-3 font-mono text-xs leading-relaxed text-slate-500">{message}</div>
        <div className="mt-5 flex flex-wrap gap-2">
          <Button onClick={retry} icon={<RefreshCw size={17} />}>Check again</Button>
          <Button variant="secondary" onClick={resetConfig}>Change connection</Button>
        </div>
      </Card>
    </div>
  );
}

export function NetworkError({ message }: { message: string }) {
  const { retry, resetConfig } = useAuth();
  return (
    <div className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-4 py-10">
      <Card>
        <WifiOff className="text-danger" size={32} />
        <h1 className="mt-3 text-2xl font-bold text-white">Cloud is unreachable</h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-400">The app could not reach the database. Check the internet connection and the Supabase project URL.</p>
        <div className="mt-4 rounded-xl border border-line bg-ink/50 p-3 text-xs leading-relaxed text-slate-500">{message}</div>
        <div className="mt-5 flex flex-wrap gap-2">
          <Button onClick={retry} icon={<RefreshCw size={17} />}>Try again</Button>
          <Button variant="secondary" onClick={resetConfig}>Connection settings</Button>
        </div>
      </Card>
    </div>
  );
}

export function Landing() {
  const { state, signInAdmin, createOwner, enterCashier, busy } = useAuth();
  if (state.kind !== "landing") return null;

  const hasAdmin = state.hasAdmin;
  const [mode, setMode] = useState<"login" | "setup">("login");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [working, setWorking] = useState<"admin" | "owner" | "cashier" | "">("");

  useEffect(() => {
    if (!hasAdmin) setMode("setup");
  }, [hasAdmin]);

  async function adminLogin(e: FormEvent) {
    e.preventDefault();
    setError("");
    setWorking("admin");
    try {
      await signInAdmin(code);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setWorking("");
    }
  }

  async function ownerSetup(e: FormEvent) {
    e.preventDefault();
    setError("");
    setWorking("owner");
    try {
      await createOwner(name, code);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setWorking("");
    }
  }

  async function cashier() {
    setError("");
    setWorking("cashier");
    try {
      await enterCashier();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setWorking("");
    }
  }

  return (
    <div className="min-h-screen px-4 py-8 sm:py-12">
      <div className="mx-auto grid max-w-5xl gap-8 lg:grid-cols-[1.05fr_.95fr] lg:items-center">
        <div className="px-1">
          <div className="mb-5 flex items-center gap-3">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-mint text-ink shadow-[0_12px_36px_rgba(56,217,169,.25)]">
              <Store size={30} />
            </div>
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-mint">Cloud retail system</p>
              <h1 className="text-2xl font-extrabold tracking-tight text-white sm:text-3xl">{state.shopName}</h1>
            </div>
          </div>
          <h2 className="max-w-xl text-3xl font-extrabold leading-tight tracking-tight text-white sm:text-4xl">
            Stock, sales and udhar — always in sync.
          </h2>
          <p className="mt-3 max-w-lg text-base leading-relaxed text-slate-400">
            Every approved phone and computer sees the same inventory, customer khata and business reports. No local-only records.
          </p>
          <div className="mt-6 grid gap-3 text-sm text-slate-300 sm:grid-cols-2">
            <p className="flex items-center gap-2.5"><CheckCircle2 size={18} className="text-mint" /> Real-time multi-device inventory</p>
            <p className="flex items-center gap-2.5"><CheckCircle2 size={18} className="text-mint" /> Udhaar and installment schedules</p>
            <p className="flex items-center gap-2.5"><CheckCircle2 size={18} className="text-mint" /> Protected cost and profit data</p>
            <p className="flex items-center gap-2.5"><CheckCircle2 size={18} className="text-mint" /> Historical stock reconstruction</p>
          </div>
        </div>

        <Card className="p-5 sm:p-6">
          {error && <div className="mb-4"><ErrorBanner message={error} /></div>}

          {mode === "setup" ? (
            <form onSubmit={ownerSetup} className="space-y-4">
              <div className="flex items-center gap-2 text-mint"><ShieldCheck size={20} /><h2 className="text-xl font-bold text-white">First-time owner setup</h2></div>
              <p className="text-sm leading-relaxed text-slate-400">Create the single administrator account. Enter the initial setup code from the installation guide, then choose a new private code immediately.</p>
              <Field label="Owner's full name">
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Shop Owner" autoComplete="name" required />
              </Field>
              <Field label="Initial administrator setup code">
                <Input value={code} onChange={(e) => setCode(e.target.value)} type="password" placeholder="Enter initial setup code" autoComplete="new-password" required />
              </Field>
              <Button type="submit" size="lg" className="w-full" loading={working === "owner" || busy} icon={<ShieldCheck size={18} />}>
                Create owner account
              </Button>
              <p className="text-center text-xs leading-relaxed text-slate-500">After this step, setup is closed. Only this account can approve devices and see wholesale costs.</p>
            </form>
          ) : (
            <>
              <div className="mb-4 flex items-center gap-2 text-mint"><LockKeyhole size={20} /><h2 className="text-xl font-bold text-white">Administrator</h2></div>
              <form onSubmit={adminLogin} className="space-y-4">
                <Field label="Administrator code" hint="Your private code. It is verified by Supabase Auth and stored only as a secure hash.">
                  <Input value={code} onChange={(e) => setCode(e.target.value)} type="password" placeholder="Enter administrator code" autoComplete="current-password" required />
                </Field>
                <Button type="submit" size="lg" className="w-full" loading={working === "admin" || busy} icon={<KeyRound size={18} />}>
                  Unlock administrator
                </Button>
              </form>

              <Divider label="or" />

              <Button type="button" size="lg" variant="secondary" className="w-full" onClick={() => void cashier()} loading={working === "cashier" || busy} icon={<UserRound size={18} />}>
                Continue as Cashier
              </Button>
              <p className="mt-2 text-center text-xs leading-relaxed text-slate-500">No code is needed on an approved shop device. A new device waits until the administrator approves it.</p>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}

export function PendingDevice({ revoked = false, label, id }: { revoked?: boolean; label: string; id: string }) {
  const { refresh, busy } = useAuth();
  useEffect(() => {
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <Card className="w-full max-w-lg p-6 text-center">
        <div className={revoked ? "mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-red-500/15 text-danger" : "mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-amber/15 text-amber"}>
          {revoked ? <LockKeyhole size={30} /> : <RefreshCw size={30} />}
        </div>
        <h1 className="mt-4 text-2xl font-bold text-white">{revoked ? "Device access revoked" : "Waiting for administrator approval"}</h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-400">
          {revoked
            ? "This device is no longer allowed to use cashier mode. Ask the owner to approve it again from Employees & Devices."
            : "The owner must approve this device and assign the cashier before sales can be made. This page checks automatically."}
        </p>
        <div className="mt-4 rounded-xl border border-line bg-ink/50 p-3 text-left text-xs text-slate-500">
          <p><span className="text-slate-300">Device:</span> {label}</p>
          <p className="mt-1 break-all"><span className="text-slate-300">Device ID:</span> {id}</p>
        </div>
        <Button onClick={() => void refresh()} loading={busy} className="mt-5 w-full" variant="secondary" icon={<RefreshCw size={17} />}>
          Check approval now
        </Button>
        <p className="mt-3 text-xs text-slate-600">Keep this tab on the same browser. Clearing browser storage or reinstalling creates a new device that must be approved again.</p>
      </Card>
    </div>
  );
}

export function ForcedPasswordChange() {
  const { changeAdminCode, busy } = useAuth();
  const [code, setCode] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (code !== confirm) {
      setError("The two codes do not match.");
      return;
    }
    try {
      await changeAdminCode(code);
    } catch (err) {
      setError(errorMessage(err));
    }
  }
  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <Card className="w-full max-w-lg p-6">
        <div className="flex items-center gap-2 text-mint"><ShieldCheck size={22} /><h1 className="text-2xl font-bold text-white">Choose your private code</h1></div>
        <p className="mt-2 text-sm leading-relaxed text-slate-400">The initial setup code is now retired. Choose a new administrator code before opening the shop dashboard.</p>
        <form onSubmit={submit} className="mt-5 space-y-4">
          {error && <ErrorBanner message={error} />}
          <Field label="New administrator code" hint="At least 8 characters. Use something only the owner knows.">
            <Input value={code} onChange={(e) => setCode(e.target.value)} type="password" autoComplete="new-password" required />
          </Field>
          <Field label="Repeat new code">
            <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} type="password" autoComplete="new-password" required />
          </Field>
          <Button type="submit" size="lg" className="w-full" loading={busy}>Save new code and continue</Button>
        </form>
      </Card>
    </div>
  );
}
