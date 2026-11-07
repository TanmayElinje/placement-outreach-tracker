import { useEffect, useState } from "react";
import { api, ApiError, fmtDate, go, type ContactDetail, type Upload } from "./api";
import { StatusBadge } from "./Contacts";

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
        className={`block cursor-pointer rounded-lg border-2 border-dashed p-8 text-center ${over ? "border-blue-500 bg-blue-50" : "border-gray-300 bg-white"}`}>
        <input type="file" accept="image/png,image/jpeg,image/webp" multiple className="hidden" onChange={e => { add(e.target.files); e.target.value = ""; }} />
        <p className="font-medium">Drop LinkedIn screenshots here</p>
        <p className="text-sm text-gray-500">or tap to choose. Several at once is fine.</p>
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
      {error && <p className="rounded bg-red-50 p-2 text-sm text-red-700">{error}</p>}
      {ids.length > 0 && <UploadList ids={ids} staff={staff} />}
    </div>
  );
}

export function UploadsPage({ staff }: { staff: boolean }) {
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{staff ? "Uploads" : "My uploads"}</h1>
      <UploadList staff={staff} />
    </div>
  );
}

function UploadList({ ids, staff }: { ids?: number[]; staff: boolean }) {
  const [rows, setRows] = useState<Upload[] | null>(null);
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
  if (!rows.length) return <p className="text-sm text-gray-500">No uploads yet.</p>;
  return <div className="space-y-3">{rows.map(u => <UploadCard key={u.id} u={u} staff={staff} reload={load} />)}</div>;
}

function UploadCard({ u, staff, reload }: { u: Upload; staff: boolean; reload: () => void }) {
  const [adding, setAdding] = useState(false);
  const status = {
    pending: u.error ?? "Reading the screenshot…",
    done: u.contacts.length ? "Added:" : "Done",
    failed: `Couldn't read it: ${u.error}.` + (staff ? " Add the people by hand below." : " The officer will enter it by hand."),
  }[u.extraction_status];
  return (
    <div className="card flex flex-col gap-3 sm:flex-row">
      <a href={`/api/uploads/${u.id}/file`} target="_blank" rel="noreferrer" className="shrink-0">
        <img src={`/api/uploads/${u.id}/file`} alt="Screenshot" className="h-28 w-full rounded border border-gray-200 bg-gray-50 object-contain sm:w-44" />
      </a>
      <div className="min-w-0 flex-1 space-y-2 text-sm">
        <div className="text-xs text-gray-500">{fmtDate(u.created_at)}{staff && ` · uploaded by ${u.uploaded_by_name}`}</div>
        <p className={u.extraction_status === "failed" ? "text-red-700" : u.extraction_status === "pending" ? "text-gray-600" : ""}>{status}</p>
        {u.unclear && <p className="text-amber-700">The screenshot was unclear; details may need checking.</p>}
        <ul className="space-y-1">
          {u.contacts.map(c => (
            <li key={c.id} className="flex flex-wrap items-center gap-2">
              {staff ? <a className="link" href={`#/contacts/${c.id}`}>{c.name}</a> : <span className="font-medium">{c.name}</span>}
              <span className="text-gray-600">{[c.designation, c.company.name].filter(Boolean).join(" @ ")}</span>
              <StatusBadge c={c} />
            </li>
          ))}
        </ul>
        {staff && (adding
          ? <AddPerson uploadId={u.id} done={() => { setAdding(false); reload(); }} />
          : <button className="btn-light" onClick={() => setAdding(true)}>Add a person by hand</button>)}
      </div>
    </div>
  );
}

function AddPerson({ uploadId, done }: { uploadId: number; done: () => void }) {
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
    <form onSubmit={submit} className="grid gap-2 sm:grid-cols-4">
      {field("name", "Name", true)}{field("designation", "Designation")}{field("company", "Company", true)}
      <button className="btn">Add</button>
      {error && <p className="text-red-600 sm:col-span-4">{error}</p>}
    </form>
  );
}
