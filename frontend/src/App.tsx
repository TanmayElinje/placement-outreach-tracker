import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { api, forgetKept, useLive, setOnUnauthorized, setTabAccount, tabHeaders, type User } from "./api";
import { Contacts } from "./Contacts";
import { ContactPage } from "./ContactPage";
import { Companies, CompanyPage } from "./Companies";
import { Admin } from "./Admin";
import { UploadPage, UploadsPage } from "./Uploads";
import { Today } from "./Today";
import { Dashboard } from "./Dashboard";
import { Report } from "./Report";
import { Bell } from "./Bell";
import { Backdrop, Icon, Mark, Postmark, type IconName } from "./Art";
import { Messages } from "./ask";
import { smoothly } from "./smooth";
import { useDark } from "./theme";
import { Tooltip } from "./Tooltip";

const IDLE_MS = 30 * 60 * 1000; // same 30 minutes as IDLE_MINUTES in backend/app/services/users.py

// The order of the menu: a page comes in from the side it lies on.
const ORDER = ["dashboard", "today", "contacts", "companies", "upload", "uploads", "report", "admin"];
const parse = (hash: string) => hash.replace(/^#\/?/, "").split("/");

// Hash routing (#/contacts/3): no router dependency, no server fallback config.
function useRoute() {
  const [hash, setHash] = useState(location.hash);
  const shown = useRef(hash);
  useEffect(() => {
    const scrolled: Record<string, number> = {}; // where each list was, for coming back to it from one of its people
    const on = () => {
      const [from, to] = [shown.current, location.hash];
      if (from === to) return;
      shown.current = to;
      scrolled[from] = scrollY;
      const [[a, inA], [b, inB]] = [parse(from), parse(to)];
      const side = inB ? "right" : inA ? "left" : ORDER.indexOf(b) >= ORDER.indexOf(a) ? "bottom" : "top";
      smoothly(side, () => {
        flushSync(() => setHash(to));
        scrollTo(0, inA && !inB ? scrolled[to] ?? 0 : 0);
      }, 40);
    };
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  // Straight there, with no page sliding in (after logging in).
  const jump = (to: string) => { history.replaceState(null, "", to); shown.current = to; setHash(to); };
  return [parse(hash), jump] as const;
}

export default function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const signIn = (u: User) => { forgetKept(); setTabAccount(u.id); setUser(u); };
  const [[section, id], jump] = useRoute();
  const [trouble, setTrouble] = useState(false); // server unreachable or erroring
  const [todayCount, setTodayCount] = useState(0);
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
    <div role="alert" className="sticky top-0 z-50 flex flex-wrap items-center justify-center gap-3 bg-amber-100 px-4 py-2 text-sm text-amber-900 print:hidden">
      Can't reach the server right now. Your last changes may not be saved.
      <button className="cursor-pointer font-semibold underline" onClick={() => location.reload()}>Try again</button>
    </div>
  );

  if (user === undefined) return banner || null;
  if (!user) return <><Tooltip /><Backdrop /><Login onLogin={u => {
    // Every login opens on the Dashboard, except when the Android app is holding shared screenshots: it asks for
    // "#upload" (MainActivity.kt; our own links are "#/upload"), and they wait there.
    if (location.hash !== "#upload") jump("#/dashboard");
    setTimedOut(false); signIn(u);
  }}
    notice={timedOut ? "You were logged out after 30 minutes without activity." : ""} /></>;

  const staff = user.role !== "uploader";
  const groups: [string, [string, string][]][] = staff
    ? [["Overview", [["dashboard", "Dashboard"], ["today", "Today"]]],
       ["People", [["contacts", "Contacts"], ["companies", "Companies"]]],
       ["Screenshots", [["upload", "Upload"], ["uploads", "Screenshots"]]],
       ["Reports", [["report", "Report for HoD"]]]]
    : [["Overview", [["dashboard", "Dashboard"], ["contacts", "Contacts"], ["companies", "Companies"]]],
       ["Screenshots", [["upload", "Upload"], ["uploads", "My screenshots"]]]];
  if (user.role === "admin") groups.push(["Settings", [["admin", "Users"]]]);
  const current = section || "dashboard";

  // Title + one plain sentence for each top-level page (detail pages have their own heading).
  const titles: Record<string, [string, string]> = {
    today: ["Today", "What needs doing: follow-ups due, people waiting on you, and new contacts."],
    contacts: ["Contacts", "Everyone being reached out to. Click a name to open it."],
    companies: ["Companies", "Each company and how many of its people are in the tracker."],
    upload: ["Upload screenshots", "Send LinkedIn screenshots. The people in them are added automatically."],
    uploads: staff ? ["Screenshots", "Every screenshot sent in, and who was added from it."]
                   : ["My screenshots", "Screenshots you sent, and where each person is now."],
    dashboard: ["Dashboard", "How outreach is going, overall or month by month."],
    report: ["Report for HoD", "The month's outreach on a page or two. Print it, save it as PDF, or download it for Excel."],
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
  else if (!staff) page = <p className="empty">Page not found.</p>;
  else if (current === "today") page = <Today />;
  else if (current === "report") page = <Report />;
  else if (current === "admin" && user.role === "admin") page = <Admin />;
  else page = <p className="empty">Page not found.</p>;

  // Signs out this tab's account only; other accounts signed in in this browser stay signed in.
  // Logging out on purpose also stops the phone's notifications (timing out after 30 idle minutes doesn't).
  const logout = async () => {
    await api("/auth/logout", "POST").catch(() => {});
    if (user.role === "officer") window.Android?.setAppKey?.("", 0);
    setTabAccount(null); setUser(null);
  };
  const roleLabel = { admin: "Admin", officer: "Placement officer", uploader: "Uploader" }[user.role];
  const links = groups.flatMap(([, l]) => l);

  return (
    <>{banner}
    <Tooltip />
    <Backdrop />
    <Messages />
    <div className="min-h-screen md:flex">
      <Rail groups={groups} current={current} todayCount={todayCount} user={user} roleLabel={roleLabel} logout={logout} />
      <PhoneBars links={links} current={current} todayCount={todayCount} user={user} roleLabel={roleLabel} logout={logout} />
      <main className="min-w-0 flex-1 px-[max(1rem,env(safe-area-inset-left))] pt-6 pb-28 sm:px-6 md:px-10 md:py-10 print:p-0">
        <div className="mx-auto max-w-6xl">
          {header && (
            <div className="mb-6 md:mb-8 print:hidden">
              <h1 className="text-3xl leading-tight md:text-4xl">{header[0]}</h1>
              <p className="mt-1.5 max-w-2xl text-sm text-slate-500">{header[1]}</p>
            </div>
          )}
          {page}
        </div>
      </main>
    </div>
    </>
  );
}

type Menu = { current: string; todayCount: number; user: User; roleLabel: string; logout: () => void };
const Waits = ({ n, className = "" }: { n: number; className?: string }) =>
  n > 0 ? <span className={`rounded-full bg-pink-600 px-1.5 text-center text-xs leading-5 font-semibold text-white tabular-nums ${className}`}>{n > 99 ? "99+" : n}</span> : null;

/** The words beside the icons: there only while the menu is out. */
const REVEAL = "whitespace-nowrap opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-has-focus-visible:opacity-100 group-has-[[role=dialog]]:opacity-100 in-data-[menu=out]:opacity-100";
const ROW = "relative flex h-10 w-full cursor-pointer items-center gap-4 rounded-lg px-3.5 text-left text-sm transition-colors duration-150";

/** Computers: a slim strip of icons that comes out over the page while the mouse is on it, so the work beside it
 *  never shifts. It stays out for the keyboard, and while the notifications opened from it are open. */
function Rail({ groups, current, todayCount, user, roleLabel, logout }: Menu & { groups: [string, [string, string][]][] }) {
  const [dark, turn] = useDark();
  const quiet = `${ROW} text-accent-200 hover:bg-white/10 hover:text-white`;
  return (
    <>
      <div className="hidden w-16 shrink-0 md:block print:hidden" aria-hidden="true" />
      <aside className="menu group fixed inset-y-0 left-0 z-40 hidden w-16 flex-col overflow-hidden text-accent-100 transition-[width,box-shadow] duration-200 ease-out hover:w-60 hover:shadow-2xl has-focus-visible:w-60 has-[[role=dialog]]:w-60 in-data-[menu=out]:w-60 md:flex print:hidden">
        {/* The glass is a pane of its own: on the menu itself its blur would shut the notifications inside. */}
        <span className="absolute inset-0 bg-accent-950/95 backdrop-blur-xl" />
        <a href="#/" className="relative flex h-20 shrink-0 items-center gap-3.5 px-4 text-white short:h-16" aria-label="Outreach Tracker, first page">
          <Mark className="size-8 shrink-0" />
          <span className={`leading-tight ${REVEAL}`}>
            <span className="block font-display text-base font-medium">Outreach Tracker</span>
            <span className="block text-xs text-accent-300">C-DAC Mumbai · Placements</span>
          </span>
        </a>
        <nav className="relative flex-1 space-y-4 overflow-x-hidden overflow-y-auto px-2 short:space-y-2">
          {groups.map(([title, links]) => (
            <div key={title} role="group" aria-label={title} className="space-y-0.5 border-t border-white/10 pt-4 first:border-0 first:pt-0 short:pt-2">
              {links.map(([key, label]) => (
                <a key={key} href={`#/${key}`} aria-current={current === key ? "page" : undefined}
                  className={`${ROW} ${current === key
                    ? "bg-white/14 font-medium text-white before:absolute before:inset-y-2.5 before:left-0 before:w-1 before:rounded-full before:bg-amber-400"
                    : "text-accent-200 hover:bg-white/10 hover:text-white"}`}>
                  <Icon name={key as IconName} />
                  <span className={`flex-1 ${REVEAL}`}>{label}</span>
                  {key === "today" && <Waits n={todayCount} className={REVEAL} />}
                  {key === "today" && todayCount > 0 &&
                    <span className="absolute top-2 left-7 size-2 rounded-full bg-pink-500 transition-opacity group-hover:opacity-0" />}
                </a>
              ))}
            </div>
          ))}
        </nav>
        <div className="relative space-y-0.5 border-t border-white/10 px-2 py-3">
          {user.role === "officer" && <Bell row={quiet} reveal={REVEAL} />}
          <button className={quiet} onClick={turn}><Icon name={dark ? "sun" : "moon"} /><span className={REVEAL}>{dark ? "Light mode" : "Dark mode"}</span></button>
          <button className={quiet} onClick={logout}><Icon name="logout" /><span className={REVEAL}>Log out</span></button>
          <div className={`px-3.5 pt-2 text-xs text-accent-300 ${REVEAL}`}>
            <span className="block truncate text-sm font-medium text-white">{user.name}</span>{roleLabel}
          </div>
        </div>
      </aside>
    </>
  );
}

/** Phones: the name on top, the pages used most under the thumb, and the rest behind More. */
function PhoneBars({ links, current, todayCount, user, roleLabel, logout }: Menu & { links: [string, string][] }) {
  const [dark, turn] = useDark();
  const [more, setMore] = useState(false);
  useEffect(() => setMore(false), [current]);
  const first = ["dashboard", "today", "contacts", "upload", "uploads"].filter(k => links.some(([l]) => l === k)).slice(0, 4);
  const rest = links.filter(([k]) => !first.includes(k));
  const at = first.indexOf(current);
  const row = "flex h-12 w-full items-center gap-3 rounded-lg px-3 text-sm font-medium text-slate-700 active:bg-slate-100";
  return (
    <>
      <header className="topbar flex items-center justify-between bg-accent-950 px-[max(1rem,env(safe-area-inset-left))] py-2.5 text-white md:hidden print:hidden">
        <a href="#/" className="flex items-center gap-3"><Mark className="size-7" /><span className="font-display text-base font-medium">Outreach Tracker</span></a>
        {user.role === "officer" && <Bell />}
      </header>
      {more && <div className="fixed inset-0 z-30 bg-black/30 md:hidden" onClick={() => setMore(false)} />}
      {more && (
        <div className="rise glass fixed inset-x-3 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-40 rounded-2xl p-2 md:hidden">
          <p className="px-3 pt-1 pb-2 text-xs text-slate-500"><span className="font-medium text-slate-900">{user.name}</span> · {roleLabel}</p>
          {rest.map(([key, label]) => <a key={key} href={`#/${key}`} className={`${row} ${current === key ? "text-accent-700" : ""}`}><Icon name={key as IconName} />{label}</a>)}
          <button className={row} onClick={turn}><Icon name={dark ? "sun" : "moon"} />{dark ? "Light mode" : "Dark mode"}</button>
          <button className={row} onClick={logout}><Icon name="logout" />Log out</button>
        </div>
      )}
      <nav aria-label="Pages" className="tabs glass fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-x-0 border-b-0 pb-[env(safe-area-inset-bottom)] md:hidden print:hidden">
        {/* The marker slides to the page you're on. */}
        <span aria-hidden="true" className="absolute top-0 left-0 h-0.5 w-1/5 bg-accent-600 transition-transform duration-300 ease-out dark:bg-accent-400"
          style={{ transform: `translateX(${(at < 0 ? 4 : at) * 100}%)` }} />
        {first.map(key => (
          <a key={key} href={`#/${key}`} aria-current={current === key ? "page" : undefined}
            className={`relative flex h-16 flex-col items-center justify-center gap-1 text-xs ${current === key ? "font-medium text-accent-700" : "text-slate-500"}`}>
            <Icon name={key as IconName} className="size-5.5" />{links.find(([l]) => l === key)![1].replace("My s", "S") /* no room */}
            {key === "today" && <Waits n={todayCount} className="absolute top-1.5 left-1/2 ml-1.5" />}
          </a>
        ))}
        <button onClick={() => setMore(!more)} aria-expanded={more}
          className={`flex h-16 flex-col items-center justify-center gap-1 text-xs ${at < 0 || more ? "font-medium text-accent-700" : "text-slate-500"}`}>
          <Icon name={more ? "close" : "more"} className="size-5.5" />More
        </button>
      </nav>
    </>
  );
}

/** The form is a letter coming up out of its envelope. */
function Login({ onLogin, notice }: { onLogin: (u: User) => void; notice: string }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [dark, turn] = useDark();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try { onLogin(await api<User>("/auth/login", "POST", { username, password })); }
    catch (err: any) { setError(err.message); }
  };
  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-5 py-10 short:py-4">
      <button onClick={turn} title={dark ? "Light mode" : "Dark mode"} aria-label={dark ? "Light mode" : "Dark mode"}
        className="absolute top-4 right-4 grid size-11 cursor-pointer place-items-center rounded-lg text-slate-600 hover:bg-slate-900/5"><Icon name={dark ? "sun" : "moon"} /></button>
      <header className="rise flex items-center gap-4 text-accent-700">
        <Mark className="size-12" />
        <div>
          <p className="font-display text-2xl leading-tight font-medium text-slate-900 sm:text-3xl">Outreach Tracker</p>
          <p className="text-sm text-slate-500">C-DAC Mumbai · PGCP-AI placements</p>
        </div>
      </header>
      <div className="relative mt-10 w-full max-w-md short:mt-4">
        {/* Back of the envelope, with its flap open behind the letter. */}
        <div className="absolute inset-x-0 bottom-0 h-64 rounded-b-2xl bg-accent-800" aria-hidden="true" />
        <div className="envelope-flap absolute inset-x-0 bottom-64 h-28 bg-accent-700" aria-hidden="true" />
        <form onSubmit={submit} className="letter relative mx-4 space-y-4 rounded-t-xl bg-paper px-6 pt-7 pb-36 shadow-lift sm:mx-6 sm:px-8">
          <div className="flex items-start justify-between">
            <h1 className="text-2xl">Log in</h1>
            <Postmark round="PLACEMENTS · C-DAC MUMBAI · OUTREACH ·" lines={[String(new Date().getFullYear())]} className="-mt-3 -mr-3 h-16 text-accent-500/70" />
          </div>
          <label className="label">Username
            <input className="input mt-1.5" value={username} onChange={e => setUsername(e.target.value)} autoFocus autoComplete="username" />
          </label>
          <label className="label">Password
            <input className="input mt-1.5" type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" />
          </label>
          {notice && !error && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">{notice}</p>}
          {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
          <button className="btn w-full">Log in</button>
        </form>
        {/* The front of it: the letter stands in the pocket. */}
        <div className="envelope-pocket pointer-events-none absolute inset-x-0 bottom-0 h-40 rounded-b-2xl bg-accent-900" aria-hidden="true" />
      </div>
    </div>
  );
}
