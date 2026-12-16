import { useState } from "react";
import { Count, Icon, Waiting } from "./Art";
import { say } from "./ask";
import { api, useKept, useLive, rememberList, go, fmtDay, reminderReason, todayIST, type Contact } from "./api";
import { COLOR, roleAt, shortRole } from "./Contacts";

type TodayData = { due: Contact[]; your_move: Contact[]; new: Contact[] };

// What happened and what the officer should do next, for each status where the next step is theirs. Most pressing first.
const NEXT_STEP: Record<string, [string, string]> = {
  "Replied": ["Replied to you", "Your turn to respond"],
  "Connected": ["Accepted your request", "Send them a message on LinkedIn, then tap Messaged"],
  "Moved offline": ["Talking offline", "Check how it's going, or close it with an outcome"],
};

const daysSince = (iso: string) => Math.floor((Date.now() - Date.parse(iso)) / 86400000);

/** People with the same thing to do, together: it is said once, over them. */
function grouped<K>(people: Contact[], by: (c: Contact) => K, order?: K[]): [K, Contact[]][] {
  const keys = order ?? [...new Set(people.map(by))];
  return keys.map(k => [k, people.filter(c => by(c) === k)] as [K, Contact[]]).filter(([, list]) => list.length);
}

function Group({ dot, title, hint, children }: { dot: string; title: string; hint: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="flex items-baseline gap-2.5 border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-sm sm:px-5">
        <span className={`size-2 shrink-0 rounded-full ${dot}`} aria-hidden="true" />
        <span><span className="font-semibold text-slate-900">{title}.</span> <span className="text-slate-500">{hint}</span></span>
      </p>
      <div className="divide-y divide-slate-200">{children}</div>
    </div>
  );
}

/** One person: who they are on the left, how long and what to press on the right. */
function Person({ c, open, when, late, going, children }: {
  c: Contact; open: (e: React.MouseEvent) => void; when: string; late?: string | false; going?: boolean; children?: React.ReactNode;
}) {
  const tone = late ? `font-medium ${late}` : "text-slate-500";
  // Done with (Nudged): it folds away and the rest close up, instead of jumping when the list reloads.
  return (
    <div className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${going ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr]"}`}>
    <div className="flex min-h-0 overflow-hidden items-center gap-3 px-4 py-3 text-sm transition-colors duration-150 hover:bg-accent-50 sm:gap-4 sm:px-5">
      <a href={`#/contacts/${c.id}`} onClick={open} className="min-w-0 flex-1" title={roleAt(c)}>
        <span className="block truncate text-base font-medium text-slate-900">{c.name}</span>
        <span className="block truncate text-slate-500">{roleAt({ ...c, designation: shortRole(c.designation) })}</span>
        {c.status === "Moved offline" && c.offline_note && <span className="block truncate text-slate-500">Note: {c.offline_note}</span>}
        <span className={`block tabular-nums sm:hidden ${tone}`}>{when}</span>
      </a>
      <span className={`hidden shrink-0 text-right tabular-nums sm:block ${tone}`}>{when}</span>
      {children}
    </div>
    </div>
  );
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
  const [gone, setGone] = useState<number[]>([]); // nudged, folding away until the list reloads
  const load = () => api<TodayData>("/today").then(setData, () => {});
  useLive(load, []);
  if (!data) return <Waiting rows={5} />;
  const today = todayIST();
  const due = grouped(data.due, c => reminderReason(c)[0]);
  const moves = grouped(data.your_move, c => c.status, Object.keys(NEXT_STEP));
  // Everything on this page in order, so a contact opened from here gets Back to Today and Next.
  const from = { label: "Today", back: "#/today", ids: [...due.flatMap(([, l]) => l), ...moves.flatMap(([, l]) => l), ...data.new].map(c => c.id) };
  const open = (id: number) => (e: React.MouseEvent) => { e.preventDefault(); rememberList(from); go(`/contacts/${id}`); };
  const fresh = all ? data.new : data.new.slice(0, 12);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-x-8 gap-y-10 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="space-y-10">
        <Section title="Follow-ups due" count={data.due.length} tone="text-amber-700" hint="No reply yet, or a date you set has come">
          {data.due.length ? (
            <div className={LIST}>
              {due.map(([title, list]) => (
                <Group key={title} dot={COLOR[list[0].status]} title={title} hint={reminderReason(list[0])[1]}>
                  {list.map(c => {
                    const late = !!c.next_reminder_on && c.next_reminder_on < today;
                    return (
                      <Person key={c.id} c={c} open={open(c.id)} going={gone.includes(c.id)} late={late && "text-rose-700"} when={late ? `Due ${fmtDay(c.next_reminder_on!).replace(/ \d{4}$/, "")}` : "Today"}>
                        {c.profile_url && <a className="btn-light px-2.5" href={c.profile_url} target="_blank" rel="noreferrer" title="Open LinkedIn profile" aria-label={`Open ${c.name}'s LinkedIn profile`}><Icon name="out" className="size-4" /></a>}
                        {c.status === "Messaged" && !c.follow_up_on &&
                          <button className="btn" onClick={() => api(`/contacts/${c.id}/nudge`, "POST").then(() => { setGone(g => [...g, c.id]); setTimeout(load, 220); }, e => say(e.message))}>Nudged</button>}
                      </Person>
                    );
                  })}
                </Group>
              ))}
            </div>
          ) : <p className="empty">Nothing due today</p>}
        </Section>

        <Section title="Your move" count={data.your_move.length} tone="text-pink-600 dark:text-pink-400"
          hint="People waiting on you">
          {data.your_move.length ? (
            <div className={LIST}>
              {moves.map(([status, list]) => (
                <Group key={status} dot={COLOR[status]} title={NEXT_STEP[status][0]} hint={NEXT_STEP[status][1]}>
                  {list.map(c => {
                    const days = daysSince(c.status_changed_at);
                    return (
                      <Person key={c.id} c={c} open={open(c.id)} late={days >= 7 && "text-amber-700"} when={days < 1 ? "Today" : days === 1 ? "1 day" : `${days} days`}>
                        {/* The usual next step, without opening the contact. */}
                        {status === "Connected" &&
                          <button className="btn-light" onClick={() => api(`/contacts/${c.id}/status`, "POST", { status: "Messaged" }).then(load, e => say(e.message))}>
                            Messaged</button>}
                      </Person>
                    );
                  })}
                </Group>
              ))}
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
