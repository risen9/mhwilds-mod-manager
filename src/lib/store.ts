import { create } from "zustand";
import type { DownloadEvent, ProviderId } from "./api";

export type Page = "dashboard" | "store" | "library" | "health" | "downloads" | "settings";

export interface Toast {
  id: number;
  kind: "info" | "error" | "ok";
  text: string;
}

/** A yes/no question on screen. */
export interface Question {
  text: string;
  /** What the button that goes ahead says. */
  action: string;
  answer: (yes: boolean) => void;
}

interface UiState {
  page: Page;
  setPage: (p: Page) => void;
  source: ProviderId;
  setSource: (s: ProviderId) => void;
  downloads: Record<string, DownloadEvent>;
  upsertDownload: (d: DownloadEvent) => void;
  removeDownload: (id: string) => void;
  clearFinished: () => void;
  /** Downloads waiting for the user to pick what to install, one window each. */
  choices: DownloadEvent[][];
  askChoice: (ds: DownloadEvent[]) => void;
  closeChoice: () => void;
  question: Question | null;
  /** Ask before doing something. Resolves to true only if the user pressed the action button. */
  ask: (text: string, action: string) => Promise<boolean>;
  toasts: Toast[];
  toast: (text: string, kind?: Toast["kind"]) => void;
  dismissToast: (id: number) => void;
}

const savedSource: ProviderId = "nexus";

let toastId = 0;

export const useUi = create<UiState>((set) => ({
  page: "dashboard",
  setPage: (page) => set({ page }),
  source: savedSource,
  setSource: (source) => {
    try {
      localStorage.setItem("source", source);
    } catch {
      /* ignore */
    }
    set({ source });
  },
  downloads: {},
  upsertDownload: (d) => set((s) => ({ downloads: { ...s.downloads, [d.id]: d } })),
  removeDownload: (id) =>
    set((s) => {
      const next = { ...s.downloads };
      delete next[id];
      return { downloads: next };
    }),
  clearFinished: () =>
    set((s) => ({
      downloads: Object.fromEntries(Object.entries(s.downloads).filter(([, d]) => !["installed", "error", "browser"].includes(d.status))),
    })),
  choices: [],
  askChoice: (ds) =>
    set((s) => {
      // A newer question about the same files replaces the older one in place.
      const same = (c: DownloadEvent[]) => c.some((x) => ds.some((d) => d.id === x.id));
      const at = s.choices.findIndex(same);
      if (at < 0) return { choices: [...s.choices, ds] };
      return { choices: s.choices.flatMap((c, i) => (i === at ? [ds] : same(c) ? [] : [c])) };
    }),
  closeChoice: () => set((s) => ({ choices: s.choices.slice(1) })),
  question: null,
  ask: (text, action) =>
    new Promise((resolve) =>
      set((s) => {
        s.question?.answer(false);
        return {
          question: {
            text,
            action,
            answer: (yes) => {
              set({ question: null });
              resolve(yes);
            },
          },
        };
      }),
    ),
  toasts: [],
  toast: (text, kind = "info") => {
    const id = ++toastId;
    set((s) => ({ toasts: [...s.toasts, { id, kind, text }] }));
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), kind === "error" ? 8000 : 4500);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

export const errText = (e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : JSON.stringify(e));
