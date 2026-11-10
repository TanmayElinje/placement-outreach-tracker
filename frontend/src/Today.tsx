import { useEffect, useState } from "react";
import { api, fmtDay, reminderReason, todayIST, type Contact } from "./api";
import { ContactTable, StatusBadge } from "./Contacts";

type TodayData = { due: Contact[]; your_move: Contact[]; new: Contact[] };

// What the officer should do next, for each status where the next step is his.
const NEXT_STEP: Record<string, string> = {
  "Connected": "Accepted your request. Send them a message.",
  "Replied": "They replied. Your turn to respond.",
  "Moved offline": "Talking offline. Check how it's going, or close it with an outcome.",
};

function waiting(iso: string) {
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86400000);
  return { days, text: days < 1 ? "since today" : days === 1 ? "waiting 1 day" : `waiting ${days} days` };
}

function Section({ title, count, hint, children }: { title: string; count: number; hint: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <div>
        <h2 className="text-lg font-bold">{title} <span className="font-normal text-stone-400">{count}</span></h2>
        <p className="text-sm text-stone-500">{hint}</p>
      </div>
      {children}
    </section>
  );
}

export function Today() {
  const [data, setData] = useState<TodayData | null>(null);
  const load = () => api<TodayData>("/today").then(setData);
  useEffect(() => { load(); }, []);
  if (!data) return null;
  const today = todayIST();

  return (
    <div className="space-y-8">
      <Section title="Follow-ups due" count={data.due.length} hint="No reply yet, or a date you set has come.">
        {!data.due.length && <p className="empty">Nothing due today.</p>}
        {data.due.map(c => (
          <div key={c.id} className="card flex flex-wrap items-center gap-3 text-sm">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <a className="font-semibold text-stone-900 hover:text-teal-700 hover:underline" href={`#/contacts/${c.id}`}>{c.name}</a>
                <span className="text-stone-500">{[c.designation, c.company.name].filter(Boolean).join(" @ ")}</span>
                <StatusBadge c={c} />
              </div>
              <p className="mt-1 text-stone-700">{reminderReason(c)}</p>
              {c.next_reminder_on && c.next_reminder_on < today &&
                <p className="text-xs text-rose-700">Overdue since {fmtDay(c.next_reminder_on)}</p>}
            </div>
            {c.profile_url && <a className="btn-light" href={c.profile_url} target="_blank" rel="noreferrer">Profile ↗</a>}
            {c.status === "Messaged" && !c.follow_up_on &&
              <button className="btn" onClick={() => api(`/contacts/${c.id}/nudge`, "POST").then(load)}>Nudged</button>}
          </div>
        ))}
      </Section>

      <Section title="Your move" count={data.your_move.length}
        hint="They accepted, replied, or moved to email/phone, and the next step is yours. Longest waiting first.">
        {data.your_move.length ? (
          <div className="divide-y divide-stone-100 overflow-hidden rounded-xl border border-stone-200 bg-white shadow-sm">
            {data.your_move.map(c => {
              const w = waiting(c.status_changed_at);
              return (
                <a key={c.id} href={`#/contacts/${c.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 p-3 hover:bg-teal-50/60 sm:p-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-stone-900">{c.name}</span>
                      <StatusBadge c={c} />
                    </div>
                    <div className="truncate text-sm text-stone-500">{[c.designation, c.company.name].filter(Boolean).join(" @ ")}</div>
                    <div className="mt-0.5 text-sm text-stone-700">
                      {NEXT_STEP[c.status]}
                      {c.status === "Moved offline" && c.offline_note && <span className="text-stone-500"> Note: {c.offline_note}</span>}
                    </div>
                  </div>
                  <span className={`shrink-0 text-xs font-medium ${w.days >= 7 ? "text-amber-700" : "text-stone-500"}`}>{w.text}</span>
                </a>
              );
            })}
          </div>
        ) : <p className="empty">Nobody is waiting on you.</p>}
      </Section>

      <Section title="New contacts to process" count={data.new.length} hint="Find them on LinkedIn and send a request.">
        <ContactTable rows={data.new} />
      </Section>
    </div>
  );
}
