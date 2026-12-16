import { lazy, Suspense, useEffect, useState } from "react";
import { Postmark } from "./Art";

// Pop-ups and passing messages, in place of the browser's own boxes.
export const Modal = lazy(() => import("./Overlay").then(m => ({ default: m.Modal })));
const QuestionBox = lazy(() => import("./Overlay").then(m => ({ default: m.QuestionBox })));

export type Question = { title: string; text: string; yes: string };
let put: (q: (Question & { answer: (yes: boolean) => void }) | null) => void = () => {};
/** A yes or no before something is taken away: `if (await ask({...})) ...` */
export const ask = (q: Question) => new Promise<boolean>(answer => put({ ...q, answer }));

/** A problem to tell, where there's no better place on the page for it. */
export const say = (text: string) => dispatchEvent(new CustomEvent("say", { detail: text }));

/** The postmark comes down over the page: good news only (a reply, a drive, a hire). */
export const postmark = (text: string) => dispatchEvent(new CustomEvent("postmark", { detail: text }));

/** Mounted once, in App. */
export function Messages() {
  const [question, setQuestion] = useState<Parameters<typeof put>[0]>(null);
  const [toast, setToast] = useState<{ text: string; bad?: boolean; going?: boolean } | null>(null);
  const [mark, setMark] = useState<{ text: string; n: number } | null>(null);
  useEffect(() => {
    put = q => setQuestion(was => { was?.answer(false); return q; });
    let timer = 0;
    const show = (text: string, bad = false) => {
      setToast({ text, bad });
      clearTimeout(timer);
      timer = window.setTimeout(() => setToast(t => t && { ...t, going: true }), bad ? 5000 : 1800);
    };
    const saved = () => show("Saved");
    const told = (e: Event) => show((e as CustomEvent<string>).detail, true);
    const down = (e: Event) => {
      setMark(was => ({ text: (e as CustomEvent<string>).detail, n: (was?.n ?? 0) + 1 }));
      setTimeout(() => setMark(null), 1200);
    };
    addEventListener("saved", saved); addEventListener("say", told); addEventListener("postmark", down);
    return () => { removeEventListener("saved", saved); removeEventListener("say", told); removeEventListener("postmark", down); clearTimeout(timer); };
  }, []);
  const today = new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  return (
    <>
      {toast && (
        <div role="status" onAnimationEnd={() => toast.going && setToast(null)} className={`${toast.going ? "toast-out" : "toast-in"} fixed bottom-24 left-1/2 z-50 w-max max-w-[90vw] -translate-x-1/2 rounded-lg px-4 py-2 text-sm font-medium text-white shadow-lift md:bottom-6 print:hidden ${
          toast.bad ? "bg-rose-700" : "bg-accent-950"}`}>{toast.text}</div>
      )}
      {mark && (
        <div key={mark.n} className="leave pointer-events-none fixed inset-0 z-50 grid place-items-center print:hidden" aria-hidden="true">
          <Postmark className="stamp w-72 text-pink-600 sm:w-96 dark:text-pink-400" round="OUTREACH TRACKER · C-DAC MUMBAI ·" lines={[mark.text, today]} />
        </div>
      )}
      {question && (
        <Suspense fallback={null}>
          <QuestionBox question={question} answer={yes => { question.answer(yes); setQuestion(null); }} />
        </Suspense>
      )}
    </>
  );
}
