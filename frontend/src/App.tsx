import { useEffect, useState } from "react";
import { api, setOnUnauthorized, type User } from "./api";
import { Contacts } from "./Contacts";
import { ContactPage } from "./ContactPage";
import { Companies, CompanyPage } from "./Companies";
import { Admin } from "./Admin";
import { UploadPage, UploadsPage } from "./Uploads";
import { Today } from "./Today";
import { Dashboard } from "./Dashboard";

// Hash routing (#/contacts/3): no router dependency, no server fallback config.
function useRoute() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return hash.replace(/^#\/?/, "").split("/");
}


export default function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [section, id] = useRoute();

  useEffect(() => {
    setOnUnauthorized(() => setUser(null));
    api<User>("/auth/me").then(setUser, () => setUser(null));
  }, []);

  if (user === undefined) return null;
  if (!user) return <Login onLogin={setUser} />;

  const staff = user.role !== "uploader";
  const nav: [string, string][] = staff
    ? [["today", "Today"], ["contacts", "Contacts"], ["companies", "Companies"], ["uploads", "Uploads"], ["upload", "Upload"], ["dashboard", "Dashboard"]]
    : [["upload", "Upload"], ["uploads", "My uploads"]];
  if (user.role === "admin") nav.push(["admin", "Admin"]);
  const current = section || (staff ? "today" : "upload");

  let page;
  if (current === "upload") page = <UploadPage staff={staff} />;
  else if (current === "uploads") page = <UploadsPage staff={staff} />;
  else if (!staff) page = <div className="card">Page not found.</div>;
  else if (current === "today") page = <Today />;
  else if (current === "dashboard") page = <Dashboard />;
  else if (current === "contacts" && id) page = <ContactPage id={Number(id)} />;
  else if (current === "contacts") page = <Contacts />;
  else if (current === "companies" && id) page = <CompanyPage id={Number(id)} />;
  else if (current === "companies") page = <Companies />;
  else if (current === "admin" && user.role === "admin") page = <Admin />;
  else page = <div className="card">Page not found.</div>;

  const logout = async () => { await api("/auth/logout", "POST"); setUser(null); };

  return (
    <div className="mx-auto max-w-5xl px-4 pb-10">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 py-4">
        <span className="font-semibold">Outreach Tracker</span>
        {/* On phones the links get their own row that scrolls sideways instead of wrapping. */}
        <nav className="order-last -mx-4 flex w-full gap-4 overflow-x-auto whitespace-nowrap px-4 md:order-none md:mx-0 md:w-auto md:px-0">
          {nav.map(([key, label]) => (
            <a key={key} href={`#/${key}`} className={current === key ? "font-medium text-blue-700" : "text-gray-600"}>{label}</a>
          ))}
        </nav>
        <span className="ml-auto text-sm text-gray-500">{user.name}</span>
        <button className="btn-light" onClick={logout}>Log out</button>
      </header>
      {page}
    </div>
  );
}

function Login({ onLogin }: { onLogin: (u: User) => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try { onLogin(await api<User>("/auth/login", "POST", { username, password })); }
    catch (err: any) { setError(err.message); }
  };
  return (
    <form onSubmit={submit} className="card mx-auto mt-24 max-w-sm space-y-3">
      <h1 className="text-lg font-semibold">Outreach Tracker</h1>
      <label className="block text-sm">Username
        <input className="input" value={username} onChange={e => setUsername(e.target.value)} autoFocus autoComplete="username" />
      </label>
      <label className="block text-sm">Password
        <input className="input" type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" />
      </label>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button className="btn w-full">Log in</button>
    </form>
  );
}
