import { useState } from "react";
import { api, useLive, type Company, type CompanyRow, type Contact } from "./api";
import { ContactTable } from "./Contacts";

export function Companies() {
  const [rows, setRows] = useState<CompanyRow[]>([]);
  const [q, setQ] = useState("");
  useLive(() => api<CompanyRow[]>("/companies").then(setRows, () => {}), []);
  const shown = rows.filter(r => r.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="space-y-4">
      <input className="input max-w-xs" placeholder="Search companies" value={q} onChange={e => setQ(e.target.value)} />
      <ul className="divide-y divide-zinc-100 rounded-lg border border-zinc-200 bg-white">
        {shown.map(r => (
          <li key={r.id}>
            <a href={`#/companies/${r.id}`} className="flex justify-between p-3 hover:bg-violet-50">
              <span>{r.name}</span><span className="text-sm text-zinc-500">{r.contact_count} contacts</span>
            </a>
          </li>
        ))}
        {!shown.length && <li className="p-3 text-sm text-zinc-500">No companies.</li>}
      </ul>
    </div>
  );
}

export function CompanyPage({ id }: { id: number }) {
  const [company, setCompany] = useState<Company | null>(null);
  const [contacts, setContacts] = useState<Contact[]>([]);
  useLive(() => {
    api<Company>(`/companies/${id}`).then(setCompany, () => {});
    api<Contact[]>(`/contacts?company_id=${id}`).then(setContacts, () => {});
  }, [id]);
  return (
    <div className="space-y-4">
      <a href="#/companies" className="text-sm text-zinc-600">← Companies</a>
      <h1 className="text-2xl font-bold tracking-tight">{company?.name}</h1>
      <ContactTable rows={contacts} from={{ label: company?.name ?? "Company", back: `#/companies/${id}` }} />
    </div>
  );
}
