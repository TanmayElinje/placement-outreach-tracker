import { useEffect, useRef } from "react";

/**
 * One tooltip for the whole app, in place of the browser's own grey box.
 *
 * Nothing has to ask for it: whatever carries a `title` gets it. The title is
 * taken off only while the mouse is on the thing, so the browser does not
 * show its own as well, and is there the rest of the time for a screen
 * reader. Keyboard focus shows it too. Touch does not: there is no hovering.
 */
export function Tooltip() {
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const tip = box.current;
    if (!tip) return;
    let on: Element | null = null;
    let taken: string | null = null;
    let timer = 0;
    let hiddenAt = 0;

    const hide = () => {
      clearTimeout(timer);
      // Given back, unless the page has put a newer one there meanwhile.
      if (on && taken !== null && !on.hasAttribute("title")) on.setAttribute("title", taken);
      on = null;
      taken = null;
      if (tip.matches(":popover-open")) {
        tip.hidePopover();
        hiddenAt = Date.now();
      }
    };

    const place = (target: Element) => {
      const at = target.getBoundingClientRect();
      // Its full size: it is still growing into place when this runs.
      const size = { width: tip.offsetWidth, height: tip.offsetHeight };
      const gap = 8;
      let left = at.left + at.width / 2 - size.width / 2;
      let top = at.bottom + gap;
      if (target.closest("aside")) {
        // Beside the sidebar, not over the next thing in it.
        left = at.right + gap * 2;
        top = at.top + at.height / 2 - size.height / 2;
      } else if (top + size.height > innerHeight - gap) {
        top = at.top - size.height - gap;
      }
      tip.style.left = `${Math.max(gap, Math.min(left, innerWidth - size.width - gap))}px`;
      tip.style.top = `${Math.max(gap, Math.min(top, innerHeight - size.height - gap))}px`;
    };

    const show = (target: Element, text: string) => {
      const open = () => {
        if (!target.isConnected) return hide();
        tip.textContent = text;
        // In the top layer, so it is over a dialog as well as the page.
        tip.showPopover();
        place(target);
      };
      // The second one along comes at once: they are being read in turn.
      timer = window.setTimeout(open, Date.now() - hiddenAt < 400 ? 0 : 350);
    };

    const find = (e: Event) => (e.target instanceof Element ? e.target.closest("[title]:not(iframe)") : null);

    const over = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      if (on && e.target instanceof Node && on.contains(e.target)) return;
      hide();
      const target = find(e);
      const text = target?.getAttribute("title")?.trim();
      if (!target || !text) return;
      on = target;
      taken = text;
      target.removeAttribute("title");
      show(target, text);
    };
    const focus = (e: FocusEvent) => {
      const target = find(e);
      const text = target?.getAttribute("title")?.trim();
      if (!target || !text || !target.matches(":focus-visible")) return;
      hide();
      on = target;
      show(target, text);
    };
    const out = (e: PointerEvent) => !e.relatedTarget && hide();
    const key = (e: KeyboardEvent) => e.key === "Escape" && hide();

    document.addEventListener("pointerover", over);
    document.addEventListener("pointerout", out);
    document.addEventListener("pointerdown", hide);
    document.addEventListener("focusin", focus);
    document.addEventListener("focusout", hide);
    document.addEventListener("keydown", key);
    document.addEventListener("scroll", hide, true);
    return () => {
      hide();
      document.removeEventListener("pointerover", over);
      document.removeEventListener("pointerout", out);
      document.removeEventListener("pointerdown", hide);
      document.removeEventListener("focusin", focus);
      document.removeEventListener("focusout", hide);
      document.removeEventListener("keydown", key);
      document.removeEventListener("scroll", hide, true);
    };
  }, []);

  return <div ref={box} popover="manual" className="tooltip" aria-hidden="true" />;
}
