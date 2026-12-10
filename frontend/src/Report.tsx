import { useState } from "react";
import { api, fmtDate, fmtDay, todayIST, useLive, type ContactBrief, type UploadBrief } from "./api";
import { Counts, Tile, type Numbers } from "./Dashboard";

type Added = ContactBrief & { created_at: string; uploads: UploadBrief[] };
type ReportData = Numbers & { new_contacts: Added[] };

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
    const rows: (string | number)[][] = [
      ["Outreach report", period], [],
      ["Contacted", r.contacted], ["Replied", r.replied], ["Moved offline", r.moved_offline],
      ["Pending requests", r.pending_requests], [],
      ["Closed, by outcome"], ...Object.entries(r.closed_by_outcome), [],
      [`Contacts by status, ${asOf}`], ...Object.entries(r.by_status), [],
      ["New contacts added"], ["Added on", "Name", "Designation", "Company", "Added by", "Status now"],
      ...r.new_contacts.map(c => [fmtDate(c.created_at), c.name, c.designation, c.company.name, addedBy(c),
        c.closed_outcome ? `Closed: ${c.closed_outcome}` : c.status]),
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
          <Tile label="Replied" value={r.replied} />
          <Tile label="Moved offline" value={r.moved_offline} />
          <Tile label="Pending requests" value={r.pending_requests} hint={asOf[0].toUpperCase() + asOf.slice(1)} />
        </div>
        <div className="grid gap-4 md:grid-cols-2 print:grid-cols-2">
          <Counts title="Closed, by outcome" rows={r.closed_by_outcome} />
          <Counts title={`Contacts by status, ${asOf}`} rows={r.by_status} />
        </div>
        <div className="card overflow-x-auto">
          <h2 className="mb-2 font-semibold">New contacts added ({r.new_contacts.length})</h2>
          {r.new_contacts.length ? (
            <table className="w-full text-sm">
              <thead><tr className="text-left text-zinc-600">
                <th className="py-1.5">Added on</th><th>Name</th><th>Designation</th><th>Company</th><th>Added by</th><th>Status now</th>
              </tr></thead>
              <tbody>
                {r.new_contacts.map(c => (
                  <tr key={c.id} className="border-t border-zinc-100 align-top">
                    <td className="py-1.5 pr-3 whitespace-nowrap">{fmtDate(c.created_at)}</td>
                    <td className="pr-3">{c.name}</td>
                    <td className="pr-3">{c.designation}</td>
                    <td className="pr-3">{c.company.name}</td>
                    <td className="pr-3">{addedBy(c)}</td>
                    <td>{c.closed_outcome ? `Closed: ${c.closed_outcome}` : c.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="text-sm text-zinc-500">Nobody was added in these dates.</p>}
        </div>
      </>}
    </div>
  );
}
