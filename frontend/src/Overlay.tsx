import "@astryxdesign/core/astryx.css";
import "@astryxdesign/theme-neutral/theme.css";

import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { defineTheme, Theme } from "@astryxdesign/core/theme";
import { neutralTheme } from "@astryxdesign/theme-neutral";
import type { ReactNode } from "react";
import type { Question } from "./ask";
import { useDark } from "./theme";

// Everything that opens over a page. Built on Astryx, which holds the keyboard inside the window, closes it on
// Escape and gives focus back afterwards. Loaded only when first opened (ask.tsx), as its stylesheet is large.
const theme = defineTheme({
  name: "outreach",
  extends: neutralTheme,
  tokens: {
    "--color-accent": ["#642b8c", "#642b8c"],
    "--color-on-accent": ["#ffffff", "#ffffff"],
    "--color-background-surface": ["#ffffff", "#27232b"],
  },
});

export function Modal({ title, subtitle, onClose, children }: {
  title: string; subtitle?: string; onClose: () => void; children: ReactNode;
}) {
  const [dark] = useDark();
  return (
    <Theme theme={theme} mode={dark ? "dark" : "light"}>
      {/* "form": a click outside must not lose what's been typed. */}
      <Dialog isOpen onOpenChange={open => !open && onClose()} width={460} maxHeight="90dvh" purpose="form" padding={0}>
        <div className="max-h-[90dvh] overflow-y-auto p-5 font-sans text-sm text-slate-700">
          <DialogHeader title={title} subtitle={subtitle} onOpenChange={() => onClose()} />
          <div className="mt-4">{children}</div>
        </div>
      </Dialog>
    </Theme>
  );
}

export function QuestionBox({ question, answer }: { question: Question; answer: (yes: boolean) => void }) {
  const [dark] = useDark();
  return (
    <Theme theme={theme} mode={dark ? "dark" : "light"}>
      <AlertDialog isOpen onOpenChange={open => !open && answer(false)} title={question.title} description={question.text}
        actionLabel={question.yes} actionVariant="destructive" onAction={() => answer(true)} width={440} />
    </Theme>
  );
}
