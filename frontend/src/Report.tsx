import { useState } from "react";
import { api, fmtDate, fmtDay, todayIST, useLive, type ContactBrief, type UploadBrief } from "./api";
import { Tile, type Numbers } from "./Dashboard";
import { Bars, Columns, overTime, toResult, type Timeline } from "./Charts";

type Added = ContactBrief & { created_at: string; uploads: UploadBrief[] };
type Lead = ContactBrief & { offline_note: string | null };
type ReportData = Numbers & { new_contacts: Added[]; results: Lead[]; warm_leads: Lead[]; companies_reached: string[];
  timeline: Timeline;
};
type Cell = string | number;

const statusNow = (c: ContactBrief) => c.closed_outcome ? `Closed: ${c.closed_outcome}` : c.status;
const timeline = (r: ReportData, key: "contacted" | "added") => overTime(r.timeline, key);
const rate = (r: Numbers) => r.contacted ? `${Math.round(100 * r.replied / r.contacted)}%` : "–";

// The report's lists, each the same on screen, on paper and in the CSV.
function sections(r: ReportData): [string, string[], Cell[][]][] {
  return [
    ["Results (closed)", ["Name", "Designation", "Company", "Outcome"],
      r.results.map(c => [c.name, c.designation, c.company.name, c.closed_outcome ?? ""])],
    ["Warm leads (replied or moved offline)", ["Name", "Designation", "Company", "Status now", "Note"],
      r.warm_leads.map(c => [c.name, c.designation, c.company.name, statusNow(c), c.offline_note ?? ""])],
    ["New contacts added", ["Added on", "Name", "Designation", "Company", "Added by", "Status now"],
      r.new_contacts.map(c => [fmtDate(c.created_at), c.name, c.designation, c.company.name, addedBy(c), statusNow(c)])],
  ];
}

function List({ title, head, rows }: { title: string; head: string[]; rows: Cell[][] }) {
  return (
    <div className="card overflow-x-auto break-inside-avoid">
      <h2 className="mb-2 font-semibold">{title} ({rows.length})</h2>
      {rows.length ? (
        <table className="w-full text-sm">
          <thead><tr className="text-left text-zinc-600">{head.map(h => <th key={h} className="py-1.5 pr-3">{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i} className="border-t border-zinc-100 align-top">
                {row.map((v, j) => <td key={j} className="py-1.5 pr-3">{v}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="text-sm text-zinc-500">None in these dates.</p>}
    </div>
  );
}

const addedBy = (c: Added) => {
  const u = c.uploads[0];
  return u ? `${u.uploaded_by_name}, ${u.source === "telegram" ? "Telegram" : "website"}` : "By hand";
};

// The officer's report for the HoD: print it (or save as PDF) with the browser, or download a CSV for Excel.
export function Report() {
  const today = todayIST();
  const [from, setFrom] = useState(today.slice(0, 8) + "01");
  const [to, setTo] = useState(today);
  const [r, setR] = useState<ReportData | null>(null);
  const [error, setError] = useState("");
  useLive(() => api<ReportData>(`/report?start=${from}&end=${to}`)
    .then(d => { setR(d); setError(""); }, e => setError(e.message)), [from, to]);

  const period = `${fmtDay(from)} to ${fmtDay(to)}`;
  const asOf = to >= today ? "right now" : `on ${fmtDay(to)}`;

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
      ...sections(r).flatMap(([title, head, rows]) => [[], [`${title} (${rows.length})`], head, ...rows]),
    ];
    const text = rows.map(row => row.map(v => `"${String(v).replaceAll('"', '""')}"`).join(",")).join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + text], { type: "text/csv" }));  // BOM so Excel reads ₹, é etc.
    a.download = `outreach-report-${from}-to-${to}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <label className="flex items-center gap-2 text-sm">From
          <input type="date" className="input w-auto" value={from} max={to} onChange={e => e.target.value && setFrom(e.target.value)} />
        </label>
        <label className="flex items-center gap-2 text-sm">To
          <input type="date" className="input w-auto" value={to} min={from} onChange={e => e.target.value && setTo(e.target.value)} />
        </label>
        <button className="btn ml-auto" onClick={() => print()} disabled={!r}>Print / save as PDF</button>
        <button className="btn-light" onClick={csv} disabled={!r}>Download for Excel</button>
      </div>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {r && <>
        <h2 className="text-lg font-semibold">Outreach report: {period}</h2>
        <p className="text-sm text-zinc-600">Counts are people, each counted once.</p>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 print:grid-cols-4">
          <Tile label="Contacted" value={r.contacted} hint="Request sent or messaged" />
          <Tile label="Replied" value={r.replied} hint={`Reply rate ${rate(r)}`} />
          <Tile label="Moved offline" value={r.moved_offline} />
          <Tile label="Pending requests" value={r.pending_requests} hint={asOf[0].toUpperCase() + asOf.slice(1)} />
        </div>
        <div className="grid gap-4 md:grid-cols-2 print:grid-cols-2">
          <Columns title={`Contacts added, by ${r.timeline.step}`} points={timeline(r, "added")} />
          <Bars title="From contact to result" rows={toResult(r)} />
          <Bars title="Closed, by outcome" rows={Object.entries(r.closed_by_outcome)} />
          <Bars title={`Contacts by status, ${asOf}`} rows={Object.entries(r.by_status)} />
        </div>
        <div className="card break-inside-avoid">
          <h2 className="mb-2 font-semibold">Companies reached ({r.companies_reached.length})</h2>
          <p className="text-sm">{r.companies_reached.join(", ") || "None in these dates."}</p>
        </div>
        {sections(r).map(([title, head, rows]) => <List key={title} title={title} head={head} rows={rows} />)}
      </>}
    </div>
  );
}
