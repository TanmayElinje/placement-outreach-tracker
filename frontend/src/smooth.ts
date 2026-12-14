import { flushSync } from "react-dom";

/** Where the mouse or finger last went down, and when. */
let pressed = { x: 0, y: 0, at: -Infinity };
document.addEventListener(
  "pointerdown",
  (e) => {
    pressed = { x: e.clientX, y: e.clientY, at: performance.now() };
  },
  true,
);

/** The point a change opens out from: what was just pressed, or what the
 *  keyboard is on, or the middle where it was neither (Back, say). */
function origin(): { x: number; y: number } {
  if (performance.now() - pressed.at < 1500) return pressed;
  const on = document.activeElement;
  if (on && on !== document.body) {
    const at = on.getBoundingClientRect();
    if (at.width) return { x: at.left + at.width / 2, y: at.top + at.height / 2 };
  }
  return { x: innerWidth / 2, y: innerHeight / 2 };
}

/** The side a page comes in from. */
export type Side = "top" | "bottom" | "left" | "right";

const TIME = 520;

/** Changes in a row that were slow to begin. A phone that keeps somebody
 *  waiting on the flourish is spared it: two, and the rest are plain. */
let slow = 0;
const TOO_SLOW = 400;

/** The colours open out in a circle from what was pressed. */
function openOut(root: HTMLElement) {
  const { x, y } = origin();
  const reach = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  root.animate(
    { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${reach}px at ${x}px ${y}px)`] },
    { duration: TIME, easing: "cubic-bezier(0.4, 0, 0.2, 1)", pseudoElement: "::view-transition-new(root)" },
  );
}

/** A page is a sheet laid over the last one, which gives way a little. Its
 *  leading edge is purple, or two pages of one colour would show no edge. */
function layOver(root: HTMLElement, side: Side): HTMLElement {
  const move = (part: number) => {
    const far = `${side === "right" || side === "bottom" ? part : -part}%`;
    return side === "left" || side === "right" ? `translateX(${far})` : `translateY(${far})`;
  };
  const timing = { duration: TIME, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };
  root.animate({ transform: [move(100), "none"] }, { ...timing, pseudoElement: "::view-transition-new(root)" });
  root.animate(
    { transform: ["none", move(-14)], opacity: [1, 0.8] },
    // Not held at the end: held, it would be there for the next change too.
    { ...timing, pseudoElement: "::view-transition-old(root)" },
  );
  const edge = document.createElement("div");
  edge.className = `sheet-edge sheet-edge-${side}`;
  document.body.append(edge);
  edge.animate({ opacity: [1, 1, 0], offset: [0, 0.45, 1] }, { duration: TIME, fill: "forwards" });
  return edge;
}

/**
 * Change what is on the page without a jump. The two kinds look different
 * because they are: "theme" is the same page in other colours, and a side is
 * another page arriving from there. The browser does the work, keeping a
 * picture of the old state while `change` makes the new. Where it cannot, or
 * less motion was asked for, the change simply happens.
 */
export function smoothly(kind: "theme" | Side, change: () => void, settle = 0): void {
  const root = document.documentElement;
  if (
    !("startViewTransition" in document) ||
    document.hidden ||
    slow >= 2 ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    change();
    return;
  }
  // index.css keeps the menu out of it when only the page is changing.
  const moving = kind === "theme" ? "theme" : "page";
  root.dataset.moving = moving;
  // While it runs the browser feels no mouse, and a menu held out by one
  // would shut and open again: it is held out here instead.
  if (document.querySelector(".menu:hover")) root.dataset.menu = "out";
  const began = performance.now();
  const going = document.startViewTransition(async () => {
    flushSync(change);
    // A page whose code is already here still takes a moment to appear.
    if (settle) await new Promise((done) => setTimeout(done, settle));
  });
  let edge: HTMLElement | null = null;
  going.ready
    .then(() => {
      slow = performance.now() - began > TOO_SLOW ? slow + 1 : 0;
      if (kind === "theme") openOut(root);
      else edge = layOver(root, kind);
    })
    // Cut short by another one, which is no error.
    .catch(() => {});
  going.finished
    .catch(() => {})
    .finally(() => {
      edge?.remove();
      if (root.dataset.moving === moving) delete root.dataset.moving;
      setTimeout(() => {
        if (!root.dataset.moving) delete root.dataset.menu;
      }, 120);
    });
}
