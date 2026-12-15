import { Suspense, useEffect, useState } from "react";
import { Icon, Waiting } from "./Art";
import { ask, Modal } from "./ask";
import { api, saveCsv, useKept, useLive, useStored, rememberList, ago, fmtDate, go, STATUSES, todayIST, type ChartSection, type OpenedFrom, type CompanyRow, type Contact, type ContactDetail } from "./api";

// One colour for each stage, the same on tags, charts and the route: grey = not started, aubergine (deepening) = under
// way, pink = they replied, amber = talking offline, green = a result, red = a no. Always beside the word itself.
export const COLOR: Record<string, string> = {
  "New": "bg-slate-300", "Request sent": "bg-accent-300", "Connected": "bg-accent-400", "Contacted": "bg-accent-600",
  "Messaged": "bg-accent-600", "Replied": "bg-pink-500", "Moved offline": "bg-amber-400", "On hold": "bg-slate-400",
  "Closed": "bg-slate-600", "Drive or hired": "bg-emerald-500", "Drive happened": "bg-emerald-500", "Hired": "bg-emerald-600",
  "Not hiring": "bg-rose-500", "No response": "bg-slate-300", "Wrong person": "bg-rose-300",
  "Company engaged via another contact": "bg-accent-300",
};

/** A status is a dot and a word, never a filled shape, which would look like a button. */
export function StatusBadge({ c }: { c: Pick<Contact, "status" | "closed_outcome"> }) {
  return (
    <span className={`inline-flex items-baseline gap-2 text-sm ${c.status === "Replied" ? "font-medium text-pink-700" : "text-slate-700"}`}>
      <span className={`size-2 shrink-0 rounded-full ${COLOR[c.closed_outcome ?? c.status] ?? COLOR.New}`} aria-hidden="true" />
      <span>{c.status}{c.closed_outcome ? ` – ${c.closed_outcome}` : ""}</span>
    </span>
  );
}

export const roleAt = (c: Pick<Contact, "designation" | "company">) => [c.designation, c.company.name].filter(Boolean).join(" @ ");
/** A LinkedIn headline can run on ("HR | Talent | ..."): its first part says enough in a list. The rest is on hover. */
export const shortRole = (designation: string) => designation.split(" | ")[0];

/** `from` names the list for the contact page's Back/Next (its ids default to these rows).
 *  `selected`/`toggle`: show a tick box on each row, for marking or deleting several at once. */
export function ContactTable({ rows, from, selected, toggle }: {
  rows: Contact[]; from: Omit<OpenedFrom, "ids"> & { ids?: number[] };
  selected?: number[]; toggle?: (id: number) => void;
}) {
  if (!rows.length) return <p className="empty">No contacts here</p>;
  const open = (id: number) => { rememberList({ ...from, ids: from.ids ?? rows.map(r => r.id) }); go(`/contacts/${id}`); };
  const th = "px-4 py-2.5 font-medium";
  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-paper shadow-sm">
      <table className="w-full text-sm">
        <thead className="border-b border-slate-200 text-left text-slate-500">
          <tr>{toggle && <th className="w-10 py-2.5 pl-4"><span className="sr-only">Select</span></th>}
            <th className={th}>Name</th><th className={`${th} hidden sm:table-cell`}>Company</th>
            <th className={`${th} hidden sm:table-cell`}>Status</th><th className={`${th} hidden text-right md:table-cell`}>Updated</th></tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {rows.map(c => (
            <tr key={c.id} className={`cursor-pointer transition-colors duration-150 hover:bg-accent-50 ${selected?.includes(c.id) ? "bg-accent-100" : ""}`}
              onClick={() => open(c.id)}>
              {toggle && (
                <td className="py-3 pl-4 align-top sm:align-middle" onClick={e => e.stopPropagation()}>
                  <label className="-m-3 block cursor-pointer p-3 leading-none">
                    <input type="checkbox" aria-label={`Select ${c.name}`} checked={selected?.includes(c.id) ?? false} onChange={() => toggle(c.id)} />
                  </label>
                </td>
              )}
              <td className="px-4 py-3">
                <a className="text-base font-semibold text-slate-900" href={`#/contacts/${c.id}`} onClick={e => e.preventDefault()}>{c.name}</a>
                {/* A phone has no room for columns: the rest goes under the name. */}
                <div className="mt-0.5 line-clamp-1 text-slate-500" title={c.designation}>
                  {shortRole(c.designation)}<span className="sm:hidden">{c.designation && " @ "}{c.company.name}</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 sm:hidden"><StatusBadge c={c} /><Flags c={c} /></div>
              </td>
              <td className="hidden px-4 py-3 text-slate-600 sm:table-cell">{c.company.name}</td>
              <td className="hidden px-4 py-3 sm:table-cell"><span className="flex flex-wrap items-center gap-x-3 lg:whitespace-nowrap"><StatusBadge c={c} /><Flags c={c} /></span></td>
              <td className="hidden px-4 py-3 text-right whitespace-nowrap text-slate-400 md:table-cell" title={fmtDate(c.updated_at)}>{ago(c.updated_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const Flags = ({ c }: { c: Contact }) => <>
  {c.stale && <span className="text-xs text-slate-400" title="Request sent more than 21 days ago">Stale</span>}
  {(c.duplicate_of || c.suggested_company) && <span className="rounded bg-amber-50 px-1.5 py-0.5 text-xs font-medium text-amber-800" title="Open to answer a question about this person">Check</span>}
</>;

export function Contacts({ readOnly = false }: { readOnly?: boolean }) {
  // Remembered in this tab, so going back from a contact keeps the search and filters.
  const [q, setQ] = useStored("contacts.q", "");
  const [status, setStatus] = useStored("contacts.status", "");
  const [companyId, setCompanyId] = useStored("contacts.company", "");
  const [stale, setStale] = useStored("contacts.stale", false);
  const [chart, setChart] = useStored<ChartSection | null>("contacts.section", null);  // a dashboard/report bar
  const [selected, setSelected] = useState<number[]>([]);
  const [marking, setMarking] = useState(false);
  const [companies, setCompanies] = useState<CompanyRow[]>([]);
  const [adding, setAdding] = useState(false);

  useEffect(() => { api<CompanyRow[]>("/companies").then(setCompanies); }, []);
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (status) params.set("status", status);
  if (companyId) params.set("company_id", companyId);
  if (stale) params.set("stale", "true");
  if (chart) {
    params.set("section", chart.kind);
    params.set("key", chart.key);
    if (chart.start && chart.end) { params.set("start", chart.start); params.set("end", chart.end); }
  }
  const [rows, setRows] = useKept<Contact[]>(`contacts?${params}`);
  const fetchRows = () => api<Contact[]>(`/contacts?${params}`).then(setRows, () => {});
  useEffect(() => {
    const t = setTimeout(fetchRows, 200); // wait for typing to pause
    return () => clearTimeout(t);
  }, [`${params}`]); // eslint-disable-line react-hooks/exhaustive-deps
  useLive(fetchRows, [`${params}`], false);
  const newOnes = selected.filter(id => rows?.find(r => r.id === id)?.status === "New");
  const forEach = async (ids: number[], act: (id: number) => Promise<unknown>) => {
    setMarking(true);
    for (const id of ids) await act(id).catch(() => {});
    setMarking(false); setSelected([]); fetchRows();
  };

  const remove = async () => {
    const who = `${selected.length} ${selected.length === 1 ? "person" : "people"}`;
    if (await ask({ title: `Delete ${who}?`, text: "Their messages and history are deleted too. This can't be undone.", yes: "Delete" }))
      forEach(selected, id => api(`/contacts/${id}`, "DELETE"));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-72">
          <Icon name="search" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
          <input type="search" className="input pl-9" aria-label="Search name, designation, company" placeholder="Name, designation, company" value={q} onChange={e => setQ(e.target.value)} />
        </div>
        <select className="input w-auto min-w-0 flex-1 sm:flex-none" aria-label="Status" value={status} onChange={e => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {STATUSES.map(s => <option key={s}>{s}</option>)}
        </select>
        <select className="input w-auto min-w-0 flex-1 sm:max-w-52 sm:flex-none" aria-label="Company" value={companyId} onChange={e => setCompanyId(e.target.value)}>
          <option value="">All companies</option>
          {companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <label className="flex min-h-9 items-center gap-2 px-1 text-sm" title="Connection requests sent more than 21 days ago">
          <input type="checkbox" checked={stale} onChange={e => setStale(e.target.checked)} /> Stale requests
        </label>
        <div className="flex gap-2 sm:ml-auto">
          <button className="btn-light" disabled={!rows?.length} onClick={() => rows && downloadCsv(rows)}><Icon name="download" className="size-4" />Download CSV</button>
          {!readOnly && <button className="btn" onClick={() => setAdding(true)}><Icon name="plus" className="size-4" />Add contact</button>}
        </div>
      </div>
      {adding && <Suspense fallback={null}><Modal title="Add contact" onClose={() => setAdding(false)}><AddContact companies={companies} /></Modal></Suspense>}
      {chart && (
        <div className="flex flex-wrap items-center gap-x-3 rounded-lg border-l-4 border-accent-500 bg-accent-50 px-4 py-2 text-sm">
          <span>From the chart: <span className="font-medium text-slate-900">{chart.label}</span>{rows && `, ${rows.length} ${rows.length === 1 ? "person" : "people"}`}</span>
          <button className="btn-text" onClick={() => setChart(null)}>Show everyone</button>
        </div>
      )}
      {selected.length > 0 && (
        <div className="rise sticky top-3 z-10 flex flex-wrap items-center gap-2 rounded-xl bg-accent-950 py-2 pr-2 pl-4 text-sm text-white shadow-lift">
          <span className="mr-2 tabular-nums">{selected.length} selected</span>
          {newOnes.length > 0 && (
            <button className="btn bg-white text-accent-900 hover:bg-accent-100" disabled={marking}
              onClick={() => forEach(newOnes, id => api(`/contacts/${id}/status`, "POST", { status: "Request sent" }))}>
              {marking ? "Working…" : `Mark Request sent${newOnes.length < selected.length ? ` (${newOnes.length} New)` : ""}`}
            </button>
          )}
          <button className="btn bg-rose-600 hover:bg-rose-700" disabled={marking} onClick={remove}>Delete</button>
          <button className="btn bg-transparent shadow-none hover:bg-white/10" onClick={() => setSelected([])}>Clear</button>
        </div>
      )}
      {rows ? <ContactTable rows={rows} from={{ label: "Contacts", back: "#/contacts" }}
        selected={readOnly ? undefined : selected}
        toggle={readOnly ? undefined : id => setSelected(selected.includes(id) ? selected.filter(x => x !== id) : [...selected, id])} /> : <Waiting rows={6} />}
    </div>
  );
}

// The contacts currently shown, as a spreadsheet file. Built in the browser, so no server work.
function downloadCsv(rows: Contact[]) {
  const cell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [["Name", "Designation", "Company", "Status", "Outcome", "LinkedIn", "Updated"],
    ...rows.map(c => [c.name, c.designation, c.company.name, c.status, c.closed_outcome, c.profile_url, fmtDate(c.updated_at)])];
  saveCsv(`contacts-${todayIST()}.csv`, lines.map(r => r.map(cell).join(",")).join("\r\n"));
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
    <form onSubmit={submit} className="space-y-4">
      <label className="label">Name<input className="input mt-1.5" value={form.name} onChange={set("name")} required autoFocus /></label>
      <label className="label">Designation<input className="input mt-1.5" value={form.designation} onChange={set("designation")} /></label>
      <label className="label">Company<input className="input mt-1.5" value={form.company} onChange={set("company")} list="companies" required /></label>
      <datalist id="companies">{companies.map(c => <option key={c.id} value={c.name} />)}</datalist>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <button className="btn w-full">Add contact</button>
    </form>
  );
}
