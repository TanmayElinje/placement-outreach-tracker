import { useEffect, useState } from "react";
import { api, fmtDate, go, STATUSES, type CompanyRow, type Contact, type ContactDetail } from "./api";


export function StatusBadge({ c }: { c: Pick<Contact, "status" | "closed_outcome"> }) {
  return (
    <span className="whitespace-nowrap rounded bg-gray-100 px-2 py-0.5 text-xs">
      {c.status}{c.closed_outcome ? ` – ${c.closed_outcome}` : ""}
    </span>
  );
}

export function ContactTable({ rows }: { rows: Contact[] }) {
  if (!rows.length) return <p className="text-sm text-gray-500">No contacts.</p>;
  return (
    <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
      <table className="w-full text-sm">
        <thead className="bg-gray-50 text-left text-gray-600">
          <tr><th className="p-2">Name</th><th className="hidden p-2 sm:table-cell">Designation</th><th className="p-2">Company</th>
            <th className="p-2">Status</th><th className="hidden p-2 sm:table-cell">Updated</th></tr>
        </thead>
        <tbody>
          {rows.map(c => (
            <tr key={c.id} className="cursor-pointer border-t border-gray-100 hover:bg-blue-50" onClick={() => go(`/contacts/${c.id}`)}>
              <td className="p-2 font-medium"><a href={`#/contacts/${c.id}`}>{c.name}</a></td>
              <td className="hidden p-2 sm:table-cell">{c.designation}</td>
              <td className="p-2">{c.company.name}</td>
              <td className="p-2">
                <StatusBadge c={c} />
                {c.stale && <span className="ml-1 rounded bg-gray-200 px-1.5 py-0.5 text-xs text-gray-700">Stale</span>}
                {(c.duplicate_of || c.suggested_company) && <span className="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-800">Check</span>}
              </td>
              <td className="hidden whitespace-nowrap p-2 text-gray-500 sm:table-cell">{fmtDate(c.updated_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Contacts() {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [companyId, setCompanyId] = useState("");
  const [stale, setStale] = useState(false);
  const [rows, setRows] = useState<Contact[] | null>(null);
  const [companies, setCompanies] = useState<CompanyRow[]>([]);
  const [adding, setAdding] = useState(false);

  useEffect(() => { api<CompanyRow[]>("/companies").then(setCompanies); }, []);
  useEffect(() => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (status) params.set("status", status);
    if (companyId) params.set("company_id", companyId);
    if (stale) params.set("stale", "true");
    const t = setTimeout(() => api<Contact[]>(`/contacts?${params}`).then(setRows), 200);
    return () => clearTimeout(t);
  }, [q, status, companyId, stale]);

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
        <button className="btn ml-auto" onClick={() => setAdding(!adding)}>{adding ? "Cancel" : "Add contact"}</button>
      </div>
      {adding && <AddContact companies={companies} />}
      {rows && <ContactTable rows={rows} />}
    </div>
  );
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
