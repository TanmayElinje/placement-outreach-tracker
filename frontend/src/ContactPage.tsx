import { useEffect, useState } from "react";
import { api, ApiError, fmtDate, fmtDay, go, OUTCOMES, STATUSES, todayIST, type ContactDetail,
  type StatusResult, type Suggestion } from "./api";
import { StatusBadge } from "./Contacts";
import { Screenshot } from "./Screenshot";

export function ContactPage({ id }: { id: number }) {
  const [c, setC] = useState<ContactDetail | null>(null);
  const [error, setError] = useState<{ msg: string; existingId?: number } | null>(null);
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);

  useEffect(() => {
    setSuggestion(null);
    api<ContactDetail>(`/contacts/${id}`).then(setC, e => setError({ msg: e.message }));
  }, [id]);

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

  if (!c) return error ? <p className="text-rose-600">{error.msg}</p> : null;

  return (
    <div className="space-y-4">
      <div>
        <a href="#/contacts" className="text-sm font-medium text-teal-700 hover:underline">← Contacts</a>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold tracking-tight">{c.name}</h1>
          <StatusBadge c={c} />
        </div>
        <p className="mt-1 text-sm text-stone-500">{[c.designation, c.company.name].filter(Boolean).join(" @ ")}</p>
      </div>
      {error && (
        <p className="sticky top-0 z-10 rounded border border-rose-200 bg-rose-50 p-2 text-sm text-rose-700">
          {error.msg}{" "}
          {error.existingId && <a className="link" href={`#/contacts/${error.existingId}`}>Open that contact</a>}
        </p>
      )}
      {suggestion && (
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
      {c.suggested_company && (
        <Question text={<>The screenshot says “{c.company.name}”. Is that the same company as <b>{c.suggested_company.name}</b>?</>}
          yes={`Yes, use ${c.suggested_company.name}`} no={`No, keep ${c.company.name}`}
          answer={yes => run("/company-suggestion", { yes })} />
      )}
      {c.duplicate_of && (
        <Question
          text={<>This may be the same person as <a className="link" href={`#/contacts/${c.duplicate_of.id}`}>{c.duplicate_of.name}</a>{" "}
            ({c.duplicate_of.company.name}, {c.duplicate_of.status}).</>}
          yes="Same person: merge" no="Different people"
          answer={async yes => {
            const kept = await api<ContactDetail>(`/contacts/${id}/duplicate`, "POST", { yes }).catch(e => { setError({ msg: e.message }); return null; });
            if (kept) { setC(kept); if (kept.id !== id) go(`/contacts/${kept.id}`); }
          }} />
      )}
      <div className="grid gap-4 md:grid-cols-2">
        <Details c={c} save={fields => run("", fields, "PATCH")} />
        <div className="space-y-4">
          <StatusPanel c={c} change={body => run("/status", body)} />
          <FollowUp c={c} nudge={() => run("/nudge", undefined)} setDate={on => run("/follow-up", { on })} />
          {c.uploads.length > 0 && (
            <div className="card space-y-3">
              <div className="flex items-baseline justify-between">
                <h2 className="font-semibold">Screenshot{c.uploads.length > 1 && "s"}</h2>
                <span className="text-xs text-stone-500">Click to enlarge</span>
              </div>
              {c.uploads.some(u => u.unclear) &&
                <p className="rounded-lg bg-amber-50 px-2.5 py-1.5 text-sm text-amber-800">The image was unclear; check the details.</p>}
              <div className={`grid gap-3 ${c.uploads.length > 1 ? "grid-cols-2" : ""}`}>
                {c.uploads.map(u => (
                  <Screenshot key={u.id} uploadId={u.id} className="block"
                    imgClassName={`w-full rounded-lg border border-stone-200 bg-stone-100 object-cover object-[50%_18%] ${c.uploads.length > 1 ? "h-40" : "h-64"}`}>
                    <span className="mt-1.5 block text-xs text-stone-500">{u.uploaded_by_name} · {fmtDate(u.created_at)}</span>
                  </Screenshot>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
      <Messages c={c} add={async (body) => {
        try { await api(`/contacts/${id}/interactions`, "POST", body); setC(await api(`/contacts/${id}`)); return true; }
        catch (e: any) { setError({ msg: e.message }); return false; }
      }} />
      <div className="card">
        <h2 className="mb-2 font-semibold">Status history</h2>
        <ul className="space-y-1 text-sm">
          {c.history.slice().reverse().map((h, i) => (
            <li key={i}>
              <span className="text-stone-500">{fmtDate(h.changed_at)}</span> · {h.from_status ? `${h.from_status} → ` : "Added as "}
              <b>{h.to_status}</b> <span className="text-stone-500">{h.changed_by_name ? `by ${h.changed_by_name}` : "automatically"}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function Details({ c, save }: { c: ContactDetail; save: (f: object) => Promise<boolean> }) {
  const init = { name: c.name, designation: c.designation, company: c.company.name, profile_url: c.profile_url ?? "" };
  const [f, setF] = useState(init);
  useEffect(() => setF(init), [c]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = JSON.stringify(f) !== JSON.stringify(init);
  const field = (k: keyof typeof f, label: string, placeholder = "") => (
    <label className="block text-sm text-stone-600">{label}
      <input className="input text-stone-900" value={f[k]} placeholder={placeholder} onChange={e => setF({ ...f, [k]: e.target.value })} />
    </label>
  );
  return (
    <div className="card space-y-3">
      <h2 className="font-semibold">Details</h2>
      {field("name", "Name")}
      {field("designation", "Designation")}
      <div>
        {field("company", "Company")}
        <a className="text-xs text-stone-500 underline" href={`#/companies/${c.company.id}`}>See all at {c.company.name}</a>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <a className="btn-light" href={c.search_url} target="_blank" rel="noreferrer">Search on LinkedIn ↗</a>
        <span className="text-xs text-stone-500">Not found? Try
          {" "}<a className="link" href={c.search_name_url} target="_blank" rel="noreferrer">name only</a>
          {" "}or{" "}<a className="link" href={c.google_url} target="_blank" rel="noreferrer">Google</a>
        </span>
      </div>
      {field("profile_url", "Profile URL", "Paste the LinkedIn profile link")}
      {c.profile_url && <a className="link text-sm" href={c.profile_url} target="_blank" rel="noreferrer">Open profile ↗</a>}
      <div><button className="btn" disabled={!dirty} onClick={() => save(f)}>Save</button></div>
    </div>
  );
}

function StatusPanel({ c, change }: { c: ContactDetail; change: (b: object) => Promise<boolean> }) {
  const [asking, setAsking] = useState<"Closed" | "Moved offline" | null>(null);
  const [note, setNote] = useState("");
  const pick = (s: string) => {
    if (s === "Closed" || s === "Moved offline") { setAsking(s); setNote(c.offline_note ?? ""); }
    else { setAsking(null); change({ status: s }); }
  };
  return (
    <div className="card space-y-3">
      <h2 className="font-semibold">Status</h2>
      {c.offline_note && <p className="text-sm text-stone-600">Offline note: {c.offline_note}</p>}
      <div className="flex flex-wrap gap-2">
        {STATUSES.map(s => (
          <button key={s} onClick={() => pick(s)}
            className={s === c.status ? "btn" : "btn-light"}>{s}</button>
        ))}
      </div>
      {asking === "Closed" && (
        <div className="space-y-2 rounded bg-stone-50 p-3">
          <p className="text-sm">Outcome:</p>
          <div className="flex flex-wrap gap-2">
            {OUTCOMES.map(o => (
              <button key={o} className="btn-light" onClick={async () => { if (await change({ status: "Closed", outcome: o })) setAsking(null); }}>{o}</button>
            ))}
          </div>
        </div>
      )}
      {asking === "Moved offline" && (
        <form className="flex gap-2 rounded bg-stone-50 p-3"
          onSubmit={async e => { e.preventDefault(); if (await change({ status: "Moved offline", note })) setAsking(null); }}>
          <input className="input" autoFocus placeholder='Short note, e.g. "Shared HR email"' value={note} onChange={e => setNote(e.target.value)} />
          <button className="btn">Save</button>
        </form>
      )}
    </div>
  );
}

function FollowUp({ c, nudge, setDate }: { c: ContactDetail; nudge: () => void; setDate: (on: string | null) => void }) {
  let info = "No reminder set.";
  if (c.follow_up_on) info = `Reminder on ${fmtDay(c.follow_up_on)} (your date).`;
  else if (c.next_reminder_on) info = `No reply yet. Reminder to nudge on ${fmtDay(c.next_reminder_on)}.`;
  else if (c.auto_close_on) info = `Nudged twice. If there's no reply, it closes as No response on ${fmtDay(c.auto_close_on)}.`;
  return (
    <div className="card space-y-3 text-sm">
      <h2 className="font-semibold">Follow-up</h2>
      <p className="text-stone-700">{info}</p>
      {c.status === "Messaged" && (
        <div className="flex items-center gap-2">
          <button className="btn-light" disabled={c.nudge_count >= 2} onClick={nudge}>Nudged</button>
          <span className="text-stone-500">{c.nudge_count} of 2 nudges used</span>
        </div>
      )}
      <label className="flex flex-wrap items-center gap-2">Follow up on
        <input type="date" className="input w-auto" min={todayIST()} value={c.follow_up_on ?? ""}
          onChange={e => setDate(e.target.value || null)} />
        {c.follow_up_on && <button className="btn-light" onClick={() => setDate(null)}>Clear</button>}
      </label>
    </div>
  );
}

function Messages({ c, add }: { c: ContactDetail; add: (b: object) => Promise<boolean> }) {
  const [direction, setDirection] = useState<"sent" | "received">("sent");
  const [text, setText] = useState("");
  const [date, setDate] = useState(todayIST());
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Today = now; an earlier date is stored as noon IST that day.
    const occurred_at = date === todayIST() ? undefined : `${date}T12:00:00+05:30`;
    if (await add({ direction, text, occurred_at })) { setText(""); setDate(todayIST()); }
  };
  return (
    <div className="card space-y-3">
      <h2 className="font-semibold">Messages <span className="text-sm font-normal text-stone-500">(optional)</span></h2>
      <ul className="space-y-2">
        {c.interactions.map(m => (
          <li key={m.id} className={`rounded p-2 text-sm ${m.direction === "sent" ? "bg-stone-100" : "border-l-4 border-teal-500 bg-teal-50"}`}>
            <div className="text-xs text-stone-500">
              {m.direction === "sent" ? "Sent" : "Received"} · {fmtDate(m.occurred_at)} · logged by {m.logged_by_name}
            </div>
            <div className="whitespace-pre-wrap">{m.text}</div>
          </li>
        ))}
      </ul>
      <form onSubmit={submit} className="space-y-2">
        <textarea className="input" rows={3} placeholder="Paste what you sent or what they replied" value={text} onChange={e => setText(e.target.value)} required />
        <div className="flex flex-wrap items-center gap-2">
          <select className="input w-auto" value={direction} onChange={e => setDirection(e.target.value as "sent" | "received")}>
            <option value="sent">I sent</option>
            <option value="received">They replied</option>
          </select>
          <input type="date" className="input w-auto" value={date} max={todayIST()} onChange={e => setDate(e.target.value)} />
          <button className="btn">Add to timeline</button>
        </div>
      </form>
    </div>
  );
}

function Question({ text, yes, no, answer }: { text: React.ReactNode; yes: string; no: string; answer: (yes: boolean) => void }) {
  return (
    <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">
      <p>{text}</p>
      <div className="flex flex-wrap gap-2">
        <button className="btn" onClick={() => answer(true)}>{yes}</button>
        <button className="btn-light" onClick={() => answer(false)}>{no}</button>
      </div>
    </div>
  );
}
