import { useState } from "react";
import { Count, Icon, Waiting } from "./Art";
import { say } from "./ask";
import { api, useKept, useLive, rememberList, go, fmtDay, reminderReason, todayIST, type Contact } from "./api";
import { roleAt, StatusBadge } from "./Contacts";

type TodayData = { due: Contact[]; your_move: Contact[]; new: Contact[] };

// What the officer should do next, for each status where the next step is his.
const NEXT_STEP: Record<string, string> = {
  "Connected": "Accepted your request. Send them a message on LinkedIn, then tap Messaged.",
  "Replied": "They replied. Your turn to respond.",
  "Moved offline": "Talking offline. Check how it's going, or close it with an outcome.",
};

function waiting(iso: string) {
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86400000);
  return { days, text: days < 1 ? "since today" : days === 1 ? "waiting 1 day" : `waiting ${days} days` };
}

function Section({ title, count, hint, tone, children }: { title: string; count: number; hint: string; tone: string; children: React.ReactNode }) {
  return (
    <section>
      <div className="mb-3 flex items-start gap-4">
        <span className={`min-w-[1.2ch] font-display text-5xl leading-none tabular-nums ${count ? tone : "text-slate-300"}`}><Count value={count} /></span>
        <div>
          <h2 className="text-lg leading-tight font-semibold">{title}</h2>
          <p className="mt-0.5 text-sm text-slate-500">{hint}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

const LIST = "divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-paper shadow-sm";

export function Today() {
  const [data, setData] = useKept<TodayData>("today");
  const [all, setAll] = useState(false); // every New contact, not just the first ones
  const load = () => api<TodayData>("/today").then(setData, () => {});
  useLive(load, []);
  if (!data) return <Waiting rows={5} />;
  const today = todayIST();
  // Everything on this page in order, so a contact opened from here gets Back to Today and Next.
  const from = { label: "Today", back: "#/today", ids: [...data.due, ...data.your_move, ...data.new].map(c => c.id) };
  const open = (id: number) => (e: React.MouseEvent) => { e.preventDefault(); rememberList(from); go(`/contacts/${id}`); };
  const fresh = all ? data.new : data.new.slice(0, 12);

  return (
    <div className="grid items-start gap-x-8 gap-y-10 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="space-y-10">
        <Section title="Follow-ups due" count={data.due.length} tone="text-amber-700" hint="No reply yet, or a date you set has come">
          {data.due.length ? (
            <div className={LIST}>
              {data.due.map(c => {
                const late = c.next_reminder_on && c.next_reminder_on < today;
                return (
                  <div key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4 transition-colors duration-150 hover:bg-accent-50 sm:px-5">
                    <a href={`#/contacts/${c.id}`} onClick={open(c.id)} className="min-w-56 flex-1">
                      <span className="flex flex-wrap items-baseline gap-x-3"><span className="font-medium text-slate-900">{c.name}</span><StatusBadge c={c} /></span>
                      <span className="block truncate text-sm text-slate-500">{roleAt(c)}</span>
                      <span className="mt-1 block text-sm">{reminderReason(c)}</span>
                      {late && <span className="mt-0.5 block text-sm font-medium text-rose-700">Overdue since {fmtDay(c.next_reminder_on!)}</span>}
                    </a>
                    <div className="flex gap-2">
                      {c.profile_url && <a className="btn-light" href={c.profile_url} target="_blank" rel="noreferrer">Profile<Icon name="out" className="size-4" /></a>}
                      {c.status === "Messaged" && !c.follow_up_on &&
                        <button className="btn" onClick={() => api(`/contacts/${c.id}/nudge`, "POST").then(load, e => say(e.message))}>Nudged</button>}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : <p className="empty">Nothing due today</p>}
        </Section>

        <Section title="Your move" count={data.your_move.length} tone="text-pink-600 dark:text-pink-400"
          hint="They accepted, replied, or moved to email or phone. Longest waiting first">
          {data.your_move.length ? (
            <div className={LIST}>
              {data.your_move.map(c => {
                const w = waiting(c.status_changed_at);
                return (
                  <div key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4 transition-colors duration-150 hover:bg-accent-50 sm:px-5">
                    <a href={`#/contacts/${c.id}`} onClick={open(c.id)} className="min-w-56 flex-1">
                      <span className="flex flex-wrap items-baseline gap-x-3"><span className="font-medium text-slate-900">{c.name}</span><StatusBadge c={c} /></span>
                      <span className="block truncate text-sm text-slate-500">{roleAt(c)}</span>
                      <span className="mt-1 block text-sm">
                        {NEXT_STEP[c.status]}
                        {c.status === "Moved offline" && c.offline_note && <span className="text-slate-500"> Note: {c.offline_note}</span>}
                      </span>
                    </a>
                    <span className={`shrink-0 text-sm tabular-nums ${w.days >= 7 ? "font-medium text-amber-700" : "text-slate-400"}`}>{w.text}</span>
                    {/* The usual next step, without opening the contact. */}
                    {c.status === "Connected" &&
                      <button className="btn-light shrink-0" onClick={() => api(`/contacts/${c.id}/status`, "POST", { status: "Messaged" }).then(load, e => say(e.message))}>
                        Messaged</button>}
                  </div>
                );
              })}
            </div>
          ) : <p className="empty">Nobody is waiting on you</p>}
        </Section>
      </div>

      <Section title="New contacts to process" count={data.new.length} tone="text-accent-700" hint="Find them on LinkedIn and send a request">
        {data.new.length ? (
          <div className={LIST}>
            {fresh.map(c => (
              <a key={c.id} href={`#/contacts/${c.id}`} onClick={open(c.id)} className="block px-4 py-3 text-sm transition-colors duration-150 hover:bg-accent-50">
                <span className="flex items-baseline justify-between gap-3"><span className="font-medium text-slate-900">{c.name}</span>
                  {(c.duplicate_of || c.suggested_company) && <span className="rounded bg-amber-50 px-1.5 text-xs font-medium text-amber-800">Check</span>}</span>
                <span className="block truncate text-slate-500">{roleAt(c)}</span>
              </a>
            ))}
            {data.new.length > fresh.length &&
              <button className="w-full cursor-pointer px-4 py-3 text-left text-sm font-medium text-accent-700 hover:bg-accent-50" onClick={() => setAll(true)}>Show all {data.new.length}</button>}
          </div>
        ) : <p className="empty">No new contacts</p>}
      </Section>
    </div>
  );
}
