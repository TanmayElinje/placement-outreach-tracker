import { useEffect, useState } from "react";
import { api, type Role, type User } from "./api";

const ROLES: [Role, string][] = [["officer", "Placement officer"], ["uploader", "Uploader (HoD)"], ["admin", "Admin (owner)"]];

export function Admin() {
  const [users, setUsers] = useState<User[]>([]);
  const [error, setError] = useState("");
  const load = () => api<User[]>("/users").then(setUsers);
  useEffect(() => { load(); }, []);

  const call = async (fn: () => Promise<unknown>) => {
    setError("");
    try { await fn(); await load(); return true; } catch (e: any) { setError(e.message); return false; }
  };
  const patch = (u: User, body: object) => call(() => api(`/users/${u.id}`, "PATCH", body));
  const remove = (u: User) => {
    if (confirm(`Delete ${u.name}'s account? This can't be undone.`)) call(() => api(`/users/${u.id}`, "DELETE"));
  };
  const resetPassword = (u: User) => {
    const password = prompt(`New password for ${u.name} (at least 8 characters)`);
    if (password) patch(u, { password });
  };

  const [form, setForm] = useState({ name: "", username: "", password: "", role: "officer" as Role });
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await call(() => api("/users", "POST", form))) setForm({ name: "", username: "", password: "", role: "officer" });
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-stone-600">
        Only the admin can add or delete accounts and change passwords. If someone forgets their password, set a new one here
        and tell them. Accounts with uploads or activity can't be deleted; untick Active to stop them logging in.
      </p>
      {error && <p className="rounded bg-rose-50 p-2 text-sm text-rose-700">{error}</p>}
      <div className="overflow-x-auto rounded-lg border border-stone-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-stone-50 text-left text-stone-600">
            <tr><th className="p-2">Name</th><th className="p-2">Username</th><th className="p-2">Role</th><th className="p-2">Active</th><th /></tr>
          </thead>
          <tbody>
            {users.map(u => (
              <tr key={u.id} className="border-t border-stone-100">
                <td className="p-2">{u.name}</td>
                <td className="p-2">{u.username}</td>
                <td className="p-2">
                  <select className="input w-auto" value={u.role} onChange={e => patch(u, { role: e.target.value })}>
                    {ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </td>
                <td className="p-2"><input type="checkbox" checked={u.is_active} onChange={e => patch(u, { is_active: e.target.checked })} /></td>
                <td className="whitespace-nowrap p-2 text-right">
                  <button className="btn-light" onClick={() => resetPassword(u)}>Change password</button>{" "}
                  <button className="btn-light text-rose-700" onClick={() => remove(u)}>Delete</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <form onSubmit={add} className="card grid gap-3 sm:grid-cols-5">
        <input className="input" placeholder="Name" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} required />
        <input className="input" placeholder="Username" value={form.username} onChange={e => setForm({ ...form, username: e.target.value })} required />
        <input className="input" type="password" placeholder="Password (8+ chars)" value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} required minLength={8} />
        <select className="input" value={form.role} onChange={e => setForm({ ...form, role: e.target.value as Role })}>
          {ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <button className="btn">Add user</button>
      </form>
    </div>
  );
}
