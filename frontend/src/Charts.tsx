import { openSection, type ChartSection } from "./api";
import { Count } from "./Art";
import { COLOR } from "./Contacts";
import type { Numbers } from "./Dashboard";

// Plain HTML and SVG charts for the dashboard and report, with the numbers written on them. Colours are the stages'
// and outcomes' own (COLOR in Contacts.tsx), always beside a label. They print in colour too.
const ink = { printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" } as const;
const who = (v: number) => v ? " (click to see who)" : "";
const figure = (v: number) => `tabular-nums ${v ? "font-semibold text-slate-900" : "text-slate-400"}`;
type Rows = { title: string; rows: [string, number][]; onPick: (label: string) => void };

const BOX = ["bg-accent-100 text-accent-700", "bg-pink-50 text-pink-700", "bg-amber-50 text-amber-700", "bg-emerald-50 text-emerald-700"];

/** Contacted to a drive or hire: a box for each stage, in its colour. */
function Stages({ title, rows, onPick }: Rows) {
  const first = rows[0][1];
  return (
    <section className="break-inside-avoid">
      <h2 className="mb-3 font-semibold">{title}</h2>
      <div className="grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-4 print:grid-cols-4 print:gap-3">
        {rows.map(([label, v], i) => (
          <button key={label} type="button" disabled={!v} onClick={() => onPick(label)} title={`${label}: ${v}${who(v)}`} style={ink}
            className={`flex cursor-pointer flex-col rounded-2xl border border-current/20 p-5 text-left shadow-sm transition-colors duration-150 enabled:hover:border-current/60 disabled:cursor-default sm:p-6 print:p-4 ${BOX[i]}`}>
            <span className="block text-sm font-medium text-slate-700">{label}</span>
            <span className="mt-3 block font-display text-5xl leading-none tabular-nums"><Count value={v} /></span>
            <span className="mt-3 block text-sm text-slate-500">
              {i === 0 ? "Request sent or messaged" : first ? `${Math.round((100 * v) / first)}% of contacted` : ""}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

/** How everyone is spread over the statuses: one bar, and the figures under it. */
function Spread({ title, rows, onPick }: Rows) {
  return (
    <section className="card break-inside-avoid sm:p-6">
      <h2 className="font-semibold">{title}</h2>
      <div className="grow-x mt-4 flex h-8 gap-0.5 overflow-hidden rounded-lg bg-slate-100">
        {rows.filter(([, v]) => v).map(([label, v]) => (
          <button key={label} type="button" tabIndex={-1} aria-hidden="true" onClick={() => onPick(label)} title={`${label}: ${v}${who(v)}`}
            className={`min-w-1 cursor-pointer transition-opacity duration-150 hover:opacity-80 ${COLOR[label]}`} style={{ ...ink, flexGrow: v, flexBasis: 0 }} />
        ))}
      </div>
      <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-4">
        {rows.map(([label, v]) => (
          <button key={label} type="button" disabled={!v} onClick={() => onPick(label)}
            className="-mx-2 flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm transition-colors duration-150 enabled:hover:bg-accent-50 disabled:cursor-default">
            <span className={`size-2.5 shrink-0 rounded-full ${COLOR[label]}`} style={ink} />
            <span className="flex-1">{label}</span>
            <span className={figure(v)}>{v}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

/** A list, each line with a thin bar. */
function Bars({ title, rows, onPick }: Rows) {
  const max = Math.max(1, ...rows.map(([, v]) => v));
  return (
    <section className="card break-inside-avoid sm:p-6">
      <h2 className="mb-3 font-semibold">{title}</h2>
      {rows.map(([label, v]) => (
        <button key={label} type="button" disabled={!v} onClick={() => onPick(label)} title={`${label}: ${v}${who(v)}`}
          className="-mx-2 block w-[calc(100%+1rem)] cursor-pointer rounded-lg px-2 py-1.5 text-left text-sm transition-colors duration-150 enabled:hover:bg-accent-50 disabled:cursor-default">
          <span className="flex justify-between gap-3"><span>{label}</span><span className={figure(v)}>{v}</span></span>
          <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-slate-100" style={ink}>
            {v > 0 && <span className={`grow-x block h-full min-w-1.5 rounded-full ${COLOR[label]}`} style={{ ...ink, width: `${(100 * v) / max}%` }} />}
          </span>
        </button>
      ))}
    </section>
  );
}

/** Columns over time. Labels under the first, middle and last column; the peak value on its column. */
function Columns({ title, points, onPick }: { title: string; points: { label: string; value: number }[]; onPick: (i: number) => void }) {
  const max = Math.max(1, ...points.map(p => p.value));
  const peak = points.findIndex(p => p.value === max);
  const shown = new Set([0, Math.floor((points.length - 1) / 2), points.length - 1]);
  return (
    <section className="card flex break-inside-avoid flex-col sm:p-6">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-semibold">{title}</h2>
        <span className="text-sm text-slate-500 tabular-nums">{points.reduce((n, p) => n + p.value, 0)} in all</span>
      </div>
      {/* Quarter lines behind, quiet enough to look past. */}
      <div className="mt-8 flex min-h-48 flex-1 items-end gap-0.5 border-b border-slate-300 bg-[linear-gradient(to_bottom,var(--color-slate-200)_1px,transparent_1px)] bg-size-[100%_25%] sm:gap-1">
        {points.map((p, i) => (
          <button key={i} type="button" disabled={!p.value} onClick={() => onPick(i)} title={`${p.label}: ${p.value}${who(p.value)}`}
            className="group relative min-w-0 flex-1 cursor-pointer self-stretch disabled:cursor-default">
            {p.value > 0 && <span className={`grow-y absolute inset-x-0 bottom-0 mx-auto max-w-10 rounded-t transition-colors duration-150 group-hover:bg-accent-700 ${i === peak ? "bg-accent-600" : "bg-accent-400"}`}
              style={{ ...ink, height: `${(100 * p.value) / max}%`, "--i": i } as React.CSSProperties} />}
            {i === peak && p.value > 0 &&
              <span className="absolute -top-6 left-1/2 -translate-x-1/2 text-sm font-semibold text-slate-900 tabular-nums">{p.value}</span>}
          </button>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-xs text-slate-500">
        {points.map((p, i) => shown.has(i) && <span key={i}>{p.label}</span>)}
      </div>
    </section>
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

/** The charts of the Dashboard and the report. Every figure opens Contacts with the people it counts.
 *  start/end: the period's IST dates (none = all time); `period` names it ("December 2026"), shown in titles
 *  when `inTitles`; `asOf` says when the status counts are from. */
export function ChartSet({ n, timeline, start, end, period, inTitles, asOf }: {
  n: Numbers; timeline: Timeline; start?: string; end?: string; period: string; inTitles: boolean; asOf: string;
}) {
  const suffix = inTitles ? `, ${period}` : "";
  const open = (s: Omit<ChartSection, "start" | "end">, from = start, to = end) => openSection({ ...s, start: from, end: to });
  const points = overTime(timeline, "added");
  return (
    <div className="space-y-5">
      <Stages title={`From contact to result${suffix}`} rows={toResult(n)} onPick={key => key === "Drive or hired"
        ? open({ kind: "outcome", key, label: `Closed with a drive or hire, ${period}` })
        : open({ kind: "reached", key, label: `${key === "Contacted" ? "Contacted (request sent or messaged)" : key}, ${period}` })} />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem] print:grid-cols-[minmax(0,1fr)_15rem]">
        <Columns title={`Contacts added, by ${timeline.step}`} points={points} onPick={i => {
          const first = timeline.points[i].start;
          const last = timeline.step === "day" ? first : timeline.step === "week" ? day(first, 6) : monthEnd(first);
          open({ kind: "added", key: "", label: `Added ${timeline.step === "day" ? "on" : "in"} ${points[i].label}` },
            start && start > first ? start : first, end && end < last ? end : last);
        }} />
        <Bars title={`Closed${suffix}`} rows={Object.entries(n.closed_by_outcome)}
          onPick={key => open({ kind: "outcome", key, label: `Closed – ${key}, ${period}` })} />
      </div>
      <Spread title={`Contacts by status, ${asOf}`} rows={Object.entries(n.by_status)}
        onPick={key => open({ kind: "status", key, label: `${key}, ${asOf}` })} />
    </div>
  );
}
