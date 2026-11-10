import { useRef } from "react";

/** A screenshot thumbnail; clicking it shows the full image in a popup on the same page.
 *  Uses the browser's <dialog>: Esc closes it for free; a click outside the image closes it too. */
export function Screenshot({ uploadId, className = "", imgClassName = "", children }:
  { uploadId: number; className?: string; imgClassName?: string; children?: React.ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const src = `/api/uploads/${uploadId}/file`;
  return (
    <>
      <button type="button" onClick={() => dialog.current?.showModal()} title="View screenshot"
        className={`cursor-zoom-in text-left ${className}`}>
        <img src={src} alt="Screenshot" className={imgClassName} />
        {children}
      </button>
      <dialog ref={dialog} onClick={e => e.target === dialog.current && dialog.current?.close()}
        className="m-auto max-h-[92vh] max-w-[94vw] overflow-visible bg-transparent p-0 backdrop:bg-zinc-950/75">
        <button type="button" onClick={() => dialog.current?.close()} aria-label="Close"
          className="absolute -top-3 -right-3 grid h-9 w-9 place-items-center rounded-full bg-white text-lg font-bold text-zinc-700 shadow-lg hover:text-violet-800">
          ✕
        </button>
        <img src={src} alt="Screenshot" className="max-h-[90vh] max-w-[92vw] rounded-lg bg-white object-contain shadow-2xl" />
      </dialog>
    </>
  );
}
