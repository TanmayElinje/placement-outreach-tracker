import { useState } from "react";
import { api, useLive } from "./api";
import { Bars, Columns, overTime, toResult, type Timeline } from "./Charts";

export type Numbers = {
  contacted: number; replied: number; moved_offline: number; pending_requests: number;
  closed_by_outcome: Record<string, number>; by_status: Record<string, number>;
};

// Tiles get the same colour as their bars, as a stripe on the left.
const STRIPE: Record<string, string> = { "Contacted": "border-l-violet-600", "Replied": "border-l-pink-600",
  "Moved offline": "border-l-amber-500", "Pending requests": "border-l-violet-400" };

export function Tile({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <div className={`card border-l-4 ${STRIPE[label] ?? "border-l-zinc-300"}`} style={{ printColorAdjust: "exact" }}>
      <div className="text-sm text-zinc-600">{label}</div>
      <div className="text-3xl font-bold text-violet-900">{value}</div>
      {hint && <div className="text-xs text-zinc-500">{hint}</div>}
    </div>
  );
}

export function Dashboard() {
  // Opens on this month (IST), so the figures start afresh each month. "" = all time.
  const thisMonth = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const [n, setN] = useState<(Numbers & { timeline: Timeline }) | null>(null);
  useLive(() => api<Numbers & { timeline: Timeline }>(`/dashboard${month ? `?month=${month}` : ""}`).then(setN, () => {}), [month]);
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
        <Columns title={`Contacts added, by ${n.timeline.step}`} points={overTime(n.timeline, "added")} />
        <Bars title={`From contact to result (${period})`} rows={toResult(n)} />
        <Bars title={`Closed (${period}), by outcome`} rows={Object.entries(n.closed_by_outcome)} />
        <Bars title={`Contacts by status, ${asOf}`} rows={Object.entries(n.by_status)} />
      </div>
    </div>
  );
}
