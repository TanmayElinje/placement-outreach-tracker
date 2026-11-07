import { useEffect, useState } from "react";
import { api } from "./api";

type Numbers = {
  contacted: number; replied: number; moved_offline: number; pending_requests: number;
  closed_by_outcome: Record<string, number>; by_status: Record<string, number>;
};

function Tile({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <div className="card">
      <div className="text-sm text-gray-600">{label}</div>
      <div className="text-3xl font-semibold">{value}</div>
      {hint && <div className="text-xs text-gray-500">{hint}</div>}
    </div>
  );
}

function Counts({ title, rows }: { title: string; rows: Record<string, number> }) {
  return (
    <div className="card">
      <h2 className="mb-2 font-semibold">{title}</h2>
      <table className="w-full text-sm">
        <tbody>
          {Object.entries(rows).map(([k, v]) => (
            <tr key={k} className="border-t border-gray-100">
              <td className="py-1.5">{k}</td>
              <td className={`py-1.5 text-right tabular-nums ${v ? "font-medium" : "text-gray-400"}`}>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Dashboard() {
  const [month, setMonth] = useState("");  // "" = all time
  const [n, setN] = useState<Numbers | null>(null);
  useEffect(() => { api<Numbers>(`/dashboard${month ? `?month=${month}` : ""}`).then(setN); }, [month]);
  if (!n) return null;
  const period = month
    ? new Date(month + "-01T00:00:00").toLocaleDateString("en-IN", { month: "long", year: "numeric" })
    : "all time";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold">Dashboard</h1>
        <label className="ml-auto flex items-center gap-2 text-sm">Month
          <input type="month" className="input w-auto" value={month} onChange={e => setMonth(e.target.value)} />
        </label>
        {month && <button className="btn-light" onClick={() => setMonth("")}>All time</button>}
      </div>
      <p className="text-sm text-gray-600">Showing {period}. Counts are people, each counted once.</p>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile label="Contacted" value={n.contacted} hint="Request sent or messaged" />
        <Tile label="Replied" value={n.replied} />
        <Tile label="Moved offline" value={n.moved_offline} />
        <Tile label="Pending requests" value={n.pending_requests} hint="Right now, any month" />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Counts title={`Closed (${period}), by outcome`} rows={n.closed_by_outcome} />
        <Counts title="Contacts by status right now" rows={n.by_status} />
      </div>
    </div>
  );
}
