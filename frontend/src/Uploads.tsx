import { useEffect, useState } from "react";
import { api, ApiError, fmtDate, go, type ContactDetail, type Upload } from "./api";
import { StatusBadge } from "./Contacts";
import { Screenshot } from "./Screenshot";

// Upload uses multipart, so it can't go through api() (which sends JSON).
async function sendFiles(files: File[]): Promise<Upload[]> {
  const form = new FormData();
  files.forEach(f => form.append("files", f));
  const res = await fetch("/api/uploads", { method: "POST", body: form });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(typeof data?.detail === "string" ? data.detail : "Upload failed", res.status, data);
  return data;
}

export function UploadPage({ staff }: { staff: boolean }) {
  const [files, setFiles] = useState<File[]>([]);
  const [ids, setIds] = useState<number[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);

  const add = (list: FileList | null) => list && setFiles([...files, ...Array.from(list).filter(f => f.type.startsWith("image/"))]);
  const submit = async () => {
    setBusy(true); setError("");
    try {
      const saved = await sendFiles(files);
      setIds(prev => [...saved.map(u => u.id), ...prev]); // keep earlier ones (maybe still reading) in the list
      setFiles([]);
    }
    catch (e: any) { setError(e.message); }
    setBusy(false);
  };

  return (
    <div className="space-y-4">
      <label
        onDragOver={e => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={e => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}
        className={`block cursor-pointer rounded-lg border-2 border-dashed p-8 text-center ${over ? "border-teal-500 bg-teal-50" : "border-stone-300 bg-white"}`}>
        <input type="file" accept="image/png,image/jpeg,image/webp" multiple className="hidden" onChange={e => { add(e.target.files); e.target.value = ""; }} />
        <p className="font-medium">Drop LinkedIn screenshots here</p>
        <p className="text-sm text-stone-500">or tap to choose. Several at once is fine.</p>
      </label>
      {files.length > 0 && (
        <div className="card space-y-2">
          <ul className="text-sm">{files.map((f, i) => <li key={i}>{f.name}</li>)}</ul>
          <div className="flex gap-2">
            <button className="btn" disabled={busy} onClick={submit}>{busy ? "Uploading…" : `Upload ${files.length} screenshot${files.length > 1 ? "s" : ""}`}</button>
            <button className="btn-light" onClick={() => setFiles([])}>Clear</button>
          </div>
        </div>
      )}
      {error && <p className="rounded bg-rose-50 p-2 text-sm text-rose-700">{error}</p>}
      {ids.length > 0 && <UploadList ids={ids} staff={staff} />}
    </div>
  );
}

export function UploadsPage({ staff }: { staff: boolean }) {
  return <UploadList staff={staff} filters />;
}

type Filter = "all" | "pending" | "failed" | "done";
const FILTERS: [Filter, string][] = [["all", "All"], ["pending", "Reading"], ["failed", "Needs attention"], ["done", "Done"]];

function UploadList({ ids, staff, filters = false }: { ids?: number[]; staff: boolean; filters?: boolean }) {
  const [rows, setRows] = useState<Upload[] | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const query = ids ? `?ids=${ids.join(",")}` : "";
  const load = () => api<Upload[]>(`/uploads${query}`).then(setRows);
  useEffect(() => { load(); }, [query]); // eslint-disable-line react-hooks/exhaustive-deps

  // While something is still being read, check again every few seconds.
  const pending = rows?.some(u => u.extraction_status === "pending");
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [pending, query]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!rows) return null;
  if (!rows.length) return <p className="empty">No uploads yet.</p>;
  const count = (f: Filter) => f === "all" ? rows.length : rows.filter(u => u.extraction_status === f).length;
  const shown = filter === "all" ? rows : rows.filter(u => u.extraction_status === filter);

  return (
    <div className="space-y-4">
      {filters && (
        <div className="flex flex-wrap gap-2">
          {FILTERS.map(([f, label]) => (
            <button key={f} onClick={() => setFilter(f)}
              className={`rounded-full px-3 py-1.5 text-sm font-medium ring-1 ring-inset transition-colors ${filter === f
                ? "bg-teal-700 text-white ring-teal-700" : "bg-white text-stone-700 ring-stone-300 hover:ring-teal-600"}`}>
              {label} <span className={filter === f ? "text-teal-100" : "text-stone-400"}>{count(f)}</span>
            </button>
          ))}
        </div>
      )}
      {shown.length
        ? <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {shown.map(u => <UploadCard key={u.id} u={u} staff={staff} reload={load} />)}
          </div>
        : <p className="empty">Nothing here.</p>}
    </div>
  );
}

function StatePill({ u }: { u: Upload }) {
  const [text, style] = {
    pending: ["Reading…", "bg-white/95 text-stone-700"],
    done: [u.contacts.length === 1 ? "1 person added" : `${u.contacts.length} people added`, "bg-teal-700 text-white"],
    failed: ["Couldn't read", "bg-rose-600 text-white"],
  }[u.extraction_status];
  return (
    <span className={`absolute left-2 top-2 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold shadow ${style}`}>
      {u.extraction_status === "pending" && <span className="h-2 w-2 animate-pulse rounded-full bg-amber-500" />}
      {text}
    </span>
  );
}

function UploadCard({ u, staff, reload }: { u: Upload; staff: boolean; reload: () => void }) {
  const [adding, setAdding] = useState(false);
  return (
    <div className="flex flex-col overflow-hidden rounded-xl border border-stone-200 bg-white shadow-sm">
      {/* Top of the screenshot: where LinkedIn shows the name and headline. Click for the full image. */}
      <div className="relative">
        <Screenshot uploadId={u.id} className="block h-60 w-full overflow-hidden border-b border-stone-200 bg-stone-100"
          imgClassName="h-full w-full object-cover object-[50%_18%] transition-transform duration-300 hover:scale-[1.02]" />
        <StatePill u={u} />
      </div>
      <div className="flex flex-1 flex-col gap-3 p-4 text-sm">
        <div className="text-xs text-stone-500">{fmtDate(u.created_at)}{staff && ` · ${u.uploaded_by_name}`}</div>
        {u.extraction_status === "pending" && <p className="text-stone-600">{u.error ?? "Reading the screenshot…"}</p>}
        {u.extraction_status === "failed" && (
          <p className="text-rose-700">{u.error}. {staff ? "Add the people by hand." : "The officer will enter it by hand."}</p>
        )}
        {u.unclear && <p className="rounded-lg bg-amber-50 px-2.5 py-1.5 text-amber-800">Unclear image: check the details.</p>}
        {u.contacts.length > 0 && (
          <ul className="divide-y divide-stone-100">
            {u.contacts.map(c => (
              <li key={c.id} className="flex items-start justify-between gap-2 py-2 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  {staff
                    ? <a className="font-semibold text-teal-800 hover:underline" href={`#/contacts/${c.id}`}>{c.name}</a>
                    : <span className="font-semibold">{c.name}</span>}
                  <div className="truncate text-xs text-stone-500">{[c.designation, c.company.name].filter(Boolean).join(" @ ")}</div>
                </div>
                <StatusBadge c={c} />
              </li>
            ))}
          </ul>
        )}
        {staff && (
          <div className="mt-auto">
            {adding
              ? <AddPerson uploadId={u.id} done={() => { setAdding(false); reload(); }} cancel={() => setAdding(false)} />
              : <button className="text-sm font-medium text-teal-700 hover:underline" onClick={() => setAdding(true)}>+ Add a person by hand</button>}
          </div>
        )}
      </div>
    </div>
  );
}

function AddPerson({ uploadId, done, cancel }: { uploadId: number; done: () => void; cancel: () => void }) {
  const [f, setF] = useState({ name: "", designation: "", company: "" });
  const [error, setError] = useState("");
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const c = await api<ContactDetail>(`/uploads/${uploadId}/contacts`, "POST", f);
      setF({ name: "", designation: "", company: "" });
      done();
      if (c.duplicate_of || c.suggested_company) go(`/contacts/${c.id}`); // needs a decision right away
    } catch (err: any) { setError(err.message); }
  };
  const field = (k: keyof typeof f, label: string, required = false) =>
    <input className="input" placeholder={label} value={f[k]} required={required} onChange={e => setF({ ...f, [k]: e.target.value })} />;
  return (
    <form onSubmit={submit} className="space-y-2 rounded-lg bg-stone-50 p-3">
      {field("name", "Name", true)}{field("designation", "Designation")}{field("company", "Company", true)}
      <div className="flex gap-2">
        <button className="btn">Add</button>
        <button type="button" className="btn-light" onClick={cancel}>Cancel</button>
      </div>
      {error && <p className="text-rose-600">{error}</p>}
    </form>
  );
}
