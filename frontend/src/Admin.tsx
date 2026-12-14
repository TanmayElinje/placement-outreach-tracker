import { Suspense, useState } from "react";
import { Icon, Waiting } from "./Art";
import { ask, Modal } from "./ask";
import { api, useKept, useLive, type Role, type User } from "./api";

const ROLES: [Role, string][] = [["officer", "Placement officer"], ["uploader", "Uploader (HoD)"], ["admin", "Admin (owner)"]];

export function Admin() {
  const [users, setUsers] = useKept<User[]>("users");
  const [error, setError] = useState("");
  const [invite, setInvite] = useState<{ name: string; code: string; link: string | null } | null>(null);
  const [adding, setAdding] = useState(false);
  const [changing, setChanging] = useState<User | null>(null); // whose password
  const load = () => api<User[]>("/users").then(setUsers);
  useLive(load, []);

  const call = async (fn: () => Promise<unknown>) => {
    setError("");
    try { await fn(); await load(); return true; } catch (e: any) { setError(e.message); return false; }
  };
  const patch = (u: User, body: object) => call(() => api(`/users/${u.id}`, "PATCH", body));
  const remove = async (u: User) => {
    if (await ask({ title: `Delete ${u.name}'s account?`, text: "This can't be undone.", yes: "Delete" })) call(() => api(`/users/${u.id}`, "DELETE"));
  };
  const makeInvite = (u: User) => call(async () => {
    const r = await api<{ code: string; link: string | null }>(`/users/${u.id}/telegram-invite`, "POST");
    setInvite({ name: u.name, ...r });
  });
  const unlink = async (u: User) => {
    if (await ask({ title: `Unlink ${u.name}'s Telegram?`, text: "The bot stops answering them until they're invited again.", yes: "Unlink" }))
      call(() => api(`/users/${u.id}/telegram-unlink`, "POST"));
  };
  const problem = error && <p role="alert" className="mb-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>;

  if (!users) return <Waiting rows={3} />;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <p className="max-w-2xl text-sm text-slate-500">
          Only the admin can add or delete accounts and change passwords. If someone forgets their password, set a new one here
          and tell them. Accounts with uploads or activity can't be deleted; untick Active to stop them logging in.
        </p>
        <button className="btn" onClick={() => { setError(""); setAdding(true); }}><Icon name="plus" className="size-4" />Add user</button>
      </div>
      {!adding && !changing && problem}
      <ul className="divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-paper shadow-sm">
        {users.map(u => (
          <li key={u.id} className="grid gap-x-6 gap-y-4 p-5 text-sm sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_11rem_15rem_auto] lg:items-center">
            <div>
              <p className={`text-base font-medium ${u.is_active ? "text-slate-900" : "text-slate-400"}`}>{u.name}</p>
              <p className="text-slate-500">{u.username}</p>
              <label className="mt-2 flex w-fit items-center gap-2"><input type="checkbox" checked={u.is_active} onChange={e => patch(u, { is_active: e.target.checked })} />Active</label>
            </div>
            <label className="label">Role
              <select className="input mt-1.5" value={u.role} onChange={e => patch(u, { role: e.target.value })}>
                {ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            {u.role === "officer"
              ? <label className="label">Email for notices
                  <input key={u.email ?? ""} className="input mt-1.5" type="email" placeholder="name@example.com" defaultValue={u.email ?? ""}
                    onBlur={e => e.target.value.trim() !== (u.email ?? "") && patch(u, { email: e.target.value })} />
                </label>
              : <p className="hidden text-slate-400 lg:block">Only officers get notices</p>}
            <div className="-mx-2 flex flex-wrap sm:col-span-2 lg:col-span-1 lg:flex-col lg:items-start">
              {u.telegram_linked
                ? <button className="btn-text" title="Telegram is linked" onClick={() => unlink(u)}>Unlink Telegram</button>
                : <button className="btn-text" onClick={() => makeInvite(u)}>Telegram invite</button>}
              <button className="btn-text" onClick={() => { setError(""); setChanging(u); }}>Change password</button>
              <button className="btn-text text-rose-700 hover:bg-rose-50" onClick={() => remove(u)}>Delete</button>
            </div>
          </li>
        ))}
      </ul>

      <Suspense fallback={null}>
        {adding && <Modal title="Add user" onClose={() => setAdding(false)}>{problem}<AddUser add={async f => { if (await call(() => api("/users", "POST", f))) setAdding(false); }} /></Modal>}
        {changing && (
          <Modal title={`New password for ${changing.name}`} onClose={() => setChanging(null)}>
            {problem}
            <form className="space-y-4" onSubmit={async e => {
              e.preventDefault();
              if (await patch(changing, { password: String(new FormData(e.currentTarget).get("password")) })) setChanging(null);
            }}>
              <label className="label">Password, at least 8 characters
                <input className="input mt-1.5" type="password" name="password" required minLength={8} autoFocus autoComplete="new-password" /></label>
              <button className="btn w-full">Change password</button>
            </form>
          </Modal>
        )}
        {invite && (
          <Modal title={`Telegram invite for ${invite.name}`} subtitle="Works once, for 7 days" onClose={() => setInvite(null)}>
            <div className="space-y-4">
              {invite.link && <p>Send them this link: <a className="link break-all" href={invite.link} target="_blank" rel="noreferrer">{invite.link}</a></p>}
              <p>Or they open the bot and send <code className="rounded bg-slate-100 px-1.5 py-0.5 text-base">/start {invite.code}</code></p>
              <button className="btn w-full" onClick={() => setInvite(null)}>Done</button>
            </div>
          </Modal>
        )}
      </Suspense>
    </div>
  );
}

function AddUser({ add }: { add: (f: object) => void }) {
  const [form, setForm] = useState({ name: "", username: "", password: "", role: "officer" as Role });
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [k]: e.target.value });
  return (
    <form onSubmit={e => { e.preventDefault(); add(form); }} className="space-y-4">
      <label className="label">Name<input className="input mt-1.5" value={form.name} onChange={set("name")} required autoFocus /></label>
      <label className="label">Username<input className="input mt-1.5" value={form.username} onChange={set("username")} required autoComplete="off" /></label>
      <label className="label">Password, at least 8 characters
        <input className="input mt-1.5" type="password" value={form.password} onChange={set("password")} required minLength={8} autoComplete="new-password" /></label>
      <label className="label">Role
        <select className="input mt-1.5" value={form.role} onChange={set("role")}>{ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      </label>
      <button className="btn w-full">Add user</button>
    </form>
  );
}
