import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export interface SupabaseConfig {
  url: string;
  anonKey: string;
  adminEmail: string;
}

const KEY = "msm.supabase.config.v1";
let client: SupabaseClient | null = null;
let clientSignature = "";

// Built-in cloud connection for this shop. The publishable/anon key is designed to
// ship in browser code; every table is protected by Row Level Security.
const DEFAULT_CLOUD: SupabaseConfig = {
  url: "https://qtenxkwiftqqotweijlb.supabase.co",
  anonKey: "sb_publishable_GtHF-KktY2Mk4ol-FRqRTQ_JIIOrEkq",
  adminEmail: "owner@shop.local",
};

function envConfig(): SupabaseConfig {
  const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
  const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim();
  return {
    url: url || DEFAULT_CLOUD.url,
    anonKey: anonKey || DEFAULT_CLOUD.anonKey,
    adminEmail: ((import.meta.env.VITE_ADMIN_EMAIL as string | undefined)?.trim() || DEFAULT_CLOUD.adminEmail),
  };
}

export function defaultConfig(): SupabaseConfig {
  return envConfig();
}

export function loadConfig(): SupabaseConfig | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SupabaseConfig;
      if (parsed.url && parsed.anonKey) {
        parsed.adminEmail = parsed.adminEmail || "owner@shop.local";
        return parsed;
      }
    }
  } catch {
    // Ignore malformed local configuration and fall back to build-time settings.
  }
  return envConfig();
}

export function saveConfig(config: SupabaseConfig): void {
  const clean: SupabaseConfig = {
    url: config.url.trim().replace(/\/+$/, ""),
    anonKey: config.anonKey.trim(),
    adminEmail: (config.adminEmail || "owner@shop.local").trim().toLowerCase(),
  };
  if (!/^https:\/\/[a-z0-9.-]+\.supabase\.co$/i.test(clean.url)) {
    throw new Error("Enter the HTTPS Supabase project URL, for example https://your-project.supabase.co.");
  }
  if (clean.anonKey.length < 20) throw new Error("Enter the Supabase anon/publishable key.");
  localStorage.setItem(KEY, JSON.stringify(clean));
  localConfig = clean;
  client = null;
  clientSignature = "";
}

let localConfig: SupabaseConfig | null = loadConfig();

export function getConfig(): SupabaseConfig | null {
  return localConfig;
}

export function clearConfig(): void {
  localStorage.removeItem(KEY);
  localConfig = null;
  client = null;
  clientSignature = "";
}

export function hasBuildConfig(): boolean {
  return envConfig() !== null;
}

export function supabase(): SupabaseClient {
  if (!localConfig) throw new Error("Cloud connection is not configured.");
  const sig = `${localConfig.url}|${localConfig.anonKey}`;
  if (!client || clientSignature !== sig) {
    client = createClient(localConfig.url, localConfig.anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        storageKey: "msm.auth.session",
      },
      realtime: { params: { eventsPerSecond: 5 } },
    });
    clientSignature = sig;
  }
  return client;
}

export function adminEmail(): string {
  return localConfig?.adminEmail || "owner@shop.local";
}

export function deviceKey(): string {
  const KEY_DEVICE = "msm.device.key.v1";
  let key = localStorage.getItem(KEY_DEVICE);
  if (!key) {
    key = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    localStorage.setItem(KEY_DEVICE, key);
  }
  return key;
}

export function friendlyDeviceName(): string {
  const ua = navigator.userAgent || "";
  const platform = /iPhone/i.test(ua)
    ? "iPhone"
    : /iPad/i.test(ua)
      ? "iPad"
      : /Android/i.test(ua)
        ? "Android"
        : /Mac/i.test(ua)
          ? "Mac"
          : /Windows/i.test(ua)
            ? "Windows"
            : "Device";
  const browser = /Edg\//i.test(ua) ? "Edge" : /CriOS|Chrome/i.test(ua) ? "Chrome" : /FxiOS/i.test(ua) ? "Firefox" : /Safari/i.test(ua) ? "Safari" : "Browser";
  return `${platform} · ${browser}`;
}
