import { useEffect, useState } from "react";
import { api, useLive, fmtDate, go, STATUSES, todayIST, type CompanyRow, type Contact, type ContactDetail } from "./api";


// Muted colours by stage: grey = not started, violet = in progress, pink = they replied, amber = needs care, stone = paused/finished.
const STATUS_STYLE: Record<string, string> = {
  "New": "bg-zinc-100 text-zinc-700 ring-zinc-300",
  "Request sent": "bg-violet-50 text-violet-800 ring-violet-200",
  "Connected": "bg-violet-50 text-violet-800 ring-violet-200",
  "Messaged": "bg-violet-100 text-violet-900 ring-violet-300",
  "Replied": "bg-pink-600 text-white ring-pink-600",
  "Moved offline": "bg-amber-100 text-amber-900 ring-amber-300",
  "On hold": "bg-zinc-200 text-zinc-700 ring-zinc-300",
  "Closed": "bg-white text-zinc-600 ring-zinc-300",
};

export function StatusBadge({ c }: { c: Pick<Contact, "status" | "closed_outcome"> }) {
  return (
    <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${STATUS_STYLE[c.status] ?? STATUS_STYLE.New}`}>
      {c.status}{c.closed_outcome ? ` – ${c.closed_outcome}` : ""}
    </span>
  );
}

export function ContactTable({ rows }: { rows: Contact[] }) {
  if (!rows.length) return <p className="empty">No contacts here.</p>;
  return (
    <div className="overflow-x-auto rounded-lg border border-zinc-200 bg-white">
      <table className="w-full text-sm">
        <thead className="bg-zinc-50 text-left text-zinc-600">
          <tr><th className="p-2">Name</th><th className="hidden p-2 sm:table-cell">Designation</th><th className="p-2">Company</th>
            <th className="p-2">Status</th><th className="hidden p-2 sm:table-cell">Updated</th></tr>
        </thead>
        <tbody>
          {rows.map(c => (
            <tr key={c.id} className="cursor-pointer border-t border-zinc-100 hover:bg-violet-50" onClick={() => go(`/contacts/${c.id}`)}>
              <td className="p-2 font-medium"><a href={`#/contacts/${c.id}`}>{c.name}</a></td>
              <td className="hidden p-2 sm:table-cell">{c.designation}</td>
              <td className="p-2">{c.company.name}</td>
              <td className="p-2">
                <StatusBadge c={c} />
                {c.stale && <span className="ml-1 rounded bg-zinc-200 px-1.5 py-0.5 text-xs text-zinc-700">Stale</span>}
                {(c.duplicate_of || c.suggested_company) && <span className="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-800">Check</span>}
              </td>
              <td className="hidden whitespace-nowrap p-2 text-zinc-500 sm:table-cell">{fmtDate(c.updated_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Contacts({ readOnly = false }: { readOnly?: boolean }) {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [companyId, setCompanyId] = useState("");
  const [stale, setStale] = useState(false);
  const [rows, setRows] = useState<Contact[] | null>(null);
  const [companies, setCompanies] = useState<CompanyRow[]>([]);
  const [adding, setAdding] = useState(false);

  useEffect(() => { api<CompanyRow[]>("/companies").then(setCompanies); }, []);
  const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (status) params.set("status", status);
    if (companyId) params.set("company_id", companyId);
  if (stale) params.set("stale", "true");
  const fetchRows = () => api<Contact[]>(`/contacts?${params}`).then(setRows, () => {});
  useEffect(() => {
    const t = setTimeout(fetchRows, 200); // wait for typing to pause
    return () => clearTimeout(t);
  }, [`${params}`]); // eslint-disable-line react-hooks/exhaustive-deps
  useLive(fetchRows, [`${params}`], false);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <input className="input max-w-xs" placeholder="Search name, designation, company" value={q} onChange={e => setQ(e.target.value)} />
        <select className="input w-auto" value={status} onChange={e => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {STATUSES.map(s => <option key={s}>{s}</option>)}
        </select>
        <select className="input w-auto" value={companyId} onChange={e => setCompanyId(e.target.value)}>
          <option value="">All companies</option>
          {companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <label className="flex items-center gap-1 text-sm" title="Connection requests sent more than 21 days ago">
          <input type="checkbox" checked={stale} onChange={e => setStale(e.target.checked)} /> Stale requests
        </label>
        <button className="btn-light ml-auto" disabled={!rows?.length} onClick={() => rows && downloadCsv(rows)}>Download CSV</button>
        {!readOnly && <button className="btn" onClick={() => setAdding(!adding)}>{adding ? "Cancel" : "Add contact"}</button>}
      </div>
      {adding && <AddContact companies={companies} />}
      {rows && <ContactTable rows={rows} />}
    </div>
  );
}

// The contacts currently shown, as a spreadsheet file. Built in the browser, so no server work.
function downloadCsv(rows: Contact[]) {
  const cell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [["Name", "Designation", "Company", "Status", "Outcome", "LinkedIn", "Updated"],
    ...rows.map(c => [c.name, c.designation, c.company.name, c.status, c.closed_outcome, c.profile_url, fmtDate(c.updated_at)])];
  const a = document.createElement("a");
  // BOM so Excel reads the names as UTF-8.
  a.href = URL.createObjectURL(new Blob(["\uFEFF" + lines.map(r => r.map(cell).join(",")).join("\r\n")], { type: "text/csv" }));
  a.download = `contacts-${todayIST()}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function AddContact({ companies }: { companies: CompanyRow[] }) {
  const [form, setForm] = useState({ name: "", designation: "", company: "" });
  const [error, setError] = useState("");
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try { go(`/contacts/${(await api<ContactDetail>("/contacts", "POST", form)).id}`); }
    catch (err: any) { setError(err.message); }
  };
  return (
    <form onSubmit={submit} className="card grid gap-3 sm:grid-cols-4">
      <input className="input" placeholder="Name" value={form.name} onChange={set("name")} required />
      <input className="input" placeholder="Designation" value={form.designation} onChange={set("designation")} />
      <input className="input" placeholder="Company" value={form.company} onChange={set("company")} list="companies" required />
      <datalist id="companies">{companies.map(c => <option key={c.id} value={c.name} />)}</datalist>
      <button className="btn">Add</button>
      {error && <p className="text-sm text-red-600 sm:col-span-4">{error}</p>}
    </form>
  );
}
