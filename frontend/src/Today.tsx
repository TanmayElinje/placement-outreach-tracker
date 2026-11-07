import { useEffect, useState } from "react";
import { api, fmtDay, reminderReason, todayIST, type Contact } from "./api";
import { ContactTable, StatusBadge } from "./Contacts";

export function Today() {
  const [data, setData] = useState<{ due: Contact[]; new: Contact[] } | null>(null);
  const load = () => api<{ due: Contact[]; new: Contact[] }>("/today").then(setData);
  useEffect(() => { load(); }, []);
  if (!data) return null;
  const today = todayIST();

  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <h1 className="text-xl font-semibold">Follow-ups due</h1>
        {!data.due.length && <p className="text-sm text-gray-500">Nothing due today.</p>}
        {data.due.map(c => (
          <div key={c.id} className="card flex flex-wrap items-center gap-3 text-sm">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <a className="font-medium text-blue-700" href={`#/contacts/${c.id}`}>{c.name}</a>
                <span className="text-gray-600">{[c.designation, c.company.name].filter(Boolean).join(" @ ")}</span>
                <StatusBadge c={c} />
              </div>
              <p className="mt-1 text-gray-700">{reminderReason(c)}</p>
              {c.next_reminder_on && c.next_reminder_on < today &&
                <p className="text-xs text-red-700">Overdue since {fmtDay(c.next_reminder_on)}</p>}
            </div>
            {c.profile_url && <a className="btn-light" href={c.profile_url} target="_blank" rel="noreferrer">Profile ↗</a>}
            {c.status === "Messaged" && !c.follow_up_on &&
              <button className="btn" onClick={() => api(`/contacts/${c.id}/nudge`, "POST").then(load)}>Nudged</button>}
          </div>
        ))}
      </section>
      <section className="space-y-2">
        <h2 className="text-lg font-semibold">New contacts to process ({data.new.length})</h2>
        <ContactTable rows={data.new} />
      </section>
    </div>
  );
}
