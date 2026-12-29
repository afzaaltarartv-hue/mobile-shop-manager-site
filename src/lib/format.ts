const TZ = "Asia/Karachi";

export function money(value: number | string | null | undefined, compact = false): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return "Rs 0";
  if (compact) {
    if (Math.abs(n) >= 10_000_000) return `Rs ${(n / 10_000_000).toFixed(2)} cr`;
    if (Math.abs(n) >= 100_000) return `Rs ${(n / 100_000).toFixed(2)} lac`;
    if (Math.abs(n) >= 1_000) return `Rs ${(n / 1_000).toFixed(1)}k`;
  }
  const rounded = Math.round(n);
  const hasPaisa = Math.abs(n - rounded) > 0.004;
  return `Rs ${n.toLocaleString("en-PK", hasPaisa ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 })}`;
}

export function qty(value: number | string | null | undefined): string {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n.toLocaleString("en-PK") : "0";
}

export function pct(value: number | string | null | undefined): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return "0%";
  return `${n.toFixed(1).replace(/\.0$/, "")}%`;
}

export function marginOf(selling: number, cost: number): number {
  const s = Number(selling) || 0;
  const c = Number(cost) || 0;
  return s > 0 ? ((s - c) / s) * 100 : 0;
}

export function karachiToday(base = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(base);
}

export function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function addMonths(dateStr: string, months: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDate();
  dt.setUTCDate(1);
  dt.setUTCMonth(dt.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
  dt.setUTCDate(Math.min(day, lastDay));
  return dt.toISOString().slice(0, 10);
}

export function dateRangeFor(preset: string, today = karachiToday()): { from: string; to: string; label: string } {
  const [y, m] = today.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, Number(today.slice(8, 10)))).getUTCDay(); // 0 Sunday
  const mondayOffset = dow === 0 ? -6 : 1 - dow;
  const weekStart = addDays(today, mondayOffset - 7); // Monday of the previous week
  const thisWeekStart = addDays(today, mondayOffset);
  switch (preset) {
    case "yesterday":
      return { from: addDays(today, -1), to: addDays(today, -1), label: "Yesterday" };
    case "week":
      return { from: thisWeekStart, to: today, label: "This week" };
    case "last_week":
      return { from: weekStart, to: addDays(thisWeekStart, -1), label: "Previous week" };
    case "month":
      return { from: `${y}-${String(m).padStart(2, "0")}-01`, to: today, label: "This month" };
    case "last_month": {
      const prev = addMonths(`${y}-${String(m).padStart(2, "0")}-01`, -1);
      const prevEnd = addDays(`${y}-${String(m).padStart(2, "0")}-01`, -1);
      return { from: prev, to: prevEnd, label: "Previous month" };
    }
    case "year":
      return { from: `${y}-01-01`, to: today, label: "This year" };
    case "last_year":
      return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31`, label: "Previous year" };
    case "all":
      return { from: "2000-01-01", to: today, label: "All time" };
    case "today":
    default:
      return { from: today, to: today, label: "Today" };
  }
}

export function dateShort(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return new Intl.DateTimeFormat("en-PK", { timeZone: TZ, day: "2-digit", month: "short", year: "numeric" }).format(d);
}

export function dateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return new Intl.DateTimeFormat("en-PK", {
    timeZone: TZ,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(d);
}

export function todayLong(): string {
  return new Intl.DateTimeFormat("en-PK", { timeZone: TZ, weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date());
}

export function num(value: string | number | null | undefined): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export function uid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function safeFileName(name: string): string {
  return name.replace(/[^a-z0-9_-]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase();
}

export function csvEscape(value: unknown): string {
  const s = value == null ? "" : String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function downloadBlob(content: BlobPart, filename: string, type: string): void {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function errorMessage(error: unknown): string {
  if (!error) return "Something went wrong.";
  if (typeof error === "string") return error;
  if (typeof error === "object") {
    const e = error as { message?: string; details?: string; hint?: string; code?: string };
    const msg = e.message || e.details || e.hint || "Request failed.";
    if (e.code === "23505") return "This record already exists. Duplicate submission was blocked.";
    if (e.code === "42501" || /row-level security|permission denied/i.test(msg)) return "You do not have permission to perform this action.";
    if (/Failed to fetch|NetworkError|fetch/i.test(msg)) return "Network unavailable. Check the internet connection and try again.";
    return msg;
  }
  return "Something went wrong.";
}
