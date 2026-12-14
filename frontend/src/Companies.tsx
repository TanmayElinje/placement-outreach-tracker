import { useState } from "react";
import { Icon, Waiting } from "./Art";
import { api, useKept, useLive, type Company, type CompanyRow, type Contact } from "./api";
import { ContactTable } from "./Contacts";

export function Companies() {
  const [rows, setRows] = useKept<CompanyRow[]>("companies");
  const [q, setQ] = useState("");
  useLive(() => api<CompanyRow[]>("/companies").then(setRows, () => {}), []);
  if (!rows) return <Waiting rows={6} />;
  const shown = rows.filter(r => r.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="space-y-4">
      <div className="relative sm:w-72">
        <Icon name="search" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
        <input type="search" className="input pl-9" aria-label="Search companies" placeholder="Search" value={q} onChange={e => setQ(e.target.value)} />
      </div>
      {shown.length ? (
        // Hairlines between cells come from the gap showing the list's own background.
        <ul className="grid gap-px overflow-hidden rounded-2xl border border-slate-200 bg-slate-200 shadow-sm sm:grid-cols-2 lg:grid-cols-3">
          {shown.map(r => (
            <li key={r.id} className="bg-paper">
              <a href={`#/companies/${r.id}`} className="flex h-full items-baseline justify-between gap-4 px-4 py-3.5 text-sm transition-colors duration-150 hover:bg-accent-50 sm:px-5">
                <span className="font-medium text-slate-900">{r.name}</span>
                <span className="shrink-0 text-slate-500 tabular-nums">{r.contact_count} {r.contact_count === 1 ? "contact" : "contacts"}</span>
              </a>
            </li>
          ))}
          {/* Fills out the last row, or the grey would show. */}
          {Array.from({ length: (3 - shown.length % 3) % 3 }, (_, i) => <li key={`e${i}`} className="hidden bg-paper lg:block" aria-hidden="true" />)}
          {shown.length % 2 === 1 && <li className="hidden bg-paper sm:block lg:hidden" aria-hidden="true" />}
        </ul>
      ) : <p className="empty">No companies</p>}
    </div>
  );
}

export function CompanyPage({ id }: { id: number }) {
  const [company, setCompany] = useKept<Company>(`company/${id}`);
  const [contacts, setContacts] = useKept<Contact[]>(`company/${id}/contacts`);
  useLive(() => {
    api<Company>(`/companies/${id}`).then(setCompany, () => {});
    api<Contact[]>(`/contacts?company_id=${id}`).then(setContacts, () => {});
  }, [id]);
  return (
    <div className="space-y-6">
      <div>
        <a href="#/companies" className="btn-text -ml-2"><Icon name="back" className="size-4" />Companies</a>
        <h1 className="mt-2 text-3xl leading-tight md:text-4xl">{company?.name}</h1>
      </div>
      {contacts ? <ContactTable rows={contacts} from={{ label: company?.name ?? "Company", back: `#/companies/${id}` }} /> : <Waiting />}
    </div>
  );
}
