import { useState } from "react";
import { Waiting } from "./Art";
import { api, todayIST, useKept, useLive } from "./api";
import { ChartSet, type Timeline } from "./Charts";
import { useReport } from "./Report";

export const lastDay = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
};

export type Numbers = {
  contacted: number; replied: number; moved_offline: number; pending_requests: number;
  closed_by_outcome: Record<string, number>; by_status: Record<string, number>;
};

export function Dashboard({ staff }: { staff: boolean }) {
  // Opens on this month (IST), so the figures start afresh each month. "" = all time.
  const thisMonth = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const [n, setN] = useKept<Numbers & { timeline: Timeline }>(`dashboard/${month}`);
  useLive(() => api<Numbers & { timeline: Timeline }>(`/dashboard${month ? `?month=${month}` : ""}`).then(setN, () => {}), [month]);
  const period = month
    ? new Date(month + "-01T00:00:00").toLocaleDateString("en-IN", { month: "long", year: "numeric" })
    : "all time";

  // All time: from the first contact (the chart's first bar) to today.
  const report = useReport(!staff ? null : month ? month + "-01" : n?.timeline.points[0]?.start ?? null,
    month ? lastDay(month) : todayIST(), period);
  const asOf = month && month !== thisMonth ? `end of ${period}` : "right now";

  return (
    <div className="space-y-5">
      <h2 className="hidden font-display text-2xl font-medium print:block">Outreach report: {period}</h2>
      <div className="flex flex-wrap items-end gap-2 print:hidden">
        <label className="label w-48">Month
          <input type="month" className="input mt-1.5" value={month} onChange={e => setMonth(e.target.value)} />
        </label>
        {month !== thisMonth && <button className="btn-light" onClick={() => setMonth(thisMonth)}>This month</button>}
        {month && <button className="btn-light" onClick={() => setMonth("")}>All time</button>}
        {staff && report.buttons}
        {n && <Pending n={n} asOf={asOf} />}
      </div>
      {n ? <ChartSet n={n} timeline={n.timeline} period={period} inTitles asOf={asOf}
        start={month ? month + "-01" : undefined} end={month ? lastDay(month) : undefined} /> : <Waiting />}
      {staff && report.lists}
    </div>
  );
}

/** The one figure that isn't in a chart, and how to read the rest. */
export const Pending = ({ n, asOf }: { n: Numbers; asOf: string }) => (
  <p className="w-full text-sm text-slate-500 sm:ml-auto sm:w-auto sm:text-right">
    <span className="block text-slate-700"><span className="font-semibold text-slate-900 tabular-nums">{n.pending_requests}</span> {n.pending_requests === 1 ? "request" : "requests"} pending {asOf}</span>
    Counts are people, each counted once
  </p>
);
