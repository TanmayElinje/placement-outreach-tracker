import { useEffect, useMemo, useState } from "react";
import { api, RELAYED, useKept, useLive, ApiError, fmtDay, go, tabHeaders, takeShared, todayIST, type ContactBrief, type ContactDetail, type Upload } from "./api";
import { Icon, Waiting } from "./Art";
import { ask, say } from "./ask";
import { roleAt, StatusBadge } from "./Contacts";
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
        className={`group flex cursor-pointer flex-col items-center rounded-2xl border-2 border-dashed px-6 py-12 text-center transition-colors duration-200 has-focus-visible:border-accent-500 sm:py-16 ${over
          ? "border-accent-500 bg-accent-100" : "border-slate-300 bg-paper hover:border-accent-400"}`}>
        <input type="file" accept="image/png,image/jpeg,image/webp" multiple className="sr-only"
          onChange={e => { add(e.target.files); e.target.value = ""; }} />
        {/* The mouth of a letterbox. It opens when something is held over it. */}
        <span className="rounded-xl bg-accent-800 p-4 shadow-lift" aria-hidden="true">
          <span className={`block h-3 w-40 rounded bg-accent-950 shadow-[inset_0_3px_4px_rgb(0_0_0/0.6)] transition-transform duration-300 ease-out sm:w-52 ${over ? "scale-y-200" : "group-hover:scale-y-130"}`} />
        </span>
        <span className="mt-6 font-display text-xl text-slate-900">Drop LinkedIn screenshots here</span>
        <span className="mt-1.5 max-w-md text-sm text-slate-500">or click to choose them. You can also paste one with Ctrl+V. Several at once is fine.</span>
      </label>

      {files.length > 0 && (
        <div className="card rise space-y-4">
          <div className="flex flex-wrap gap-3">
            {files.map((f, i) => (
              <div key={i} className="relative">
                <img src={previews[i]} alt={f.name} className={`h-28 w-20 rounded-lg border object-cover object-top ${repeats.includes(i)
                  ? "border-rose-600 opacity-60 ring-2 ring-rose-600" : "border-slate-200"}`} />
                {repeats.includes(i) && <span className="absolute inset-x-1 bottom-1 rounded bg-rose-700 text-center text-xs font-medium text-white">Repeat</span>}
                <button type="button" aria-label={`Remove ${f.name}`} onClick={() => change(files.filter((_, j) => j !== i))}
                  className="absolute -top-2 -right-2 grid size-7 cursor-pointer place-items-center rounded-full bg-accent-950 text-white hover:bg-rose-600"><Icon name="close" className="size-3.5" /></button>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="btn" disabled={busy || repeats.length > 0} onClick={submit}>
              {busy ? "Uploading…" : `Upload ${files.length} screenshot${files.length > 1 ? "s" : ""}`}
            </button>
            {repeats.length > 0 && (
              <button className="btn-light border-rose-300 text-rose-700" onClick={() => change(files.filter((_, j) => !repeats.includes(j)))}>
                Remove repeats ({repeats.length})
              </button>
            )}
            <button className="btn-light" onClick={() => change([])}>Clear</button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm whitespace-pre-line text-rose-700">{error}</p>}

      {ids.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold">Just uploaded</h2>
            <a className="btn-text -mr-2" href="#/uploads">{staff ? "All screenshots" : "All my screenshots"}<Icon name="next" className="size-4" /></a>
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
  const [stage, setStage] = useState<Stage>("all");
  const query = ids ? `?ids=${ids.join(",")}` : "";
  const [rows, setRows] = useKept<Upload[]>(`uploads${query}`);
  const load = () => api<Upload[]>(`/uploads${query}`).then(setRows);
  useLive(load, [query]);

  // While something is still being read, check again every few seconds.
  const pending = rows?.some(u => u.extraction_status === "pending");
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(load, RELAYED ? 15000 : 4000);
    return () => clearInterval(t);
  }, [pending, query]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!rows) return <Waiting />;
  if (!rows.length) return <p className="empty">No screenshots yet</p>;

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
    <div className="space-y-6">
      {reading > 0 && (
        <p className="flex items-baseline gap-3 rounded-2xl border-l-4 border-amber-400 bg-amber-50 px-5 py-3 text-sm text-slate-800">
          <span className="reading size-2 shrink-0 rounded-full bg-amber-500" />
          <span>{reading === 1 ? "1 screenshot is" : `${reading} screenshots are`} still being read, one at a time (about a minute each).
          People appear here as each one finishes.</span>
        </p>
      )}
      {overview && (
        <div className="space-y-4">
          <p className="text-sm">
            <span className="font-semibold text-slate-900">{rows.length}</span> screenshot{rows.length !== 1 && "s"} gave <span className="font-semibold text-slate-900">{people.length}</span> {people.length === 1 ? "person" : "people"}:{" "}
            {count("new")} not contacted yet, {count("progress")} in progress, {count("closed")} closed.
          </p>
          <div className="-mx-4 flex gap-6 overflow-x-auto border-b border-slate-300 px-4 sm:mx-0 sm:px-0">
            {STAGES.filter(([s]) => s !== "attention" || count("attention") > 0).map(([s, label]) => (
              <button key={s} onClick={() => setStage(s)} aria-pressed={stage === s}
                className={`cursor-pointer border-b-2 py-3 text-sm whitespace-nowrap transition-colors duration-150 ${stage === s
                  ? "border-accent-600 font-semibold text-slate-900" : "border-transparent text-slate-500 hover:text-slate-900"}`}>
                {label} <span className={`tabular-nums ${s === "attention" ? "font-medium text-rose-700" : "font-normal text-slate-400"}`}>{count(s)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {!days.length && <p className="empty">Nothing here</p>}
      {days.map(([key, list]) => (
        <section key={key}>
          <h3 className="mb-3 text-sm font-semibold">
            {dayLabel(key)} <span className="ml-1 font-normal text-slate-500">{list.length} screenshot{list.length !== 1 && "s"}</span>
          </h3>
          <div className="divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-paper shadow-sm">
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
  const remove = async (c: ContactBrief) => {
    if (await ask({ title: `Delete ${c.name}?`, text: "Their messages and history are deleted too. This can't be undone.", yes: "Delete" }))
      api(`/contacts/${c.id}`, "DELETE").then(reload, e => say(e.message));
  };
  return (
    <div className="flex flex-col gap-4 p-4 sm:flex-row sm:gap-6 sm:p-5">
      {/* Wide crop of the part of the screenshot with the name and headline, so the reading can be checked
          against the details next to it. Click for the whole image. */}
      <Screenshot uploadId={u.id} className="block shrink-0"
        imgClassName="h-40 w-full rounded-lg border border-slate-200 bg-slate-100 object-cover object-[50%_20%] sm:w-64" />
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        {u.extraction_status === "pending" && (
          <p className="flex items-center gap-2.5 text-sm">
            <span className="reading size-2 shrink-0 rounded-full bg-amber-500" />{u.error ?? "Reading the screenshot…"}
          </p>
        )}
        {failed && (
          <p className="border-l-4 border-rose-500 pl-3 text-sm text-rose-700">
            Couldn't read this screenshot{u.error ? ` (${u.error.replace(/\.$/, "")})` : ""}.{" "}
            {staff ? "Add the people in it by hand." : "The officer will enter it by hand."}
          </p>
        )}
        {u.contacts.map(c => (
          <div key={c.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
            <div className="min-w-48 flex-1">
              {staff
                ? <a className="font-medium text-slate-900 underline decoration-transparent underline-offset-4 transition-colors hover:decoration-accent-500" href={`#/contacts/${c.id}`}>{c.name}</a>
                : <span className="font-medium text-slate-900">{c.name}</span>}
              <div className="text-sm text-slate-500">{roleAt(c)}</div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <StatusBadge c={c} />
              {staff && <button className="btn-text text-slate-400 hover:bg-rose-50 hover:text-rose-700" title={`Delete ${c.name}`} aria-label={`Delete ${c.name}`} onClick={() => remove(c)}><Icon name="trash" className="size-4" /></button>}
            </div>
          </div>
        ))}
        {u.unclear && <p className="text-sm font-medium text-amber-700">Unclear image: check the details</p>}
        <div className="mt-auto flex flex-wrap items-center gap-x-3 text-sm text-slate-500">
          <span>{timeOf(u.created_at)}{staff && `, from ${u.uploaded_by_name}`}</span>
          {staff && !adding && <button className="btn-text" onClick={() => setAdding(true)}><Icon name="plus" className="size-4" />Add a person by hand</button>}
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
    <input className="input" aria-label={label} placeholder={label} value={f[k]} required={required} onChange={e => setF({ ...f, [k]: e.target.value })} />;
  return (
    <form onSubmit={submit} className="rise grid gap-2 border-t border-slate-200 pt-4 sm:grid-cols-3">
      {field("name", "Name", true)}{field("designation", "Designation")}{field("company", "Company", true)}
      <div className="flex gap-2 sm:col-span-3">
        <button className="btn">Add</button>
        <button type="button" className="btn-light" onClick={cancel}>Cancel</button>
      </div>
      {error && <p className="text-sm text-rose-700 sm:col-span-3">{error}</p>}
    </form>
  );
}
