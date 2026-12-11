import { useState } from "react";
import { ago, api, go, useLive } from "./api";

type Notice = { id: number; text: string; link: string; created_at: string; read: boolean };
const PAGE = 5;  // notices shown at a time; the buttons page through older and newer ones

// The officer's notices (backend services/notifications.py): the 9:30 AM Today list and screenshots the HoD
// sent. The same ones reach the Android app and, if set up, email. `side`: the panel opens to the right.
export function Bell({ side = false }: { side?: boolean }) {
  const [notes, setNotes] = useState<Notice[]>([]);
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState(0);  // position of the first notice shown
  useLive(() => api<Notice[]>("/notifications").then(setNotes), []);
  const unread = notes.filter(n => !n.read).length;

  const toggle = () => {
    setOpen(!open);
    setStart(0);
    if (!open && unread) api("/notifications/read", "POST").catch(() => {});  // still shown bold until closed
    else if (open) setNotes(notes.map(n => ({ ...n, read: true })));
  };
  const follow = (n: Notice) => { toggle(); if (n.link) go(n.link); };

  return (
    <div className="relative">
      <button onClick={toggle} aria-label={unread ? `Notifications, ${unread} new` : "Notifications"}
        className="relative grid h-9 w-9 place-items-center rounded-lg border border-white/25 text-violet-100 hover:bg-white/10">
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {unread > 0 && <span className="absolute -right-1.5 -top-1.5 rounded-full bg-pink-500 px-1.5 text-xs font-semibold text-white">{unread}</span>}
      </button>
      {open && <>
        <div className="fixed inset-0 z-40" onClick={toggle} />
        <div className={`absolute z-50 max-h-[70vh] w-80 overflow-y-auto rounded-xl border border-zinc-200 bg-white text-zinc-800 shadow-xl ${side
          ? "bottom-0 left-full ml-3" : "right-0 top-full mt-2"}`}>
          {notes.length === 0
            ? <p className="p-4 text-sm text-zinc-500">Nothing yet. The 9:30 AM list and screenshots from the HoD show up here.</p>
            : notes.slice(start, start + PAGE).map(n => (
              <button key={n.id} onClick={() => follow(n)}
                className={`block w-full border-b border-zinc-100 p-3 text-left text-sm last:border-0 hover:bg-violet-50 ${n.read ? "text-zinc-600" : "bg-violet-50/50"}`}>
                <span className={`block whitespace-pre-line ${n.read ? "" : "font-semibold text-zinc-900"}`}>{n.text}</span>
                <span className="mt-1 block text-xs text-zinc-400">{ago(n.created_at)}</span>
              </button>
            ))}
          {notes.length > PAGE && (
            <div className="flex items-center justify-between gap-2 border-t border-zinc-100 p-2 text-sm">
              <button disabled={start === 0} onClick={() => setStart(start - PAGE)}
                className="rounded-lg px-2 py-1 font-semibold text-violet-700 hover:bg-violet-50 disabled:invisible">Show previous 5</button>
              <span className="text-xs text-zinc-400">{start + 1}–{Math.min(start + PAGE, notes.length)} of {notes.length}</span>
              <button disabled={start + PAGE >= notes.length} onClick={() => setStart(start + PAGE)}
                className="rounded-lg px-2 py-1 font-semibold text-violet-700 hover:bg-violet-50 disabled:invisible">Show 5 more</button>
            </div>
          )}
        </div>
      </>}
    </div>
  );
}
