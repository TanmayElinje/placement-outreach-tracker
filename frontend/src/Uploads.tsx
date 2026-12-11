import { useEffect, useMemo, useState } from "react";
import { api, useLive, ApiError, fmtDay, go, tabHeaders, takeShared, todayIST, type ContactBrief, type ContactDetail, type Upload } from "./api";
import { StatusBadge } from "./Contacts";
import { Screenshot } from "./Screenshot";

// Upload uses multipart, so it can't go through api() (which sends JSON).
async function sendFiles(files: File[]): Promise<Upload[]> {
  const form = new FormData();
  files.forEach(f => form.append("files", f));
  const res = await fetch("/api/uploads", { method: "POST", body: form, headers: tabHeaders() });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(typeof data?.detail === "string" ? data.detail : "Upload failed", res.status, data);
  return data;
}

const images = (list: FileList | File[] | null) => Array.from(list ?? []).filter(f => f.type.startsWith("image/"));

export function UploadPage({ staff }: { staff: boolean }) {
  const [files, setFiles] = useState<File[]>([]);
  const [ids, setIds] = useState<number[]>([]);
  const [error, setError] = useState("");
  const [repeats, setRepeats] = useState<number[]>([]); // positions of files the server says were sent before
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const previews = useMemo(() => files.map(f => URL.createObjectURL(f)), [files]);
  // Any change to the chosen files clears the last error (e.g. after removing a repeated screenshot).
  const change = (next: File[]) => { setFiles(next); setError(""); setRepeats([]); };
  // Read the files right away: the browser empties the file box / drop data once the event is over.
  const add = (list: FileList | File[] | null) => { const picked = images(list); if (picked.length) change([...files, ...picked]); };

  // Ctrl+V a screenshot straight from the clipboard.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const pasted = images(Array.from(e.clipboardData?.files ?? []));
      if (pasted.length) { setFiles(prev => [...prev, ...pasted]); setError(""); setRepeats([]); }
    };
    addEventListener("paste", onPaste);
    return () => removeEventListener("paste", onPaste);
  }, []);

  // Screenshots shared from the phone's gallery to the Android app (android/): it opens this page with them.
  useEffect(() => {
    const take = () => {
      const got = takeShared();
      if (got.length) { setFiles(prev => [...prev, ...got]); setError(""); setRepeats([]); }
    };
    take();
    addEventListener("shared", take);
    return () => removeEventListener("shared", take);
  }, []);

  const submit = async () => {
    setBusy(true); setError("");
    try {
      const saved = await sendFiles(files);
      setIds(prev => [...saved.map(u => u.id), ...prev]); // keep earlier ones (maybe still reading) in the list
      setFiles([]);
    }
    catch (e: any) { setError(e.message); setRepeats(e.body?.repeats ?? []); }
    setBusy(false);
  };

  return (
    <div className="space-y-5">
      <label
        onDragOver={e => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={e => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}
        className={`flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors ${over
          ? "border-violet-500 bg-violet-50" : "border-zinc-300 bg-white hover:border-violet-500"}`}>
        <input type="file" accept="image/png,image/jpeg,image/webp" multiple className="hidden"
          onChange={e => { add(e.target.files); e.target.value = ""; }} />
        <span className="grid h-12 w-12 place-items-center rounded-full bg-violet-50 text-violet-700">
          <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 16V4m0 0-4 4m4-4 4 4M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
          </svg>
        </span>
        <span className="font-semibold text-zinc-800">Drop LinkedIn screenshots here</span>
        <span className="text-sm text-zinc-500">or click to choose them. You can also paste one with Ctrl+V. Several at once is fine.</span>
      </label>

      {files.length > 0 && (
        <div className="card space-y-3">
          <div className="flex flex-wrap gap-2">
            {files.map((f, i) => (
              <div key={i} className="relative">
                <img src={previews[i]} alt={f.name} className={`h-24 w-16 rounded-lg border object-cover object-top ${repeats.includes(i)
                  ? "border-red-500 opacity-50 ring-2 ring-red-500" : "border-zinc-200"}`} />
                {repeats.includes(i) && <span className="absolute inset-x-1 bottom-1 rounded bg-white/90 text-center text-[10px] font-bold text-red-700">REPEAT</span>}
                <button type="button" aria-label={`Remove ${f.name}`} onClick={() => change(files.filter((_, j) => j !== i))}
                  className="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full bg-zinc-700 text-xs text-white hover:bg-red-600">✕</button>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="btn" disabled={busy || repeats.length > 0} onClick={submit}>
              {busy ? "Uploading…" : `Upload ${files.length} screenshot${files.length > 1 ? "s" : ""}`}
            </button>
            {repeats.length > 0 && (
              <button className="btn-light border-red-300 text-red-700" onClick={() => change(files.filter((_, j) => !repeats.includes(j)))}>
                Remove repeats ({repeats.length})
              </button>
            )}
            <button className="btn-light" onClick={() => change([])}>Clear</button>
          </div>
        </div>
      )}
      {error && <p className="whitespace-pre-line rounded-lg bg-red-50 p-2.5 text-sm text-red-700">{error}</p>}

      {ids.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-baseline justify-between">
            <h2 className="font-semibold">Just uploaded</h2>
            <a className="text-sm font-medium text-violet-700 hover:underline" href="#/uploads">{staff ? "All uploads" : "All my uploads"} →</a>
          </div>
          <UploadList ids={ids} staff={staff} />
        </div>
      )}
    </div>
  );
}

export function UploadsPage({ staff }: { staff: boolean }) {
  return <UploadList staff={staff} overview />;
}

// Where each person is, in three plain stages (plus screenshots that couldn't be read).
type Stage = "all" | "new" | "progress" | "closed" | "attention";
const stageOf = (c: ContactBrief): Stage => c.status === "New" ? "new" : c.status === "Closed" ? "closed" : "progress";
const needsAttention = (u: Upload) => u.extraction_status === "failed" || (u.extraction_status === "done" && !u.contacts.length);
const STAGES: [Stage, string][] = [["all", "All"], ["new", "Not contacted yet"], ["progress", "In progress"], ["closed", "Closed"], ["attention", "Couldn't read"]];

const dayKey = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
function dayLabel(key: string) {
  const today = todayIST();
  const yesterday = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
  return key === today ? "Today" : key === yesterday ? "Yesterday" : fmtDay(key);
}

function UploadList({ ids, staff, overview = false }: { ids?: number[]; staff: boolean; overview?: boolean }) {
  const [rows, setRows] = useState<Upload[] | null>(null);
  const [stage, setStage] = useState<Stage>("all");
  const query = ids ? `?ids=${ids.join(",")}` : "";
  const load = () => api<Upload[]>(`/uploads${query}`).then(setRows);
  useLive(load, [query]);

  // While something is still being read, check again every few seconds.
  const pending = rows?.some(u => u.extraction_status === "pending");
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [pending, query]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!rows) return null;
  if (!rows.length) return <p className="empty">No uploads yet.</p>;

  const people = rows.flatMap(u => u.contacts);
  const count = (s: Stage) => s === "all" ? rows.length
    : s === "attention" ? rows.filter(needsAttention).length
    : people.filter(c => stageOf(c) === s).length;
  const shown = stage === "all" ? rows
    : stage === "attention" ? rows.filter(needsAttention)
    : rows.filter(u => u.contacts.some(c => stageOf(c) === stage));

  const days: [string, Upload[]][] = [];
  for (const u of shown) {
    const key = dayKey(u.created_at);
    if (days.at(-1)?.[0] === key) days.at(-1)![1].push(u); else days.push([key, [u]]);
  }

  const reading = rows.filter(u => u.extraction_status === "pending").length;

  return (
    <div className="space-y-5">
      {reading > 0 && (
        <p className="flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <span className="h-2 w-2 animate-pulse rounded-full bg-amber-500" />
          {reading === 1 ? "1 screenshot is" : `${reading} screenshots are`} still being read, one at a time (about a minute each).
          People appear here as each one finishes.
        </p>
      )}
      {overview && (
        <div className="space-y-3">
          <p className="text-sm text-zinc-600">
            <b className="text-violet-950">{rows.length}</b> screenshot{rows.length !== 1 && "s"} → <b className="text-violet-950">{people.length}</b> {people.length === 1 ? "person" : "people"}:{" "}
            {count("new")} not contacted yet, {count("progress")} in progress, {count("closed")} closed.
          </p>
          <div className="flex flex-wrap gap-2">
            {STAGES.filter(([s]) => s !== "attention" || count("attention") > 0).map(([s, label]) => (
              <button key={s} onClick={() => setStage(s)}
                className={`rounded-full px-3 py-1.5 text-sm font-medium ring-1 ring-inset transition-colors ${stage === s
                  ? (s === "attention" ? "bg-red-600 text-white ring-red-600" : "bg-violet-700 text-white ring-violet-700")
                  : "bg-white text-zinc-700 ring-zinc-300 hover:ring-violet-600"}`}>
                {label} <span className={stage === s ? "opacity-75" : "text-zinc-400"}>{count(s)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {!days.length && <p className="empty">Nothing here.</p>}
      {days.map(([key, list]) => (
        <section key={key}>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">
            {dayLabel(key)} <span className="font-normal normal-case tracking-normal">· {list.length} screenshot{list.length !== 1 && "s"}</span>
          </h3>
          <div className="divide-y divide-zinc-100 overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-sm">
            {list.map(u => <UploadRow key={u.id} u={u} staff={staff} reload={load} />)}
          </div>
        </section>
      ))}
    </div>
  );
}

function UploadRow({ u, staff, reload }: { u: Upload; staff: boolean; reload: () => void }) {
  const [adding, setAdding] = useState(false);
  const failed = needsAttention(u);
  return (
    <div className={`flex flex-col gap-3 p-3 sm:flex-row sm:gap-5 sm:p-4 ${failed ? "bg-red-50/40" : ""}`}>
      {/* Wide crop of the part of the screenshot with the name and headline, so the reading can be checked
          against the details next to it. Click for the whole image. */}
      <Screenshot uploadId={u.id} className="group relative block shrink-0"
        imgClassName="h-44 w-full rounded-lg border border-zinc-200 bg-zinc-100 object-cover object-[50%_20%] sm:w-72">
        <span className="absolute bottom-2 right-2 rounded-md bg-zinc-900/70 px-2 py-0.5 text-xs font-medium text-white opacity-0 transition-opacity group-hover:opacity-100">
          Click for full screenshot
        </span>
      </Screenshot>
      <div className="min-w-0 flex-1 space-y-2">
        {u.extraction_status === "pending" && (
          <p className="flex items-center gap-2 text-sm text-zinc-600">
            <span className="h-2 w-2 animate-pulse rounded-full bg-amber-500" />{u.error ?? "Reading the screenshot…"}
          </p>
        )}
        {failed && (
          <p className="text-sm text-red-700">
            Couldn't read this screenshot{u.error ? ` (${u.error.replace(/\.$/, "")})` : ""}.{" "}
            {staff ? "Add the people in it by hand." : "The officer will enter it by hand."}
          </p>
        )}
        {u.contacts.map(c => (
          <div key={c.id} className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              {staff
                ? <a className="font-semibold text-violet-950 hover:text-violet-700 hover:underline" href={`#/contacts/${c.id}`}>{c.name}</a>
                : <div className="font-semibold text-violet-950">{c.name}</div>}
              <div className="truncate text-sm text-zinc-500" title={[c.designation, c.company.name].filter(Boolean).join(" @ ")}>
                {[c.designation, c.company.name].filter(Boolean).join(" @ ")}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <StatusBadge c={c} />
              {staff && (
                <button className="rounded-md px-2 py-0.5 text-xs font-medium text-red-700 hover:bg-red-50" aria-label={`Delete ${c.name}`}
                  onClick={() => confirm(`Delete ${c.name} with their messages and history? This can't be undone.`)
                    && api(`/contacts/${c.id}`, "DELETE").then(reload, e => alert(e.message))}>
                  Delete
                </button>
              )}
            </div>
          </div>
        ))}
        {u.unclear && <p className="text-xs font-medium text-amber-700">Unclear image: check the details.</p>}
        <div className="flex flex-wrap items-center gap-x-3 text-xs text-zinc-500">
          <span>{timeOf(u.created_at)}{staff && ` · from ${u.uploaded_by_name}`}</span>
          {staff && !adding && (
            <button className="font-medium text-violet-700 hover:underline" onClick={() => setAdding(true)}>+ Add a person by hand</button>
          )}
        </div>
        {adding && <AddPerson uploadId={u.id} done={() => { setAdding(false); reload(); }} cancel={() => setAdding(false)} />}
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
    <form onSubmit={submit} className="grid gap-2 rounded-lg bg-zinc-50 p-3 sm:grid-cols-3">
      {field("name", "Name", true)}{field("designation", "Designation")}{field("company", "Company", true)}
      <div className="flex gap-2 sm:col-span-3">
        <button className="btn">Add</button>
        <button type="button" className="btn-light" onClick={cancel}>Cancel</button>
      </div>
      {error && <p className="text-sm text-red-600 sm:col-span-3">{error}</p>}
    </form>
  );
}
