import { useState } from "react";
import { ago, api, go, useKept, useLive } from "./api";
import { Icon } from "./Art";

type Notice = { id: number; text: string; link: string; created_at: string; read: boolean };
const PAGE = 5;  // notices shown at a time; the buttons page through older and newer ones

// The officer's notices (backend services/notifications.py): the 9:30 AM Today list and screenshots the HoD
// sent. The same ones reach the Android app and, if set up, email.
// `row` and `reveal`: how a line of the side menu looks, where it is one; on its own it is the phone's button.
export function Bell({ row, reveal }: { row?: string; reveal?: string }) {
  const [kept, setNotes] = useKept<Notice[]>("notices");
  const notes = kept ?? [];
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);  // fading out, then gone
  const [start, setStart] = useState(0);  // position of the first notice shown
  const [step, setStep] = useState(0);  // the last page turn: 1 = to older ones, -1 = to newer, 0 = none yet
  useLive(() => api<Notice[]>("/notifications").then(setNotes, () => {}), []);
  const unread = notes.filter(n => !n.read).length;

  const toggle = () => {
    if (open) { setClosing(true); setNotes(notes.map(n => ({ ...n, read: true }))); return; }
    setOpen(true); setStart(0); setStep(0);
    if (unread) api("/notifications/read", "POST").catch(() => {});  // still shown bold until closed
  };
  const turn = (by: number) => { setStart(start + by * PAGE); setStep(by); };
  const follow = (n: Notice) => { toggle(); if (n.link) go(n.link); };
  const pager = "btn-text min-h-8 px-2 disabled:invisible";

  return (
    <>
      <button onClick={toggle} aria-expanded={open} aria-label={unread ? `Notifications, ${unread} new` : "Notifications"}
        className={row ?? "relative grid size-10 cursor-pointer place-items-center rounded-lg hover:bg-white/10"}>
        <Icon name="bell" className={row ? undefined : "size-5.5"} />
        {row && <span className={`flex-1 ${reveal}`}>Notifications</span>}
        {unread > 0 && <span className={`absolute rounded-full bg-pink-600 px-1.5 text-xs leading-4.5 font-semibold text-white tabular-nums ${row ? "top-1 left-6" : "top-0.5 right-0"}`}>{unread}</span>}
      </button>
      {open && <>
        <div className="fixed inset-0 z-40" onClick={toggle} />
        <div role="dialog" aria-label="Notifications" onKeyDown={e => e.key === "Escape" && toggle()}
          onAnimationEnd={e => { if (closing && e.target === e.currentTarget) { setOpen(false); setClosing(false); } }}
          className={`${closing ? "fade-out" : "pop"} fixed z-50 max-h-[80vh] overflow-y-auto rounded-2xl border border-slate-200 bg-paper text-slate-700 shadow-lift ${row
            ? "bottom-4 left-63 w-96 origin-bottom-left" : "inset-x-3 top-16 origin-top-right"}`}>
          <h2 className="border-b border-slate-200 px-4 py-3 text-sm font-semibold">Notifications</h2>
          {notes.length === 0
            ? <p className="p-4 text-sm text-slate-500">Nothing yet. The 9:30 AM list and screenshots from the HoD show up here.</p>
            : <div key={start} className={step ? "page-in" : undefined} style={{ "--from": `${step * 8}px` } as React.CSSProperties}>
              {notes.slice(start, start + PAGE).map(n => (
              <button key={n.id} onClick={() => follow(n)}
                className="relative block w-full cursor-pointer border-b border-slate-200 py-3 pr-4 pl-8 text-left text-sm transition-colors last:border-0 hover:bg-accent-50">
                {!n.read && <span className="absolute top-5 left-4 size-2 rounded-full bg-pink-600" />}
                <span className={`block whitespace-pre-line ${n.read ? "text-slate-600" : "font-medium text-slate-900"}`}>{n.text}</span>
                <span className="mt-1 block text-xs text-slate-400">{ago(n.created_at)}</span>
              </button>
            ))}</div>}
          {notes.length > PAGE && (
            <div className="flex items-center justify-between gap-2 border-t border-slate-200 p-2">
              <button disabled={start === 0} onClick={() => turn(-1)} className={pager}>Show previous 5</button>
              <span className="text-xs text-slate-400 tabular-nums">{start + 1}–{Math.min(start + PAGE, notes.length)} of {notes.length}</span>
              <button disabled={start + PAGE >= notes.length} onClick={() => turn(1)} className={pager}>Show 5 more</button>
            </div>
          )}
        </div>
      </>}
    </>
  );
}
