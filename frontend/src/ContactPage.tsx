import { useEffect, useState } from "react";
import { Icon, Postmark, Waiting } from "./Art";
import { ask, postmark, say } from "./ask";
import { api, useKept, useLive, openedFrom, ApiError, fmtDate, fmtDay, go, OUTCOMES, STATUSES, todayIST, type ContactDetail,
  type StatusResult, type Suggestion, type UploadBrief } from "./api";
import { COLOR, StatusBadge } from "./Contacts";
import { Screenshot } from "./Screenshot";

// readOnly (the HoD): everything is shown, but nothing can be changed.
export function ContactPage({ id, readOnly = false }: { id: number; readOnly?: boolean }) {
  const [c, setC] = useKept<ContactDetail>(`contact/${id}`);
  const [error, setError] = useState<{ msg: string; existingId?: number } | null>(null);
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);

  useEffect(() => { setSuggestion(null); }, [id]);
  // Server trouble already shows a bar at the top, so only "not found"/"no access" is shown here.
  useLive(() => api<ContactDetail>(`/contacts/${id}`).then(setC, e => e.status === 404 || e.status === 403
    ? setError({ msg: e.message }) : undefined), [id]);

  // Every write returns the full updated contact; show it, or show the error.
  const run = async (path: string, body: unknown, method = "POST") => {
    setError(null);
    try {
      const res = await api<StatusResult>(`/contacts/${id}${path}`, method, body);
      setC(res);
      if (path === "/status") {
        setSuggestion(res.suggestion);
        if (res.status === "Replied") postmark("Replied");
        if (["Drive happened", "Hired"].includes(res.closed_outcome ?? "")) postmark(res.closed_outcome!);
      }
      return true;
    }
    catch (e) {
      const err = e as ApiError;
      setError({ msg: err.message, existingId: err.body?.existing_id });
      return false;
    }
  };

  if (!c) return error ? <p className="empty">{error.msg}</p> : <Waiting />;

  // Back to the list this contact was opened from, and the next one on it.
  const list = openedFrom();
  const at = list ? list.ids.indexOf(id) : -1;
  const back = at >= 0 ? list! : { label: "Contacts", back: "#/contacts", ids: [] };
  const next = at >= 0 ? list!.ids[at + 1] : undefined;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3 text-sm">
        <a href={back.back} className="btn-text -ml-2"><Icon name="back" className="size-4" />{back.label}</a>
        {at >= 0 && (
          <span className="flex items-center gap-3">
            <span className="text-slate-500 tabular-nums">{at + 1} of {back.ids.length}</span>
            {next !== undefined
              ? <a href={`#/contacts/${next}`} className="btn-light">Next<Icon name="next" className="size-4" /></a>
              : <span className="text-slate-500">Last one</span>}
          </span>
        )}
      </div>
      {error && (
        <p role="alert" className="sticky top-3 z-10 rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm text-rose-700">
          {error.msg}{" "}
          {error.existingId && <a className="link" href={`#/contacts/${error.existingId}`}>Open that contact</a>}
        </p>
      )}

      <Summary c={c} readOnly={readOnly} save={fields => run("", fields, "PATCH")} />
      {!readOnly && c.status === "New" && c.profile_url && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border-l-4 border-accent-500 bg-accent-50 px-5 py-3 text-sm">
          <span>Profile found. Sent them a connection request?</span>
          <button className="btn" onClick={() => run("/status", { status: "Request sent" })}>Mark Request sent</button>
        </div>
      )}

      {!readOnly && suggestion && (
        <Question
          text={suggestion.kind === "hold"
            ? <>{c.name} is now talking offline. Put the other open contacts at {c.company.name} on hold? ({suggestion.contacts.map(x => x.name).join(", ")})</>
            : <>Nobody at {c.company.name} is in talks any more. Reopen the contacts that were on hold? ({suggestion.contacts.map(x => x.name).join(", ")})</>}
          yes={suggestion.kind === "hold" ? "Put on hold" : "Reopen them"} no="Not now"
          answer={async yes => {
            if (yes) {
              await api(`/contacts/${suggestion.kind}`, "POST", { ids: suggestion.contacts.map(x => x.id) })
                .catch(e => setError({ msg: e.message }));
            }
            setSuggestion(null);
          }} />
      )}
      {!readOnly && c.suggested_company && (
        <Question text={<>The screenshot says “{c.company.name}”. Is that the same company as <b>{c.suggested_company.name}</b>?</>}
          yes={`Yes, use ${c.suggested_company.name}`} no={`No, keep ${c.company.name}`}
          answer={yes => run("/company-suggestion", { yes })} />
      )}
      {!readOnly && c.duplicate_of && (
        <Question
          text={<>This looks like a duplicate of <a className="link" href={`#/contacts/${c.duplicate_of.id}`}>{c.duplicate_of.name}</a>{" "}
            ({c.duplicate_of.company.name}, {c.duplicate_of.status}), first added {addedWhen(c.duplicate_of)}.</>}
          yes="Same person: merge" no="Different people"
          answer={async yes => {
            const kept = await api<ContactDetail>(`/contacts/${id}/duplicate`, "POST", { yes }).catch(e => { setError({ msg: e.message }); return null; });
            if (kept) { setC(kept); if (kept.id !== id) go(`/contacts/${kept.id}`); }
          }} />
      )}

      <Route c={c} readOnly={readOnly} change={body => run("/status", body)} />
      {/* Phones: what happens next comes first. Wide screens: activity on the left. */}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <FollowUp c={c} readOnly={readOnly} nudge={() => run("/nudge", undefined)} setDate={on => run("/follow-up", { on })} />
        <Activity c={c} readOnly={readOnly} add={async (body) => {
          try { await api(`/contacts/${id}/interactions`, "POST", body); setC(await api(`/contacts/${id}`)); return true; }
          catch (e: any) { setError({ msg: e.message }); return false; }
        }} />
      </div>
    </div>
  );
}

/** Who this is, where it came from, and the LinkedIn actions. Editing opens only when asked for. */
function Summary({ c, save, readOnly }: { c: ContactDetail; save: (f: object) => Promise<boolean>; readOnly: boolean }) {
  const [editing, setEditing] = useState(false);
  const [url, setUrl] = useState("");
  const first = c.uploads[0];
  const remove = async () => {
    if (!await ask({ title: `Delete ${c.name}?`, text: "Their messages and status history are deleted too. This can't be undone.", yes: "Delete" })) return;
    api(`/contacts/${c.id}`, "DELETE").then(() => go("/contacts"), e => say(e.message));
  };
  return (
    <div className="card">
      <div className="flex gap-5 sm:gap-7">
        {first && (
          <div className="relative shrink-0 self-start pb-3">
            {/* The screenshot as a postage stamp, cancelled on the day it came in. */}
            <div className="drop-shadow-[0_2px_3px_rgb(40_16_59/0.35)]">
              <Screenshot uploadId={first.id} className="postage block"
                imgClassName="h-28 w-20 bg-slate-100 object-cover object-[50%_18%] sm:h-36 sm:w-28" />
            </div>
            <Postmark round="C-DAC MUMBAI · PLACEMENTS · PGCP-AI ·" waves={false} className="pointer-events-none absolute -right-5 bottom-0 size-16 -rotate-12 text-accent-700 sm:size-20 dark:text-accent-300"
              lines={[new Date(first.created_at).toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" }), first.created_at.slice(0, 4)]} />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
            <h1 className="text-3xl leading-tight wrap-anywhere sm:text-4xl">{c.name}</h1>
            {!editing && !readOnly && (
              <div className="-mr-2 flex">
                <button className="btn-text" onClick={() => setEditing(true)}><Icon name="edit" className="size-4" />Edit details</button>
                <button className="btn-text text-rose-700 hover:bg-rose-50" onClick={remove}><Icon name="trash" className="size-4" />Delete</button>
              </div>
            )}
          </div>
          <p className="mt-1.5">
            {c.designation && <>{c.designation} @ </>}
            <a className="font-medium text-slate-900 underline decoration-slate-300 underline-offset-4 hover:decoration-accent-600" href={`#/companies/${c.company.id}`}
              title={`Everyone at ${c.company.name}`}>{c.company.name}</a>
          </p>
          {c.closed_outcome && <div className="mt-2"><StatusBadge c={c} /></div>}
          {c.uploads.length > 0 && (
            <p className="mt-3 text-sm text-slate-500">
              From a screenshot by {c.uploaded_by.join(", ")}, {fmtDate(first.created_at)}
              {c.uploads.some(u => u.unclear) && <span className="block font-medium text-amber-700">The image was unclear, so check the details</span>}
            </p>
          )}
          {c.uploads.length > 1 && (
            <div className="mt-3 flex gap-2">
              {c.uploads.slice(1).map(u => (
                <Screenshot key={u.id} uploadId={u.id} className="block" imgClassName="h-12 w-9 rounded border border-slate-200 object-cover object-top" />
              ))}
            </div>
          )}
        </div>
      </div>

      {editing ? (
        <EditDetails c={c} save={save} close={() => setEditing(false)} />
      ) : (
        <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-slate-200 pt-5">
          {c.profile_url ? (
            <>
              <a className="btn" href={c.profile_url} target="_blank" rel="noreferrer">Open LinkedIn profile<Icon name="out" className="size-4" /></a>
              {!readOnly && <span className="text-sm text-slate-500">Wrong person? Search again:{" "}
                <a className="link" href={c.search_url} target="_blank" rel="noreferrer">LinkedIn</a>{" · "}
                <a className="link" href={c.search_name_url} target="_blank" rel="noreferrer">name only</a>{" · "}
                <a className="link" href={c.google_url} target="_blank" rel="noreferrer">Google</a>
              </span>}
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <a className="btn" href={c.search_url} target="_blank" rel="noreferrer">Search on LinkedIn<Icon name="out" className="size-4" /></a>
                <span className="text-sm text-slate-500">or try{" "}
                  <a className="link" href={c.search_name_url} target="_blank" rel="noreferrer">name only</a>{" · "}
                  <a className="link" href={c.google_url} target="_blank" rel="noreferrer">Google</a>
                </span>
              </div>
              {!readOnly && <form className="flex min-w-[16rem] flex-1 gap-2"
                onSubmit={async e => { e.preventDefault(); if (await save({ profile_url: url })) setUrl(""); }}>
                <input className="input" aria-label="Profile link" placeholder="Found them? Paste the profile link" value={url} onChange={e => setUrl(e.target.value)} required />
                <button className="btn-light">Save</button>
              </form>}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function EditDetails({ c, save, close }: { c: ContactDetail; save: (f: object) => Promise<boolean>; close: () => void }) {
  const [f, setF] = useState({ name: c.name, designation: c.designation, company: c.company.name, profile_url: c.profile_url ?? "" });
  const field = (k: keyof typeof f, label: string, placeholder = "") => (
    <label className="label">{label}
      <input className="input mt-1.5" value={f[k]} placeholder={placeholder} onChange={e => setF({ ...f, [k]: e.target.value })} />
    </label>
  );
  return (
    <form className="mt-5 space-y-4 border-t border-slate-200 pt-5"
      onSubmit={async e => { e.preventDefault(); if (await save(f)) close(); }}>
      <div className="grid gap-4 sm:grid-cols-2">
        {field("name", "Name")}
        {field("designation", "Designation")}
        {field("company", "Company")}
        {field("profile_url", "LinkedIn profile link", "Paste the profile link")}
      </div>
      <div className="flex gap-2">
        <button className="btn">Save</button>
        <button type="button" className="btn-light" onClick={close}>Cancel</button>
      </div>
    </form>
  );
}

const STOPS = STATUSES.filter(s => s !== "On hold"); // a pause, not a place on the way

/** The route: where this person is between New and Closed. Tapping a stop moves them there. */
function Route({ c, change, readOnly }: { c: ContactDetail; readOnly: boolean; change: (b: object) => Promise<boolean> }) {
  const [asking, setAsking] = useState<"Closed" | "Moved offline" | null>(null);
  const [note, setNote] = useState("");
  const pick = (s: string) => {
    if (s === "Closed" || s === "Moved offline") { setAsking(s); setNote(c.offline_note ?? ""); }
    else { setAsking(null); if (s !== c.status) change({ status: s }); }
  };
  const hold = c.status === "On hold", closed = c.status === "Closed";
  const been = new Set(c.history.map(h => h.to_status));
  // On hold: they stand where they were when it was put on hold.
  const here = hold ? c.history.filter(h => h.to_status !== "On hold").at(-1)?.to_status ?? "New" : c.status;
  const at = Math.max(0, STOPS.indexOf(here));
  const far = at / (STOPS.length - 1);
  const line = "absolute transition-transform duration-500 ease-out";

  return (
    <div className="card">
      <div className="flex min-h-8 items-center justify-between gap-3">
        <h2 className="font-semibold">Status</h2>
        {!readOnly && !closed && (hold
          ? <button className="btn-light" onClick={() => change({ status: here, note: c.offline_note })}>Take off hold</button>
          : <button className="btn-text -mr-2" onClick={() => pick("On hold")}><Icon name="pause" className="size-4" />Put on hold</button>)}
      </div>
      {hold && <p className="mt-1 text-sm text-slate-500">On hold. Was at {here}.</p>}

      {/* Across on a computer, down on a phone. */}
      <div className="relative mt-4">
        <span className={`${line} inset-y-5 left-[15px] w-0.5 bg-slate-200 md:hidden`} />
        <span className={`${line} inset-y-5 left-[15px] w-0.5 origin-top bg-accent-500 md:hidden`} style={{ transform: `scaleY(${far})` }} />
        <span className={`${line} inset-x-[7.143%] top-[15px] hidden h-0.5 bg-slate-200 md:block`} />
        <span className={`${line} inset-x-[7.143%] top-[15px] hidden h-0.5 origin-left bg-accent-500 md:block`} style={{ transform: `scaleX(${far})` }} />
        <ol className="relative md:grid md:grid-cols-7">
          {STOPS.map((s, i) => {
            const now = i === at;
            const passed = !now && (closed ? been.has(s) : i < at);
            return (
              <li key={s}>
                <button type="button" disabled={readOnly} aria-current={now ? "step" : undefined} onClick={() => pick(s)}
                  title={readOnly || now ? undefined : `Mark ${s}`}
                  className="group flex w-full cursor-pointer items-center gap-4 rounded-lg py-1 text-left text-sm disabled:cursor-default md:flex-col md:gap-2 md:py-0 md:text-center">
                  <span className={`grid size-8 shrink-0 place-items-center rounded-full border-2 transition-colors duration-300 ${
                    now ? `border-paper text-white ring-2 ring-accent-500 ${hold ? "bg-slate-400" : COLOR[c.closed_outcome && closed ? c.closed_outcome : s]} ${s === "Moved offline" && !hold ? "text-accent-950" : ""}`
                    : passed ? "border-accent-500 bg-accent-500 text-white"
                    : "border-slate-300 bg-paper text-transparent group-enabled:group-hover:border-accent-500 group-enabled:group-hover:text-accent-500"}`}>
                    {(passed || !now) && <Icon name="check" className="size-4" />}
                    {now && (hold ? <Icon name="pause" className="size-4" /> : <span className="size-2 rounded-full bg-current" />)}
                  </span>
                  <span className={now ? "font-semibold text-slate-900" : passed ? "text-slate-700" : "text-slate-500 group-enabled:group-hover:text-accent-700"}>{s}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>

      {asking === "Closed" && (
        <div className="rise mt-5 border-t border-slate-200 pt-5">
          <p className="mb-3 text-sm font-medium text-slate-900">How did it end?</p>
          <div className="flex flex-wrap gap-2">
            {OUTCOMES.map(o => (
              <button key={o} className="btn-light" onClick={async () => { if (await change({ status: "Closed", outcome: o })) setAsking(null); }}>
                <span className={`size-2 rounded-full ${COLOR[o]}`} />{o}</button>
            ))}
            <button className="btn-text" onClick={() => setAsking(null)}>Cancel</button>
          </div>
        </div>
      )}
      {asking === "Moved offline" && (
        <form className="rise mt-5 flex flex-wrap gap-2 border-t border-slate-200 pt-5"
          onSubmit={async e => { e.preventDefault(); if (await change({ status: "Moved offline", note })) setAsking(null); }}>
          <input className="input min-w-56 flex-1" autoFocus aria-label="Short note" placeholder='Short note, e.g. "Shared HR email"' value={note} onChange={e => setNote(e.target.value)} />
          <button className="btn">Save</button>
          <button type="button" className="btn-light" onClick={() => setAsking(null)}>Cancel</button>
        </form>
      )}
      {c.offline_note && !asking && <p className="mt-5 border-t border-slate-200 pt-4 text-sm"><span className="font-medium text-slate-900">Offline note:</span> {c.offline_note}</p>}
    </div>
  );
}

/** When this person next comes up, and the nudges. */
function FollowUp({ c, nudge, setDate, readOnly }: { c: ContactDetail; readOnly: boolean; nudge: () => void; setDate: (on: string | null) => void }) {
  let reminder = "No reminder set.";
  if (c.follow_up_on) reminder = `Reminder on ${fmtDay(c.follow_up_on)} (your date).`;
  else if (c.next_reminder_on) reminder = `No reply yet. Reminder to nudge on ${fmtDay(c.next_reminder_on)}.`;
  else if (c.auto_close_on) reminder = `Nudged twice. Closes as No response on ${fmtDay(c.auto_close_on)} if there's no reply.`;
  return (
    <div className="card space-y-4 text-sm lg:col-start-2 lg:row-start-1">
      <div>
        <h2 className="text-base font-semibold">Follow-up</h2>
        <p className="mt-1">{reminder}</p>
      </div>
      {!readOnly && c.status === "Messaged" && (
        <div className="flex items-center gap-3">
          <button className="btn-light" disabled={c.nudge_count >= 2} onClick={nudge}>Nudged</button>
          <span className="text-slate-500">{c.nudge_count} of 2 nudges used</span>
        </div>
      )}
      {!readOnly && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="label flex-1">Follow up on
            <input type="date" className="input mt-1.5" min={todayIST()} value={c.follow_up_on ?? ""} onChange={e => setDate(e.target.value || null)} />
          </label>
          {c.follow_up_on && <button type="button" className="btn-text" onClick={() => setDate(null)}>Clear</button>}
        </div>
      )}
    </div>
  );
}

/** Messages and status history in one card, one tab at a time. */
function Activity({ c, add, readOnly }: { c: ContactDetail; add: (b: object) => Promise<boolean>; readOnly: boolean }) {
  const [tab, setTab] = useState<"messages" | "history">("messages");
  const [logging, setLogging] = useState(false);
  const tabs: ["messages" | "history", string, number][] = [
    ["messages", "Messages", c.interactions.length], ["history", "History", c.history.length]];
  return (
    <div className="card lg:col-start-1 lg:row-start-1">
      <div className="mb-5 flex items-center justify-between gap-2 border-b border-slate-200">
        <div className="flex gap-6" role="tablist">
          {tabs.map(([key, label, n]) => (
            <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
              className={`-mb-px cursor-pointer border-b-2 pb-3 font-semibold transition-colors duration-150 ${tab === key
                ? "border-accent-600 text-slate-900" : "border-transparent text-slate-500 hover:text-slate-900"}`}>
              {label} <span className="text-sm font-normal text-slate-400 tabular-nums">{n}</span>
            </button>
          ))}
        </div>
        {tab === "messages" && !logging && !readOnly &&
          <button className="btn-text -mr-2 mb-2" onClick={() => setLogging(true)}><Icon name="plus" className="size-4" />Log a message</button>}
      </div>

      {tab === "messages" ? (
        <div className="space-y-4">
          {logging && <LogMessage add={add} close={() => setLogging(false)} />}
          {c.interactions.length ? (
            // Like a conversation: theirs on the left, ours on the right.
            <ul className="space-y-3">
              {c.interactions.slice().reverse().map(m => (
                <li key={m.id} className={`w-fit max-w-[88%] min-w-48 rounded-xl px-4 py-3 text-sm ${m.direction === "sent"
                  ? "ml-auto rounded-br-sm bg-accent-100 text-slate-800" : "rounded-bl-sm bg-pink-50 text-slate-800"}`}>
                  <div className="whitespace-pre-wrap wrap-anywhere">{m.text}</div>
                  <div className="mt-1.5 text-xs text-slate-500">
                    {m.direction === "sent" ? "Sent" : "Received"} {fmtDate(m.occurred_at)}, logged by {m.logged_by_name}
                  </div>
                </li>
              ))}
            </ul>
          ) : !logging && <p className="empty">{readOnly ? "No messages logged" : "No messages logged. This is optional; status changes are enough."}</p>}
        </div>
      ) : (
        <ol className="relative space-y-4 pl-6 text-sm before:absolute before:inset-y-2 before:left-[5px] before:w-0.5 before:bg-slate-200">
          {c.history.slice().reverse().map((h, i) => (
            <li key={i} className="relative">
              <span className={`absolute top-1 -left-6 size-3 rounded-full ring-4 ring-paper ${COLOR[h.to_status] ?? COLOR.New}`} />
              <div>{h.from_status ? <>{h.from_status} to </> : "Added as "}<span className="font-medium text-slate-900">{h.to_status}</span></div>
              <div className="text-xs text-slate-500">{fmtDate(h.changed_at)}, {h.changed_by_name ? `by ${h.changed_by_name}` : "automatically"}</div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function LogMessage({ add, close }: { add: (b: object) => Promise<boolean>; close: () => void }) {
  const [direction, setDirection] = useState<"sent" | "received">("sent");
  const [text, setText] = useState("");
  const [date, setDate] = useState(todayIST());
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Today = now; an earlier date is stored as noon IST that day.
    const occurred_at = date === todayIST() ? undefined : `${date}T12:00:00+05:30`;
    if (await add({ direction, text, occurred_at })) close();
  };
  return (
    <form onSubmit={submit} className="rise space-y-3 border-b border-slate-200 pb-5">
      <textarea className="input" rows={3} aria-label="Message" autoFocus placeholder="Paste what you sent or what they replied" value={text} onChange={e => setText(e.target.value)} required />
      <div className="flex flex-wrap items-center gap-2">
        <select className="input w-auto" aria-label="Who wrote it" value={direction} onChange={e => setDirection(e.target.value as "sent" | "received")}>
          <option value="sent">I sent</option>
          <option value="received">They replied</option>
        </select>
        <input type="date" className="input w-auto" aria-label="Date" value={date} max={todayIST()} onChange={e => setDate(e.target.value)} />
        <button className="btn">Add</button>
        <button type="button" className="btn-light" onClick={close}>Cancel</button>
      </div>
    </form>
  );
}

function Question({ text, yes, no, answer }: { text: React.ReactNode; yes: string; no: string; answer: (yes: boolean) => void }) {
  return (
    <div className="rise space-y-3 rounded-2xl border-l-4 border-amber-400 bg-amber-50 px-5 py-4 text-sm text-slate-800">
      <p>{text}</p>
      <div className="flex flex-wrap gap-2">
        <button className="btn" onClick={() => answer(true)}>{yes}</button>
        <button className="btn-light" onClick={() => answer(false)}>{no}</button>
      </div>
    </div>
  );
}

// "on 28 Nov 2026, 4:10 pm from a screenshot by HoD on Telegram" / "... added by hand"
function addedWhen(d: { created_at: string; uploads: UploadBrief[] }) {
  const u = d.uploads[0];
  if (!u) return `on ${fmtDate(d.created_at)}, by hand`;
  return `on ${fmtDate(u.created_at)} from a screenshot by ${u.uploaded_by_name} ${u.source === "telegram" ? "on Telegram" : "on the website"}`;
}
