import { useEffect, useId, useRef, useState } from "react";

// Lucide-style outline icons, 24-unit paths, all at one size and stroke.
const PATHS = {
  today: "M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM9 15.5l2 2 4-4",
  contacts: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75",
  companies: "M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16M16 9h2a2 2 0 0 1 2 2v10M2 21h20M8 7h4M8 11h4M8 15h4",
  upload: "M12 15V3M7 8l5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4",
  uploads: "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM9 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM21 15l-3.1-3.1a2 2 0 0 0-2.8 0L6 21",
  dashboard: "M3 3v16a2 2 0 0 0 2 2h16M8 17v-4M13 17V8M18 17v-7",
  report: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h5",
  admin: "M12 3l8 3.5v5.2c0 4.6-3.3 8.2-8 9.3-4.7-1.1-8-4.7-8-9.3V6.5zM9 12l2 2 4-4",
  bell: "M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0",
  logout: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9",
  more: "M4 6h16M4 12h16M4 18h16",
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4",
  moon: "M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z",
  search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3",
  back: "M19 12H5M12 19l-7-7 7-7",
  next: "M5 12h14M12 5l7 7-7 7",
  out: "M15 3h6v6M10 14L21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6",
  plus: "M12 5v14M5 12h14",
  close: "M18 6L6 18M6 6l12 12",
  check: "M20 6L9 17l-5-5",
  pause: "M9 5v14M15 5v14",
  edit: "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z",
  trash: "M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6",
  download: "M12 3v12M7 10l5 5 5-5M4 21h16",
  print: "M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v8H6z",
} as const;
export type IconName = keyof typeof PATHS;

export function Icon({ name, className = "size-4.5" }: { name: IconName; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`shrink-0 ${className}`} fill="none" stroke="currentColor" strokeWidth={1.75}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>
  );
}

/** The app's mark: an O for outreach, open where the line leaves it for somebody else. */
export function Mark({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} fill="none" strokeLinecap="round" aria-hidden="true">
      <path d="M16.6 5.6A11 11 0 1 0 25.4 14.4" stroke="currentColor" strokeWidth="4.2" />
      <path d="M14.4 17.6L22 10" stroke="currentColor" strokeWidth="4.2" />
      <circle cx="27" cy="5" r="3.6" fill="var(--color-amber-400)" />
    </svg>
  );
}

/** Washes of the app's colours, behind every page. */
export const Backdrop = () => <div className="backdrop print:hidden" aria-hidden="true"><i className="wash" /><i className="wash" /><i className="wash" /></div>;

/** A round postmark: words around the edge, up to two lines in the middle, and the waves that cancel the stamp. */
export function Postmark({ round, lines, className = "", waves = true }: {
  round: string; lines: string[]; className?: string; waves?: boolean;
}) {
  const id = useId();
  return (
    <svg viewBox={waves ? "0 0 190 100" : "0 0 100 100"} className={className} fill="none" stroke="currentColor" aria-hidden="true">
      <circle cx="50" cy="50" r="46" strokeWidth="2.2" />
      <circle cx="50" cy="50" r="29" strokeWidth="1.4" />
      <path id={id} d="M50 50m-34.5 0a34.5 34.5 0 1 1 69 0a34.5 34.5 0 1 1 -69 0" stroke="none" />
      <g fill="currentColor" stroke="none" fontFamily="var(--font-display)" fontWeight="600">
        <text fontSize="9.5" textLength="205" lengthAdjust="spacing"><textPath href={`#${id}`}>{round}</textPath></text>
        {lines.map((l, i) => (
          <text key={i} x="50" y={lines.length === 1 ? 54 : 47 + i * 13} textAnchor="middle"
            fontSize={Math.min(12, 78 / Math.max(6, l.length) * 1.1)}>{l}</text>
        ))}
      </g>
      {waves && [26, 38, 50, 62, 74].map(y => (
        <path key={y} d={`M${y === 50 ? 98 : 94} ${y}q11 -8 22 0t22 0t22 0t22 0`} strokeWidth="2.2" />
      ))}
    </svg>
  );
}

const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A figure that runs up to its value when first shown, and from the old one to the new when it changes. */
export function Count({ value }: { value: number }) {
  const [shown, setShown] = useState(() => (still() ? value : 0));
  const from = useRef(shown);
  useEffect(() => {
    const start = from.current;
    const settle = () => { from.current = value; setShown(value); };
    if (start === value || still()) return settle();
    let frame = 0, began = 0;
    const step = (now: number) => {
      began ||= now;
      const t = Math.min(1, (now - began) / 800);
      from.current = Math.round(start + (value - start) * (1 - (1 - t) ** 4));
      setShown(from.current);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    const late = setTimeout(settle, 1100); // a hidden tab draws no frames; the figure must be right all the same
    addEventListener("beforeprint", settle);
    return () => { cancelAnimationFrame(frame); clearTimeout(late); removeEventListener("beforeprint", settle); };
  }, [value]);
  return <><span aria-hidden="true">{shown}</span><span className="sr-only">{value}</span></>;
}

/** Grey shapes where the page is about to be. */
export function Waiting({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3" role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton h-16 rounded-2xl" style={{ opacity: 1 - i * 0.16 }} />)}
    </div>
  );
}
