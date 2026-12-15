import { useEffect, useState } from "react";

export type Role = "admin" | "officer" | "uploader";
export type User = { id: number; name: string; username: string; role: Role; is_active: boolean; telegram_linked: boolean; email: string | null };
export type Company = { id: number; name: string };
export type CompanyRow = Company & { contact_count: number };
export type ContactBrief = {
  id: number; name: string; designation: string; company: Company; status: string; closed_outcome: string | null;
};
export type Contact = ContactBrief & {
  profile_url: string | null; offline_note: string | null; updated_at: string; search_url: string; search_name_url: string; google_url: string;
  duplicate_of: (ContactBrief & { created_at: string; uploads: UploadBrief[] }) | null; suggested_company: Company | null;
  follow_up_on: string | null; next_reminder_on: string | null; auto_close_on: string | null;
  nudge_count: number; stale: boolean; status_changed_at: string;
};
export type Interaction = { id: number; direction: "sent" | "received"; text: string; occurred_at: string; logged_by_name: string };
export type History = { from_status: string | null; to_status: string; changed_at: string; changed_by_name: string | null };
export type UploadBrief = {
  id: number; uploaded_by_name: string; source: string; extraction_status: "pending" | "done" | "failed";
  error: string | null; unclear: boolean; created_at: string;
};
export type Upload = UploadBrief & { contacts: ContactBrief[] };
export type ContactDetail = Contact & {
  interactions: Interaction[]; history: History[]; uploads: UploadBrief[]; uploaded_by: string[];
};
export type Suggestion = { kind: "hold" | "reopen"; contacts: ContactBrief[] };
export type StatusResult = ContactDetail & { suggestion: Suggestion | null };

export class ApiError extends Error {
  constructor(message: string, public status: number, public body: any) { super(message); }
}

export let onUnauthorized = () => {};
export const setOnUnauthorized = (fn: () => void) => { onUnauthorized = fn; };

// Which signed-in account this tab uses (several can be signed in in one browser). sessionStorage is per tab.
const TAB_KEY = "account";
export function setTabAccount(id: number | null) {
  try { id === null ? sessionStorage.removeItem(TAB_KEY) : sessionStorage.setItem(TAB_KEY, String(id)); } catch { /* private mode */ }
}
export function tabHeaders(): Record<string, string> {
  try { const id = sessionStorage.getItem(TAB_KEY); return id ? { "X-Session-User": id } : {}; } catch { return {}; }
}

// App shows a "can't reach the server" banner on this event, so no page is left blank without a word.
const serverTrouble = (down: boolean) => dispatchEvent(new CustomEvent("server-trouble", { detail: down }));

// True while useLive's timer is calling a page's load(); those requests tell the server not to count them as
// activity, so an open but untouched tab still gets logged out after 30 minutes.
let background = false;

export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch("/api" + path, {
      method,
      headers: { ...tabHeaders(), ...(background ? { "X-Background": "1" } : {}),
                 ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    serverTrouble(true);
    throw new ApiError("Can't reach the server", 0, null);
  }
  serverTrouble(res.status >= 500);
  const data = await res.json().catch(() => null);
  // App shows a short "Saved" note after any change (not for logins, plain reads or marking notices read).
  if (res.ok && method !== "GET" && !/^\/(auth|notifications)/.test(path)) dispatchEvent(new Event("saved"));
  if (!res.ok) {
    if (res.status === 401 && path !== "/auth/login") onUnauthorized();
    const detail = data?.detail;
    throw new ApiError(typeof detail === "string" ? detail : "Something went wrong", res.status, data);
  }
  return data as T;
}

/** What each page last showed, so coming back shows it at once while it asks again, rather than emptying and filling.
 *  In memory only, and forgotten when the account changes (forgetKept). */
const kept = new Map<string, unknown>();
export const forgetKept = () => kept.clear();
export function useKept<T>(key: string): [T | null, (v: T) => void] {
  const [, redraw] = useState(0);
  // An answer that arrives late for an old key (another month, say) is put away under it, never shown under the new.
  return [(kept.get(key) as T) ?? null, v => { kept.set(key, v); redraw(n => n + 1); }];
}

/** useState that survives leaving the page and coming back in this tab (e.g. Contacts filters). */
export function useStored<T>(key: string, initial: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try { const s = sessionStorage.getItem(key); return s === null ? initial : JSON.parse(s); } catch { return initial; }
  });
  const set = (v: T) => { setValue(v); try { sessionStorage.setItem(key, JSON.stringify(v)); } catch { /* private mode */ } };
  return [value, set];
}

/** One bar of a dashboard/report chart; Contacts lists the people it counts. Dates: IST, both included. */
export type ChartSection = { kind: "status" | "reached" | "outcome" | "added"; key: string; start?: string; end?: string; label: string };
export function openSection(section: ChartSection) {
  const filters: [string, unknown][] = [["contacts.q", ""], ["contacts.status", ""], ["contacts.company", ""],
    ["contacts.stale", false], ["contacts.section", section]];
  try { for (const [k, v] of filters) sessionStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ }
  go("/contacts");
}

/** The list a contact was opened from (Today, Contacts, a company), so its page can offer Back and Next. */
export type OpenedFrom = { label: string; back: string; ids: number[] };
export function rememberList(from: OpenedFrom) {
  try { sessionStorage.setItem("openedFrom", JSON.stringify(from)); } catch { /* private mode */ }
}
export function openedFrom(): OpenedFrom | null {
  try { return JSON.parse(sessionStorage.getItem("openedFrom") ?? "null"); } catch { return null; }
}

/** "just now", "5 min ago", "3 hours ago", "yesterday", "4 days ago", then the date. */
export function ago(iso: string) {
  const mins = Math.floor((Date.now() - Date.parse(iso)) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return days === 1 ? "yesterday" : `${days} days ago`;
  return new Date(iso).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium" });
}

/** Built for Cloudflare Pages (VITE_RELAY=1): every request goes to Shavak through Drive and takes seconds, so
 *  pages refresh less often (relay/relay.mjs). */
export const RELAYED = !!import.meta.env.VITE_RELAY;
const LIVE_MS = RELAYED ? 60000 : 15000;

/** Runs load() now (unless now=false) and again every 15 s while the tab is visible, and when the tab is shown
 *  again, so changes made by other people appear without reloading.
 *  ponytail: polling; switch to server-sent events if updates must be instant or there are many more users. */
export function useLive(load: () => unknown, deps: unknown[], now = true) {
  useEffect(() => {
    if (now) load();
    const tick = () => {
      if (document.hidden) return;
      background = true;
      try { load(); } finally { background = false; } // load() starts its fetches synchronously
    };
    const t = setInterval(tick, LIVE_MS);
    document.addEventListener("visibilitychange", tick);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", tick); };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
}

/** "2026-01-05" (a plain date) -> "5 Jan 2026" */
export const fmtDay = (day: string) =>
  new Date(day + "T00:00:00").toLocaleDateString("en-IN", { dateStyle: "medium" });

export const todayIST = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/** Why this contact is due on Today, and what to do about it, in plain words (SPEC §6). */
export function reminderReason(c: Contact): [string, string] {
  if (c.follow_up_on) return ["Your own date has come", "You asked to be reminded about them"];
  if (c.nudge_count === 0) return ["No reply 5 days after your message", "Nudge them on LinkedIn, then tap Nudged"];
  return ["Still no reply 10 days after your nudge", "Nudge once more, then tap Nudged"];
}

export const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });

// Same lists as backend/app/models.py (SPEC §5).
export const STATUSES = ["New", "Request sent", "Connected", "Messaged", "Replied", "Moved offline", "On hold", "Closed"];
export const OUTCOMES = ["Drive happened", "Hired", "Not hiring", "No response", "Wrong person",
  "Company engaged via another contact"];
export const go = (path: string) => { location.hash = path; };

// The Android app (android/) can't save blob: links or print a WebView itself, so it lends a hand.
declare global { interface Window { Android?: {
  saveCsv(name: string, text: string): void; print(): void; takeShared?(): string; setAppKey?(key: string, after: number): void;
} } }
export function saveCsv(name: string, text: string) {
  if (window.Android) return window.Android.saveCsv(name, text);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\uFEFF" + text], { type: "text/csv" }));  // BOM so Excel reads names, ₹ etc. as UTF-8
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}
// Screenshots shared to the app from the gallery (taken once; empty in a browser or an older app).
export function takeShared(): File[] {
  const list: { name: string; type: string; data: string }[] = JSON.parse(window.Android?.takeShared?.() ?? "[]");
  return list.map(f => new File([Uint8Array.from(atob(f.data), c => c.charCodeAt(0))], f.name, { type: f.type }));
}
export const printPage = () => window.Android ? window.Android.print() : print();
