import { openSection, type ChartSection } from "./api";
import type { Numbers } from "./Dashboard";

// Plain HTML bar charts for the dashboard and report, with the numbers written on them and a hover
// tooltip on every bar. They print in colour too.
// Colours follow the status badges (grey = not started, violet = in progress, pink = replied,
// amber = moved offline) and outcomes by meaning (green = good result, red = no, grey = nothing came of it).
// Every bar is labelled, so colour is never the only way to tell them apart.
export const COLOR: Record<string, string> = {
  "New": "bg-zinc-400", "Request sent": "bg-violet-400", "Connected": "bg-violet-500", "Contacted": "bg-violet-600",
  "Messaged": "bg-violet-700", "Replied": "bg-pink-600", "Moved offline": "bg-amber-500", "On hold": "bg-zinc-500",
  "Closed": "bg-stone-400", "Drive or hired": "bg-emerald-600", "Drive happened": "bg-emerald-600", "Hired": "bg-emerald-700",
  "Not hiring": "bg-red-500", "No response": "bg-zinc-400", "Wrong person": "bg-orange-400",
  "Company engaged via another contact": "bg-sky-500",
};
const ink = { printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" } as const;

/** Horizontal bars with the label on the left and the value on the right. */
export function Bars({ title, rows, onPick }: { title: string; rows: [string, number][]; onPick?: (label: string) => void }) {
  const max = Math.max(1, ...rows.map(([, v]) => v));
  return (
    <div className="card break-inside-avoid">
      <h2 className="mb-3 font-semibold">{title}</h2>
      <div className="space-y-1.5">
        {rows.map(([label, v]) => (
          <button key={label} type="button" disabled={!onPick || !v} onClick={() => onPick?.(label)}
            className="grid w-full grid-cols-[10rem_1fr_2.5rem] items-center gap-2 rounded text-left text-sm enabled:cursor-pointer enabled:hover:bg-violet-50"
            title={`${label}: ${v}${onPick && v ? " (click to see who)" : ""}`}>
            <span className="truncate">{label}</span>
            <div className="h-4">
              {v > 0 && <div className={`h-full rounded-r ${COLOR[label] ?? "bg-violet-600"}`} style={{ ...ink, width: `${(100 * v) / max}%`, minWidth: 4 }} />}
            </div>
            <span className={`text-right tabular-nums ${v ? "font-medium" : "text-zinc-400"}`}>{v}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Columns over time. Labels under the first, middle and last column; the peak value on its column. */
export function Columns({ title, points, onPick }: {
  title: string; points: { label: string; value: number }[]; onPick?: (i: number) => void;
}) {
  const max = Math.max(1, ...points.map(p => p.value));
  const peak = points.findIndex(p => p.value === max);
  const shown = new Set([0, Math.floor((points.length - 1) / 2), points.length - 1]);
  return (
    <div className="card break-inside-avoid">
      <h2 className="mb-3 font-semibold">{title}</h2>
      <div className="flex h-36 items-end gap-0.5 border-b border-zinc-300 pt-5">
        {points.map((p, i) => (
          <button key={i} type="button" disabled={!onPick || !p.value} onClick={() => onPick?.(i)}
            className="relative flex h-full flex-1 items-end enabled:cursor-pointer hover:bg-violet-50"
            title={`${p.label}: ${p.value}${onPick && p.value ? " (click to see who)" : ""}`}>
            {p.value > 0 && <div className="w-full rounded-t bg-violet-600" style={{ ...ink, height: `${(100 * p.value) / max}%` }} />}
            {i === peak && max > 0 && points.some(q => q.value) &&
              <span className="absolute -top-5 left-1/2 -translate-x-1/2 text-xs font-medium tabular-nums">{p.value}</span>}
          </button>
        ))}
      </div>
      <div className="mt-1 flex text-xs text-zinc-500">
        {points.map((p, i) => <span key={i} className="flex-1 overflow-visible whitespace-nowrap text-center">{shown.has(i) ? p.label : ""}</span>)}
      </div>
    </div>
  );
}

export type Timeline = { step: "day" | "week" | "month"; points: { start: string; contacted: number; added: number }[] };

/** Column labels: "5 Dec" for days, "w/c 1 Dec" for weeks (week commencing Monday), "Dec 26" for months. */
export const overTime = (t: Timeline, key: "contacted" | "added") => t.points.map(p => {
  const d = new Date(p.start + "T00:00:00");
  const label = t.step === "month" ? d.toLocaleDateString("en-IN", { month: "short", year: "2-digit" })
    : (t.step === "week" ? "w/c " : "") + d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  return { label, value: p[key] };
});

/** Contacted -> replied -> moved offline -> drive or hired. */
export const toResult = (n: { contacted: number; replied: number; moved_offline: number; closed_by_outcome: Record<string, number> }):
  [string, number][] => [["Contacted", n.contacted], ["Replied", n.replied], ["Moved offline", n.moved_offline],
  ["Drive or hired", (n.closed_by_outcome["Drive happened"] ?? 0) + (n.closed_by_outcome["Hired"] ?? 0)]];

const day = (iso: string, add = 0) => {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + add);
  return d.toISOString().slice(0, 10);
};
const monthEnd = (iso: string) => { const d = new Date(iso.slice(0, 7) + "-01T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + 1); return day(d.toISOString().slice(0, 10), -1); };

/** The four charts of the Dashboard and the report. Every bar opens Contacts with the people it counts.
 *  start/end: the period's IST dates (none = all time); `period` names it ("December 2026"), shown in titles
 *  when `inTitles`; `asOf` says when the status counts are from. */
export function ChartSet({ n, timeline, start, end, period, inTitles, asOf }: {
  n: Numbers; timeline: Timeline; start?: string; end?: string; period: string; inTitles: boolean; asOf: string;
}) {
  const suffix = inTitles ? ` (${period})` : "";
  const open = (s: Omit<ChartSection, "start" | "end">, from = start, to = end) => openSection({ ...s, start: from, end: to });
  const points = overTime(timeline, "added");
  return (
    <div className="grid gap-4 md:grid-cols-2 print:grid-cols-2">
      <Columns title={`Contacts added, by ${timeline.step}`} points={points} onPick={i => {
        const first = timeline.points[i].start;
        const last = timeline.step === "day" ? first : timeline.step === "week" ? day(first, 6) : monthEnd(first);
        open({ kind: "added", key: "", label: `Added ${timeline.step === "day" ? "on" : "in"} ${points[i].label}` },
          start && start > first ? start : first, end && end < last ? end : last);
      }} />
      <Bars title={`From contact to result${suffix}`} rows={toResult(n)} onPick={key => key === "Drive or hired"
        ? open({ kind: "outcome", key, label: `Closed with a drive or hire, ${period}` })
        : open({ kind: "reached", key, label: `${key === "Contacted" ? "Contacted (request sent or messaged)" : key}, ${period}` })} />
      <Bars title={`Closed${suffix}, by outcome`} rows={Object.entries(n.closed_by_outcome)}
        onPick={key => open({ kind: "outcome", key, label: `Closed – ${key}, ${period}` })} />
      <Bars title={`Contacts by status, ${asOf}`} rows={Object.entries(n.by_status)}
        onPick={key => open({ kind: "status", key, label: `${key}, ${asOf}` })} />
    </div>
  );
}
