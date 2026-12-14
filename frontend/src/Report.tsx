import { useState } from "react";
import { Icon, Waiting } from "./Art";
import { api, useKept, printPage, saveCsv, fmtDate, todayIST, useLive, type ContactBrief, type UploadBrief } from "./api";
import { lastDay, Pending, type Numbers } from "./Dashboard";
import { ChartSet, overTime, type Timeline } from "./Charts";

type Added = ContactBrief & { created_at: string; uploads: UploadBrief[] };
type Lead = ContactBrief & { offline_note: string | null };
type ReportData = Numbers & { new_contacts: Added[]; results: Lead[]; warm_leads: Lead[]; companies_reached: string[];
  timeline: Timeline;
};
type Cell = string | number;

const statusNow = (c: ContactBrief) => c.closed_outcome ? `Closed: ${c.closed_outcome}` : c.status;
const timeline = (r: ReportData, key: "contacted" | "added") => overTime(r.timeline, key);
const rate = (r: Numbers) => r.contacted ? `${Math.round(100 * r.replied / r.contacted)}%` : "–";

// What came of the month: the report's lists, the same on screen, on paper and in the CSV.
function sections(r: ReportData): [string, string[], Cell[][]][] {
  return [
    ["Results (closed)", ["Name", "Designation", "Company", "Outcome"],
      r.results.map(c => [c.name, c.designation, c.company.name, c.closed_outcome ?? ""])],
    ["Warm leads (replied or moved offline)", ["Name", "Designation", "Company", "Status now", "Note"],
      // Anyone closed this month is already under Results.
      r.warm_leads.filter(c => !r.results.some(x => x.id === c.id)).map(c => [c.name, c.designation, c.company.name, statusNow(c), c.offline_note ?? ""])],
  ];
}
// Everyone added: only in the CSV. The HoD needs how many, which the charts show, not who.
const added = (r: ReportData): [string, string[], Cell[][]] => ["New contacts added", ["Added on", "Name", "Designation", "Company", "Added by", "Status now"],
  r.new_contacts.map(c => [fmtDate(c.created_at), c.name, c.designation, c.company.name, addedBy(c), statusNow(c)])];

function List({ title, head, rows }: { title: string; head: string[]; rows: Cell[][] }) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-paper shadow-sm">
      <h2 className="flex items-baseline gap-2 px-5 pt-5 pb-3 font-semibold sm:px-6">{title}<span className="text-sm font-normal text-slate-500 tabular-nums">{rows.length}</span></h2>
      {rows.length ? (
        <div className="overflow-x-auto pb-2">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-slate-200 text-left text-slate-500">
              {head.map(h => <th key={h} className="py-2 pr-4 font-medium whitespace-nowrap first:pl-5 sm:first:pl-6">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-200">
              {rows.map((row, i) => (
                <tr key={i} className="break-inside-avoid align-top">
                  {row.map((v, j) => <td key={j} className={`py-2.5 pr-4 first:pl-5 sm:first:pl-6 ${head[j] === "Name" ? "font-medium text-slate-900" : ""}`}>{v}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="px-5 pb-5 text-sm text-slate-500 sm:px-6">None this month</p>}
    </section>
  );
}

const addedBy = (c: Added) => {
  const u = c.uploads[0];
  return u ? `${u.uploaded_by_name}, ${u.source === "telegram" ? "Telegram" : "website"}` : "By hand";
};

// The officer's monthly report for the HoD: print it (or save as PDF) with the browser, or download a CSV for Excel.
export function Report() {
  const today = todayIST();
  const thisMonth = today.slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const [from, to] = [month + "-01", lastDay(month)];
  const lastMonth = new Date(Date.parse(thisMonth + "-01") - 86400000).toISOString().slice(0, 7);
  const [r, setR] = useKept<ReportData>(`report/${from}/${to}`);
  const [error, setError] = useState("");
  useLive(() => api<ReportData>(`/report?start=${from}&end=${to}`)
    .then(d => { setR(d); setError(""); }, e => setError(e.message)), [from, to]);

  const period = new Date(from + "T00:00:00").toLocaleDateString("en-IN", { month: "long", year: "numeric" });
  const asOf = to >= today ? "right now" : `at the end of ${period}`;

  const csv = () => {
    if (!r) return;
    const rows: Cell[][] = [
      ["Outreach report", period], [],
      ["Contacted", r.contacted], ["Replied", r.replied], ["Reply rate", rate(r)], ["Moved offline", r.moved_offline],
      ["Pending requests", r.pending_requests], [],
      ["Closed, by outcome"], ...Object.entries(r.closed_by_outcome), [],
      [`Contacts by status, ${asOf}`], ...Object.entries(r.by_status), [],
      [`By ${r.timeline.step}`, "People contacted", "Contacts added"],
      ...r.timeline.points.map((p, i) => [timeline(r, "added")[i].label, p.contacted, p.added]), [],
      [`Companies reached (${r.companies_reached.length})`], ...r.companies_reached.map(n => [n]),
      ...[...sections(r), added(r)].flatMap(([title, head, rows]) => [[], [`${title} (${rows.length})`], head, ...rows]),
    ];
    const text = rows.map(row => row.map(v => `"${String(v).replaceAll('"', '""')}"`).join(",")).join("\r\n");
    saveCsv(`outreach-report-${month}.csv`, text);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-2 print:hidden">
        <label className="label">Month
          <input type="month" className="input mt-1.5" value={month} max={thisMonth} onChange={e => e.target.value && setMonth(e.target.value)} />
        </label>
        {month === thisMonth
          ? <button className="btn-light" onClick={() => setMonth(lastMonth)}>Last month</button>
          : <button className="btn-light" onClick={() => setMonth(thisMonth)}>This month</button>}
        <button className="btn sm:ml-auto" onClick={printPage} disabled={!r}><Icon name="print" className="size-4" />Print / save as PDF</button>
        <button className="btn-light" onClick={csv} disabled={!r}><Icon name="download" className="size-4" />Download for Excel</button>
      </div>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      {!r && !error && <Waiting />}
      {r && <>
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 pt-3">
          <h2 className="font-display text-2xl font-medium">Outreach report: {period}</h2>
          <Pending n={r} asOf={asOf} />
        </div>
        <ChartSet n={r} timeline={r.timeline} start={from} end={to} period={period} inTitles={false} asOf={asOf} />
        <section className="card break-inside-avoid sm:p-6">
          <h2 className="flex items-baseline gap-2 font-semibold">Companies reached<span className="text-sm font-normal text-slate-500 tabular-nums">{r.companies_reached.length}</span></h2>
          <p className="mt-2 max-w-prose text-sm leading-relaxed">{r.companies_reached.join(", ") || "None this month"}</p>
        </section>
        {sections(r).map(([title, head, rows]) => <List key={title} title={title} head={head} rows={rows} />)}
      </>}
    </div>
  );
}
