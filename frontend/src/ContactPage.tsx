import { useEffect, useState } from "react";
import { api, useLive, openedFrom, ApiError, fmtDate, fmtDay, go, OUTCOMES, STATUSES, todayIST, type ContactDetail,
  type StatusResult, type Suggestion, type UploadBrief } from "./api";
import { StatusBadge } from "./Contacts";
import { Screenshot } from "./Screenshot";

// readOnly (the HoD): everything is shown, but nothing can be changed.
export function ContactPage({ id, readOnly = false }: { id: number; readOnly?: boolean }) {
  const [c, setC] = useState<ContactDetail | null>(null);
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
      if (path === "/status") setSuggestion(res.suggestion);
      return true;
    }
    catch (e) {
      const err = e as ApiError;
      setError({ msg: err.message, existingId: err.body?.existing_id });
      return false;
    }
  };

  if (!c) return error ? <p className="text-red-600">{error.msg}</p> : null;

  // Back to the list this contact was opened from, and the next one on it.
  const list = openedFrom();
  const at = list ? list.ids.indexOf(id) : -1;
  const back = at >= 0 ? list! : { label: "Contacts", back: "#/contacts", ids: [] };
  const next = at >= 0 ? list!.ids[at + 1] : undefined;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 text-sm font-medium">
        <a href={back.back} className="text-violet-700 hover:underline">← {back.label}</a>
        {at >= 0 && (
          <span className="flex items-center gap-3">
            <span className="text-zinc-500">{at + 1} of {back.ids.length}</span>
            {next !== undefined
              ? <a href={`#/contacts/${next}`} className="btn-light py-1.5">Next →</a>
              : <span className="text-zinc-500">Last one</span>}
          </span>
        )}
      </div>
      {error && (
        <p className="sticky top-0 z-10 rounded-lg border border-red-200 bg-red-50 p-2.5 text-sm text-red-700">
          {error.msg}{" "}
          {error.existingId && <a className="link" href={`#/contacts/${error.existingId}`}>Open that contact</a>}
        </p>
      )}

      <Summary c={c} readOnly={readOnly} save={fields => run("", fields, "PATCH")} />
      {!readOnly && c.status === "New" && c.profile_url && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-violet-200 bg-violet-50 p-3.5 text-sm">
          <span>Profile found. Sent them a connection request?</span>
          <button className="btn py-1.5" onClick={() => run("/status", { status: "Request sent" })}>Mark Request sent</button>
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

      {/* Phones: status first. Wide screens: activity on the left, status on the right. */}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <StatusCard c={c} readOnly={readOnly} change={body => run("/status", body)}
          nudge={() => run("/nudge", undefined)} setDate={on => run("/follow-up", { on })} />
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
  return (
    <div className="card">
      <div className="flex gap-4">
        {first && (
          <div className="shrink-0">
            <Screenshot uploadId={first.id} className="block"
              imgClassName="h-28 w-20 rounded-lg border border-zinc-200 bg-zinc-100 object-cover object-[50%_18%] sm:h-32 sm:w-24" />
            {c.uploads.length > 1 && (
              <div className="mt-1 flex gap-1">
                {c.uploads.slice(1).map(u => (
                  <Screenshot key={u.id} uploadId={u.id} className="block"
                    imgClassName="h-10 w-7 rounded border border-zinc-200 object-cover object-top" />
                ))}
              </div>
            )}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-bold tracking-tight">{c.name}</h1>
              <StatusBadge c={c} />
            </div>
            {!editing && !readOnly && (
              <div className="flex gap-4">
                <button className="text-sm font-medium text-violet-700 hover:underline" onClick={() => setEditing(true)}>Edit details</button>
                <button className="text-sm font-medium text-red-700 hover:underline" onClick={() => {
                  if (!confirm(`Delete ${c.name}? Their messages and status history are deleted too. This can't be undone.`)) return;
                  api(`/contacts/${c.id}`, "DELETE").then(() => go("/contacts"), e => alert(e.message));
                }}>Delete</button>
              </div>
            )}
          </div>
          <p className="mt-0.5 text-zinc-600">
            {c.designation && <>{c.designation} @ </>}
            <a className="font-medium text-zinc-800 hover:text-violet-700 hover:underline" href={`#/companies/${c.company.id}`}
              title={`Everyone at ${c.company.name}`}>{c.company.name}</a>
          </p>
          {c.uploads.length > 0 && (
            <p className="mt-1 text-xs text-zinc-500">
              From a screenshot by {c.uploaded_by.join(", ")} · {fmtDate(first.created_at)}
              {c.uploads.some(u => u.unclear) && <span className="ml-1.5 font-medium text-amber-700">· Image was unclear, check the details</span>}
            </p>
          )}
        </div>
      </div>

      {editing ? (
        <EditDetails c={c} save={save} close={() => setEditing(false)} />
      ) : (
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-3 border-t border-zinc-100 pt-4">
          {c.profile_url ? (
            <>
              <a className="btn" href={c.profile_url} target="_blank" rel="noreferrer">Open LinkedIn profile ↗</a>
              {!readOnly && <span className="text-xs text-zinc-500">Wrong person? Search again:{" "}
                <a className="link" href={c.search_url} target="_blank" rel="noreferrer">LinkedIn</a>{" · "}
                <a className="link" href={c.search_name_url} target="_blank" rel="noreferrer">name only</a>{" · "}
                <a className="link" href={c.google_url} target="_blank" rel="noreferrer">Google</a>
              </span>}
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <a className="btn" href={c.search_url} target="_blank" rel="noreferrer">Search on LinkedIn ↗</a>
                <span className="text-xs text-zinc-500">or try{" "}
                  <a className="link" href={c.search_name_url} target="_blank" rel="noreferrer">name only</a>{" · "}
                  <a className="link" href={c.google_url} target="_blank" rel="noreferrer">Google</a>
                </span>
              </div>
              {!readOnly && <form className="flex min-w-[16rem] flex-1 gap-2"
                onSubmit={async e => { e.preventDefault(); if (await save({ profile_url: url })) setUrl(""); }}>
                <input className="input" placeholder="Found them? Paste the profile link" value={url} onChange={e => setUrl(e.target.value)} required />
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
    <label className="block text-sm font-medium text-zinc-600">{label}
      <input className="input mt-1" value={f[k]} placeholder={placeholder} onChange={e => setF({ ...f, [k]: e.target.value })} />
    </label>
  );
  return (
    <form className="mt-4 space-y-3 border-t border-zinc-100 pt-4"
      onSubmit={async e => { e.preventDefault(); if (await save(f)) close(); }}>
      <div className="grid gap-3 sm:grid-cols-2">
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

/** Status, its follow-up questions, and reminders: everything about "what happens next". */
function StatusCard({ c, change, nudge, setDate, readOnly }: {
  c: ContactDetail; readOnly: boolean; change: (b: object) => Promise<boolean>; nudge: () => void; setDate: (on: string | null) => void;
}) {
  const [asking, setAsking] = useState<"Closed" | "Moved offline" | null>(null);
  const [note, setNote] = useState("");
  const pick = (s: string) => {
    if (s === "Closed" || s === "Moved offline") { setAsking(s); setNote(c.offline_note ?? ""); }
    else { setAsking(null); change({ status: s }); }
  };

  let reminder = "No reminder set.";
  if (c.follow_up_on) reminder = `Reminder on ${fmtDay(c.follow_up_on)} (your date).`;
  else if (c.next_reminder_on) reminder = `No reply yet. Reminder to nudge on ${fmtDay(c.next_reminder_on)}.`;
  else if (c.auto_close_on) reminder = `Nudged twice. Closes as No response on ${fmtDay(c.auto_close_on)} if there's no reply.`;

  if (readOnly) return (
    <div className="card space-y-3 text-sm lg:col-start-2 lg:row-start-1">
      <h2 className="font-semibold">Status</h2>
      <StatusBadge c={c} />
      {c.offline_note && <p className="text-zinc-600"><span className="font-medium">Offline note:</span> {c.offline_note}</p>}
      <p className="border-t border-zinc-100 pt-3 text-zinc-700">{reminder}</p>
    </div>
  );

  return (
    <div className="card space-y-4 lg:col-start-2 lg:row-start-1">
      <div>
        <h2 className="mb-2 font-semibold">Status</h2>
        <div className="flex flex-wrap gap-1.5">
          {STATUSES.map(s => (
            <button key={s} onClick={() => pick(s)}
              className={`rounded-full px-3 py-1.5 text-sm transition-colors ${s === c.status
                ? "bg-violet-700 font-semibold text-white"
                : "bg-zinc-100 text-zinc-700 hover:bg-violet-50 hover:text-violet-800"}`}>
              {s}
            </button>
          ))}
        </div>
        {asking === "Closed" && (
          <div className="mt-3 rounded-lg bg-zinc-50 p-3">
            <p className="mb-2 text-sm font-medium">How did it end?</p>
            <div className="flex flex-wrap gap-1.5">
              {OUTCOMES.map(o => (
                <button key={o} className="btn-light py-1.5" onClick={async () => { if (await change({ status: "Closed", outcome: o })) setAsking(null); }}>{o}</button>
              ))}
              <button className="px-2 text-sm text-zinc-500 hover:underline" onClick={() => setAsking(null)}>Cancel</button>
            </div>
          </div>
        )}
        {asking === "Moved offline" && (
          <form className="mt-3 flex gap-2 rounded-lg bg-zinc-50 p-3"
            onSubmit={async e => { e.preventDefault(); if (await change({ status: "Moved offline", note })) setAsking(null); }}>
            <input className="input" autoFocus placeholder='Short note, e.g. "Shared HR email"' value={note} onChange={e => setNote(e.target.value)} />
            <button className="btn">Save</button>
          </form>
        )}
        {c.offline_note && !asking && <p className="mt-3 text-sm text-zinc-600"><span className="font-medium">Offline note:</span> {c.offline_note}</p>}
      </div>

      <div className="space-y-3 border-t border-zinc-100 pt-4 text-sm">
        <h2 className="font-semibold">Follow-up</h2>
        <p className="text-zinc-700">{reminder}</p>
        {c.status === "Messaged" && (
          <div className="flex items-center gap-3">
            <button className="btn-light" disabled={c.nudge_count >= 2} onClick={nudge}>Nudged</button>
            <span className="text-zinc-500">{c.nudge_count} of 2 nudges used</span>
          </div>
        )}
        <label className="flex flex-wrap items-center gap-2 text-zinc-700">Follow up on
          <input type="date" className="input w-auto" min={todayIST()} value={c.follow_up_on ?? ""}
            onChange={e => setDate(e.target.value || null)} />
          {c.follow_up_on && <button type="button" className="text-violet-700 hover:underline" onClick={() => setDate(null)}>Clear</button>}
        </label>
      </div>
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
      <div className="mb-4 flex items-center justify-between gap-2 border-b border-zinc-100">
        <div className="flex gap-4">
          {tabs.map(([key, label, n]) => (
            <button key={key} onClick={() => setTab(key)}
              className={`-mb-px border-b-2 pb-2 text-sm font-semibold ${tab === key
                ? "border-violet-700 text-violet-800" : "border-transparent text-zinc-500 hover:text-zinc-800"}`}>
              {label} <span className="font-normal text-zinc-400">{n}</span>
            </button>
          ))}
        </div>
        {tab === "messages" && !logging && !readOnly &&
          <button className="pb-2 text-sm font-medium text-violet-700 hover:underline" onClick={() => setLogging(true)}>+ Log a message</button>}
      </div>

      {tab === "messages" ? (
        <div className="space-y-3">
          {logging && <LogMessage add={add} close={() => setLogging(false)} />}
          {c.interactions.length ? (
            <ul className="space-y-2">
              {c.interactions.slice().reverse().map(m => (
                <li key={m.id} className={`rounded-lg p-3 text-sm ${m.direction === "sent" ? "bg-zinc-100" : "border-l-4 border-violet-500 bg-violet-50"}`}>
                  <div className="mb-0.5 text-xs text-zinc-500">
                    {m.direction === "sent" ? "Sent" : "Received"} · {fmtDate(m.occurred_at)} · logged by {m.logged_by_name}
                  </div>
                  <div className="whitespace-pre-wrap">{m.text}</div>
                </li>
              ))}
            </ul>
          ) : !logging && <p className="empty">{readOnly ? "No messages logged." : "No messages logged. This is optional; status changes are enough."}</p>}
        </div>
      ) : (
        <ol className="relative space-y-3 border-l-2 border-zinc-200 pl-4 text-sm">
          {c.history.slice().reverse().map((h, i) => (
            <li key={i} className="relative">
              <span className="absolute -left-[1.4rem] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-violet-600" />
              <div>{h.from_status ? <>{h.from_status} → </> : "Added as "}<b>{h.to_status}</b></div>
              <div className="text-xs text-zinc-500">{fmtDate(h.changed_at)} · {h.changed_by_name ? `by ${h.changed_by_name}` : "automatically"}</div>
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
    <form onSubmit={submit} className="space-y-2 rounded-lg bg-zinc-50 p-3">
      <textarea className="input" rows={3} autoFocus placeholder="Paste what you sent or what they replied" value={text} onChange={e => setText(e.target.value)} required />
      <div className="flex flex-wrap items-center gap-2">
        <select className="input w-auto" value={direction} onChange={e => setDirection(e.target.value as "sent" | "received")}>
          <option value="sent">I sent</option>
          <option value="received">They replied</option>
        </select>
        <input type="date" className="input w-auto" value={date} max={todayIST()} onChange={e => setDate(e.target.value)} />
        <button className="btn">Add</button>
        <button type="button" className="btn-light" onClick={close}>Cancel</button>
      </div>
    </form>
  );
}

function Question({ text, yes, no, answer }: { text: React.ReactNode; yes: string; no: string; answer: (yes: boolean) => void }) {
  return (
    <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-sm">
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
