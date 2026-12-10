import { useState } from "react";
import { api, useLive } from "./api";

export type Numbers = {
  contacted: number; replied: number; moved_offline: number; pending_requests: number;
  closed_by_outcome: Record<string, number>; by_status: Record<string, number>;
};

export function Tile({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <div className="card">
      <div className="text-sm text-zinc-600">{label}</div>
      <div className="text-3xl font-bold text-violet-900">{value}</div>
      {hint && <div className="text-xs text-zinc-500">{hint}</div>}
    </div>
  );
}

export function Counts({ title, rows }: { title: string; rows: Record<string, number> }) {
  return (
    <div className="card">
      <h2 className="mb-2 font-semibold">{title}</h2>
      <table className="w-full text-sm">
        <tbody>
          {Object.entries(rows).map(([k, v]) => (
            <tr key={k} className="border-t border-zinc-100">
              <td className="py-1.5">{k}</td>
              <td className={`py-1.5 text-right tabular-nums ${v ? "font-medium" : "text-zinc-400"}`}>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Dashboard() {
  // Opens on this month (IST), so the figures start afresh each month. "" = all time.
  const thisMonth = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const [n, setN] = useState<Numbers | null>(null);
  useLive(() => api<Numbers>(`/dashboard${month ? `?month=${month}` : ""}`).then(setN, () => {}), [month]);
  if (!n) return null;
  const period = month
    ? new Date(month + "-01T00:00:00").toLocaleDateString("en-IN", { month: "long", year: "numeric" })
    : "all time";

  const asOf = month && month !== thisMonth ? `end of ${period}` : "right now";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <label className="ml-auto flex items-center gap-2 text-sm">Month
          <input type="month" className="input w-auto" value={month} onChange={e => setMonth(e.target.value)} />
        </label>
        {month !== thisMonth && <button className="btn-light" onClick={() => setMonth(thisMonth)}>This month</button>}
        {month && <button className="btn-light" onClick={() => setMonth("")}>All time</button>}
      </div>
      <p className="text-sm text-zinc-600">Showing {period}. Counts are people, each counted once.</p>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile label="Contacted" value={n.contacted} hint="Request sent or messaged" />
        <Tile label="Replied" value={n.replied} />
        <Tile label="Moved offline" value={n.moved_offline} />
        <Tile label="Pending requests" value={n.pending_requests} hint={asOf[0].toUpperCase() + asOf.slice(1)} />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Counts title={`Closed (${period}), by outcome`} rows={n.closed_by_outcome} />
        <Counts title={`Contacts by status, ${asOf}`} rows={n.by_status} />
      </div>
    </div>
  );
}
