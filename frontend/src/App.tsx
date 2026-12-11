import { useEffect, useState } from "react";
import { api, useLive, setOnUnauthorized, setTabAccount, tabHeaders, type User } from "./api";
import { Contacts } from "./Contacts";
import { ContactPage } from "./ContactPage";
import { Companies, CompanyPage } from "./Companies";
import { Admin } from "./Admin";
import { UploadPage, UploadsPage } from "./Uploads";
import { Today } from "./Today";
import { Dashboard } from "./Dashboard";
import { Report } from "./Report";
import { Bell } from "./Bell";

const IDLE_MS = 30 * 60 * 1000; // same 30 minutes as IDLE_MINUTES in backend/app/services/users.py

// Hash routing (#/contacts/3): no router dependency, no server fallback config.
function useRoute() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return hash.replace(/^#\/?/, "").split("/");
}


export default function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const signIn = (u: User) => { setTabAccount(u.id); setUser(u); };
  const [section, id] = useRoute();
  const [trouble, setTrouble] = useState(false); // server unreachable or erroring
  const [todayCount, setTodayCount] = useState(0);
  // Brief "Saved" note after any change (api() fires "saved").
  const [saved, setSaved] = useState(0);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const on = () => { setSaved(n => n + 1); clearTimeout(timer); timer = setTimeout(() => setSaved(0), 1800); };
    addEventListener("saved", on);
    return () => { removeEventListener("saved", on); clearTimeout(timer); };
  }, []);

  useEffect(() => {
    setOnUnauthorized(() => setUser(null));
    const onTrouble = (e: Event) => setTrouble((e as CustomEvent<boolean>).detail);
    addEventListener("server-trouble", onTrouble);
    // A brand-new tab hasn't picked an account yet, so it always starts at the login page; that's how a second
    // person signs in in another tab of the same browser. Reloading a tab keeps its account (sessionStorage).
    if (!tabHeaders()["X-Session-User"]) setUser(null);
    else api<User>("/auth/me").then(signIn, e => setUser(e.status === 0 || e.status >= 500 ? undefined : null));
    return () => removeEventListener("server-trouble", onTrouble);
  }, []);

  // Number next to "Today" in the menu; refreshed when the page changes and every 15 s.
  const isStaff = !!user && user.role !== "uploader";
  useLive(() => {
    if (isStaff) api<{ due: unknown[]; your_move: unknown[]; new: unknown[] }>("/today")
      .then(t => setTodayCount(t.due.length + t.your_move.length + t.new.length), () => {});
  }, [isStaff, section, id]);

  // Log out after 30 minutes without mouse, keyboard or touch activity (the server's login also lapses after
  // 30 idle minutes; this makes the page show it right away instead of on the next click).
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    if (!user) return;
    let last = Date.now();
    const active = () => { last = Date.now(); };
    const events = ["mousemove", "mousedown", "keydown", "scroll", "touchstart"];
    events.forEach(e => addEventListener(e, active, { passive: true }));
    const timer = setInterval(async () => {
      if (Date.now() - last < IDLE_MS) return;
      await api("/auth/logout", "POST").catch(() => {});
      setTabAccount(null); setUser(null); setTimedOut(true);
    }, 15000);
    return () => { clearInterval(timer); events.forEach(e => removeEventListener(e, active)); };
  }, [user]);

  // In the Android app, the officer's phone gets notifications too: hand the app its key (it checks every 15 min).
  useEffect(() => {
    if (user?.role === "officer" && window.Android?.setAppKey)
      api<{ key: string; after: number }>("/notifications/app-key", "POST").then(r => window.Android?.setAppKey?.(r.key, r.after)).catch(() => {});
  }, [user]);

  const banner = trouble && (
    <div className="sticky top-0 z-50 flex flex-wrap items-center justify-center gap-3 bg-amber-100 px-4 py-2 text-sm text-amber-900">
      Can't reach the server right now. Your last changes may not be saved.
      <button className="font-semibold underline" onClick={() => location.reload()}>Try again</button>
    </div>
  );

  if (user === undefined) return banner || null;
  if (!user) return <Login onLogin={u => { setTimedOut(false); signIn(u); }}
    notice={timedOut ? "You were logged out after 30 minutes without activity." : ""} />;

  const staff = user.role !== "uploader";
  const groups: [string, [string, string][]][] = staff
    ? [["Daily work", [["today", "Today"], ["contacts", "Contacts"], ["companies", "Companies"]]],
       ["Screenshots", [["upload", "Upload"], ["uploads", "Uploads"]]],
       ["Reports", [["dashboard", "Dashboard"], ["report", "Report for HoD"]]]]
    : [["Overview", [["dashboard", "Dashboard"], ["contacts", "Contacts"], ["companies", "Companies"]]],
       ["Screenshots", [["upload", "Upload"], ["uploads", "My uploads"]]]];
  if (user.role === "admin") groups.push(["Settings", [["admin", "Users"]]]);
  const current = section || (staff ? "today" : "upload");

  // Title + one plain sentence for each top-level page (detail pages have their own heading).
  const titles: Record<string, [string, string]> = {
    today: ["Today", "What needs doing: follow-ups due, people waiting on you, and new contacts."],
    contacts: ["Contacts", "Everyone being reached out to. Click a name to open it."],
    companies: ["Companies", "Each company and how many of its people are in the tracker."],
    upload: ["Upload screenshots", "Send LinkedIn screenshots. The people in them are added automatically."],
    uploads: staff ? ["Uploads", "Every screenshot sent in, and who was added from it."]
                   : ["My uploads", "Screenshots you sent, and where each person is now."],
    dashboard: ["Dashboard", "How outreach is going, overall or month by month."],
    report: ["Report for HoD", "Figures and new contacts for any dates. Print it, save it as PDF, or download it for Excel."],
    admin: ["Users", "Who can log in and what they can do."],
  };
  const header = id ? null : titles[current];

  let page;
  if (current === "upload") page = <UploadPage staff={staff} />;
  else if (current === "uploads") page = <UploadsPage staff={staff} />;
  else if (current === "dashboard") page = <Dashboard />;
  // Contacts and companies: everyone can look; only the officer/admin can change anything.
  else if (current === "contacts" && id) page = <ContactPage key={id} id={Number(id)} readOnly={!staff} />;
  else if (current === "contacts") page = <Contacts readOnly={!staff} />;
  else if (current === "companies" && id) page = <CompanyPage id={Number(id)} />;
  else if (current === "companies") page = <Companies />;
  else if (!staff) page = <div className="card">Page not found.</div>;
  else if (current === "today") page = <Today />;
  else if (current === "report") page = <Report />;
  else if (current === "admin" && user.role === "admin") page = <Admin />;
  else page = <div className="card">Page not found.</div>;

  // Signs out this tab's account only; other accounts signed in in this browser stay signed in.
  // Logging out on purpose also stops the phone's notifications (timing out after 30 idle minutes doesn't).
  const logout = async () => {
    await api("/auth/logout", "POST").catch(() => {});
    if (user.role === "officer") window.Android?.setAppKey?.("", 0);
    setTabAccount(null); setUser(null);
  };
  const roleLabel = { admin: "Admin", officer: "Placement officer", uploader: "Uploader" }[user.role];
  const navLink = ([key, label]: [string, string], mobile = false) => {
    const active = current === key;
    return (
      <a key={key} href={`#/${key}`} aria-current={active ? "page" : undefined}
        className={mobile
          ? `rounded-full px-3 py-1.5 text-sm ${active ? "bg-white font-semibold text-violet-900" : "text-violet-100"}`
          : `block rounded-lg border-l-4 px-3 py-2 text-sm ${active
              ? "border-pink-400 bg-white/15 font-semibold text-white"
              : "border-transparent text-violet-100 hover:bg-white/10 hover:text-white"}`}>
        {label}
        {key === "today" && todayCount > 0 &&
          <span className="ml-2 rounded-full bg-pink-500 px-2 py-0.5 text-xs font-semibold text-white">{todayCount}</span>}
      </a>
    );
  };

  return (
    <>{banner}
    {saved > 0 && (
      <div role="status" className="fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-full bg-violet-950 px-4 py-2 text-sm font-medium text-white shadow-lg">
        Saved ✓
      </div>
    )}
    <div className="min-h-screen md:flex">
      {/* Desktop: sidebar */}
      <aside className="hidden print:hidden! w-60 shrink-0 flex-col bg-linear-to-b from-violet-950 via-violet-900 to-fuchsia-900 text-violet-50 md:flex md:sticky md:top-0 md:z-40 md:h-screen">
        <Brand />
        <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
          {groups.map(([title, links]) => (
            <div key={title}>
              <div className="mb-1 px-3 text-xs font-semibold uppercase tracking-wider text-violet-300/80">{title}</div>
              <div className="space-y-0.5">{links.map(l => navLink(l))}</div>
            </div>
          ))}
        </nav>
        <div className="border-t border-white/15 p-4 text-sm">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div>
              <div className="font-semibold text-white">{user.name}</div>
              <div className="text-violet-300">{roleLabel}</div>
            </div>
            {user.role === "officer" && <Bell side />}
          </div>
          <button className="w-full rounded-lg border border-white/25 px-3 py-1.5 text-violet-100 hover:bg-white/10" onClick={logout}>
            Log out
          </button>
        </div>
      </aside>

      {/* Phones: top bar + sideways-scrolling menu */}
      <div className="bg-linear-to-r from-violet-950 via-violet-900 to-fuchsia-900 text-violet-50 md:hidden print:hidden">
        <div className="flex items-center justify-between px-4 pt-3">
          <Brand compact />
          <div className="flex items-center gap-2">
            {user.role === "officer" && <Bell />}
            <button className="rounded-lg border border-white/25 px-3 py-1 text-sm text-violet-100" onClick={logout}>Log out</button>
          </div>
        </div>
        <nav className="flex gap-1 overflow-x-auto whitespace-nowrap px-3 py-3">
          {groups.flatMap(([, links]) => links).map(l => navLink(l, true))}
        </nav>
      </div>

      <main className="min-w-0 flex-1 px-4 py-5 sm:px-6 md:px-8 md:py-8">
        <div className="mx-auto max-w-6xl">
          {header && (
            <div className="mb-6">
              <h1 className="text-2xl font-bold tracking-tight text-violet-950">{header[0]}</h1>
              <p className="mt-1 text-sm text-zinc-500">{header[1]}</p>
            </div>
          )}
          {page}
        </div>
      </main>
    </div>
    </>
  );
}

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`flex items-center gap-3 ${compact ? "" : "px-5 pb-2 pt-6"}`}>
      <div className="grid h-9 w-9 place-items-center rounded-lg bg-linear-to-br from-pink-500 to-violet-600 text-sm font-extrabold text-white">OT</div>
      <div className="leading-tight">
        <div className="font-bold text-white">Outreach Tracker</div>
        {!compact && <div className="text-xs text-violet-300">C-DAC Mumbai · Placements</div>}
      </div>
    </div>
  );
}

function Login({ onLogin, notice }: { onLogin: (u: User) => void; notice: string }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try { onLogin(await api<User>("/auth/login", "POST", { username, password })); }
    catch (err: any) { setError(err.message); }
  };
  return (
    <div className="grid min-h-screen place-items-center bg-linear-to-br from-violet-950 via-violet-900 to-fuchsia-900 px-4">
    <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-6 shadow-xl sm:p-8">
      <div className="flex items-center gap-3">
        <div className="grid h-10 w-10 place-items-center rounded-lg bg-linear-to-br from-pink-500 to-violet-600 font-extrabold text-white">OT</div>
        <div>
          <h1 className="text-lg font-bold">Outreach Tracker</h1>
          <p className="text-xs text-zinc-500">C-DAC Mumbai · PGCP-AI placements</p>
        </div>
      </div>
      <label className="block text-sm font-medium text-zinc-700">Username
        <input className="input" value={username} onChange={e => setUsername(e.target.value)} autoFocus autoComplete="username" />
      </label>
      <label className="block text-sm font-medium text-zinc-700">Password
        <input className="input" type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" />
      </label>
      {notice && !error && <p className="rounded-lg bg-amber-50 p-2.5 text-sm text-amber-900">{notice}</p>}
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button className="btn w-full">Log in</button>
    </form>
    </div>
  );
}
