import { useEffect, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "./supabase";

export function useOnline(): boolean {
  const [online, setOnline] = useState<boolean>(typeof navigator === "undefined" ? true : navigator.onLine);
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);
  return online;
}

export function notifyRefresh(): void {
  window.dispatchEvent(new CustomEvent("msm:refresh"));
}

/** Increments whenever a relevant realtime row changes or the window regains focus. */
export function useRefreshTick(tables: string[] = []): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick((n) => n + 1);
    const onVisible = () => {
      if (document.visibilityState === "visible") bump();
    };
    window.addEventListener("msm:refresh", bump);
    window.addEventListener("focus", bump);
    document.addEventListener("visibilitychange", onVisible);
    let channel: RealtimeChannel | null = null;
    if (tables.length) {
      try {
        const sb = supabase();
        channel = sb.channel(`live-${tables.join("-")}-${Math.random().toString(36).slice(2, 8)}`);
        for (const table of tables) {
          channel = channel.on("postgres_changes", { event: "*", schema: "public", table }, bump);
        }
        channel.subscribe();
      } catch {
        channel = null;
      }
    }
    return () => {
      window.removeEventListener("msm:refresh", bump);
      window.removeEventListener("focus", bump);
      document.removeEventListener("visibilitychange", onVisible);
      if (channel) {
        try {
          void supabase().removeChannel(channel);
        } catch {
          // Ignore channel cleanup errors during sign-out.
        }
      }
    };
  }, [tables.join(",")]);
  return tick;
}

export function useGlobalRealtime(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    let channel: RealtimeChannel | null = null;
    try {
      const sb = supabase();
      channel = sb.channel(`shop-sync-${Math.random().toString(36).slice(2, 8)}`);
      const tables = [
        "products",
        "product_stock",
        "categories",
        "brands",
        "sales",
        "payments",
        "customer_accounts",
        "installments",
        "customers",
        "vendors",
        "purchases",
        "expenses",
        "devices",
        "employees",
        "shop_settings",
      ];
      for (const table of tables) {
        channel = channel.on("postgres_changes", { event: "*", schema: "public", table }, notifyRefresh);
      }
      channel.subscribe();
    } catch {
      channel = null;
    }
    return () => {
      if (channel) {
        try {
          void supabase().removeChannel(channel);
        } catch {
          // Ignore channel cleanup errors during sign-out.
        }
      }
    };
  }, [enabled]);
}

export function useDebounced<T>(value: T, delay = 250): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(t);
  }, [value, delay]);
  return debounced;
}
