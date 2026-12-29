import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { supabase, getConfig, loadConfig, saveConfig, clearConfig, adminEmail, deviceKey, friendlyDeviceName, hasBuildConfig, type SupabaseConfig } from "./supabase";
import type { Device, Employee, Identity } from "../types";

export type AuthState =
  | { kind: "loading" }
  | { kind: "config" }
  | { kind: "schema_error"; message: string }
  | { kind: "network_error"; message: string }
  | { kind: "landing"; hasAdmin: boolean; shopName: string }
  | { kind: "pending_device"; device: Device }
  | { kind: "revoked_device"; device: Device }
  | { kind: "must_change_password"; employee: Employee }
  | { kind: "admin"; employee: Employee }
  | { kind: "cashier"; employee: Employee; device: Device };

interface AuthApi {
  state: AuthState;
  busy: boolean;
  configure: (config: SupabaseConfig) => Promise<void>;
  resetConfig: () => void;
  signInAdmin: (code: string) => Promise<void>;
  createOwner: (fullName: string, code: string) => Promise<void>;
  enterCashier: () => Promise<void>;
  changeAdminCode: (newCode: string) => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
  retry: () => void;
}

const Ctx = createContext<AuthApi | null>(null);

function employeeFrom(identity: Identity): Employee {
  return {
    id: identity.employee_id || "",
    full_name: identity.full_name || "Owner",
    role: "admin",
    active: true,
    can_collect_payments: true,
    can_discount: true,
    max_discount_pct: 100,
    must_change_password: identity.must_change_password,
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const setSafe = useCallback((next: AuthState) => {
    if (mounted.current) setState(next);
  }, []);

  const readIdentity = useCallback(async (): Promise<AuthState> => {
    const sb = supabase();
    const {
      data: { session },
    } = await sb.auth.getSession();
    if (!session) {
      const s = await sb.rpc("system_status");
      const info = (s.data || {}) as { has_admin?: boolean; shop_name?: string };
      return { kind: "landing", hasAdmin: !!info.has_admin, shopName: info.shop_name || "Shop Manager" };
    }

    const { data, error } = await sb.rpc("current_identity");
    if (error) throw error;
    const id = data as Identity;

    if (id.role === "admin" && id.employee_id) {
      const employee = employeeFrom(id);
      if (id.must_change_password) return { kind: "must_change_password", employee };
      return { kind: "admin", employee };
    }

    if (id.role === "cashier" && id.employee_id && id.device_id) {
      const { data: device } = await sb.from("devices").select("*").eq("id", id.device_id).single();
      const emp: Employee = {
        id: id.employee_id,
        full_name: id.full_name || "Cashier",
        role: "cashier",
        active: true,
        can_collect_payments: id.can_collect_payments,
        can_discount: id.can_discount,
        max_discount_pct: Number(id.max_discount_pct || 0),
      };
      return { kind: "cashier", employee: emp, device: device as Device };
    }

    if (id.device_id && id.device_status) {
      const { data: device } = await sb.from("devices").select("*").eq("id", id.device_id).single();
      if (device) {
        if (id.device_status === "revoked") return { kind: "revoked_device", device: device as Device };
        return { kind: "pending_device", device: device as Device };
      }
    }

    const s = await sb.rpc("system_status");
    const info = (s.data || {}) as { has_admin?: boolean; shop_name?: string };
    return { kind: "landing", hasAdmin: !!info.has_admin, shopName: info.shop_name || "Shop Manager" };
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function boot() {
      if (!getConfig()) {
        setSafe({ kind: "config" });
        return;
      }
      setSafe({ kind: "loading" });
      try {
        const sb = supabase();
        const status = await sb.rpc("system_status");
        if (status.error) {
          if (!cancelled) {
            const msg = status.error.message || "";
            const missing = /does not exist|schema cache|function .* not found|Could not find/i.test(msg);
            setSafe(missing ? { kind: "schema_error", message: msg } : { kind: "network_error", message: msg });
          }
          return;
        }
        const next = await readIdentity();
        if (!cancelled) setSafe(next);
      } catch (error) {
        if (!cancelled) {
          const message = error instanceof Error ? error.message : "Unable to reach the cloud database.";
          setSafe({ kind: "network_error", message });
        }
      }
    }
    void boot();
    return () => {
      cancelled = true;
    };
  }, [readIdentity, reloadKey, setSafe]);

  const configure = useCallback(async (config: SupabaseConfig) => {
    saveConfig(config);
    setSafe({ kind: "loading" });
    setReloadKey((n) => n + 1);
  }, [setSafe]);

  const resetConfig = useCallback(() => {
    clearConfig();
    if (hasBuildConfig()) setReloadKey((n) => n + 1);
    else setSafe({ kind: "config" });
  }, [setSafe]);

  const signInAdmin = useCallback(async (code: string) => {
    setBusy(true);
    try {
      const sb = supabase();
      const { error } = await sb.auth.signInWithPassword({ email: adminEmail(), password: code });
      if (error) {
        if (/invalid login|invalid credentials/i.test(error.message)) throw new Error("Incorrect administrator code.");
        throw new Error(error.message);
      }
      const next = await readIdentity();
      if (next.kind !== "admin" && next.kind !== "must_change_password") {
        await sb.auth.signOut();
        throw new Error("This account is not linked to an administrator profile.");
      }
      setSafe(next);
    } finally {
      setBusy(false);
    }
  }, [readIdentity, setSafe]);

  const createOwner = useCallback(async (fullName: string, code: string) => {
    if (!fullName.trim()) throw new Error("Enter the owner's name.");
    if (code.length < 8) throw new Error("The administrator code must be at least 8 characters. The initial setup code is tarar1234.");
    setBusy(true);
    try {
      const sb = supabase();
      const { data, error } = await sb.auth.signUp({ email: adminEmail(), password: code });
      if (error) {
        if (/already registered|already been registered|user already exists/i.test(error.message)) {
          const { error: signInError } = await sb.auth.signInWithPassword({ email: adminEmail(), password: code });
          if (signInError) throw new Error("This owner login already exists, but the setup code is incorrect. Use the existing owner code or reset it in Supabase.");
        } else {
          throw new Error(error.message);
        }
      }
      if (!data.session) {
        const { data: signedIn, error: signInError } = await sb.auth.signInWithPassword({ email: adminEmail(), password: code });
        if (signInError || !signedIn.session) {
          throw new Error("Email confirmation is enabled on this Supabase project. Disable email confirmation for the internal owner account (or create the owner user manually), then try again.");
        }
      }
      const { error: bootError } = await sb.rpc("bootstrap_admin", { p_full_name: fullName.trim() });
      if (bootError) {
        await sb.auth.signOut();
        throw new Error(bootError.message);
      }
      const next = await readIdentity();
      setSafe(next);
    } finally {
      setBusy(false);
    }
  }, [readIdentity, setSafe]);

  const enterCashier = useCallback(async () => {
    setBusy(true);
    try {
      const sb = supabase();
      let {
        data: { session },
      } = await sb.auth.getSession();
      if (!session) {
        const { data, error } = await sb.auth.signInAnonymously();
        if (error) {
          if (/anonymous/i.test(error.message)) {
            throw new Error("Enable Anonymous Sign-Ins in Supabase Authentication settings before using cashier devices.");
          }
          throw new Error(error.message);
        }
        session = data.session;
      }
      if (!session) throw new Error("Unable to create a secure device session.");
      const { error } = await sb.rpc("register_device", {
        p_device_key: deviceKey(),
        p_device_label: friendlyDeviceName(),
      });
      if (error) throw new Error(error.message);
      const next = await readIdentity();
      setSafe(next);
    } finally {
      setBusy(false);
    }
  }, [readIdentity, setSafe]);

  const changeAdminCode = useCallback(async (newCode: string) => {
    if (newCode.length < 8) throw new Error("Choose a code of at least 8 characters.");
    if (newCode === "tarar1234") throw new Error("Choose a new code; the initial setup code cannot be reused.");
    setBusy(true);
    try {
      const sb = supabase();
      const { error } = await sb.auth.updateUser({ password: newCode });
      if (error) throw new Error(error.message);
      const { error: markError } = await sb.rpc("complete_password_change");
      if (markError) throw new Error(markError.message);
      setSafe(await readIdentity());
    } finally {
      setBusy(false);
    }
  }, [readIdentity, setSafe]);

  const signOut = useCallback(async () => {
    const sb = supabase();
    await sb.auth.signOut();
    const status = await sb.rpc("system_status");
    const info = (status.data || {}) as { has_admin?: boolean; shop_name?: string };
    setSafe({ kind: "landing", hasAdmin: !!info.has_admin, shopName: info.shop_name || "Shop Manager" });
  }, [setSafe]);

  const refresh = useCallback(async () => {
    if (!getConfig()) return;
    try {
      const next = await readIdentity();
      setSafe(next);
    } catch {
      // Keep the current screen during a transient network failure; pages show their own errors.
    }
  }, [readIdentity, setSafe]);

  const retry = useCallback(() => {
    if (!loadConfig()) setSafe({ kind: "config" });
    else {
      setSafe({ kind: "loading" });
      setReloadKey((n) => n + 1);
    }
  }, [setSafe]);

  const api = useMemo<AuthApi>(
    () => ({ state, busy, configure, resetConfig, signInAdmin, createOwner, enterCashier, changeAdminCode, signOut, refresh, retry }),
    [state, busy, configure, resetConfig, signInAdmin, createOwner, enterCashier, changeAdminCode, signOut, refresh, retry]
  );

  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthApi {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("AuthProvider missing");
  return ctx;
}

export function useStaff() {
  const { state } = useAuth();
  if (state.kind === "admin") return { role: "admin" as const, employee: state.employee, device: null };
  if (state.kind === "cashier") return { role: "cashier" as const, employee: state.employee, device: state.device };
  return null;
}
