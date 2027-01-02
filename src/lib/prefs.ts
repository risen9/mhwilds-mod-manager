// Per-device UI preferences kept in localStorage: favourites, accent colour,
// sidebar state. Storage can be unavailable, so every access is guarded.
import { create } from "zustand";
import type { ModSummary } from "./sources";

export const ACCENTS = [
  { id: "gold", name: "Gold", color: "#f5c518", fg: "#14120a" },
  { id: "red", name: "Red", color: "#e8414f", fg: "#ffffff" },
  { id: "orange", name: "Orange", color: "#ff8a3d", fg: "#1a0c02" },
  { id: "green", name: "Green", color: "#3ccf8e", fg: "#04170e" },
  { id: "blue", name: "Blue", color: "#4da3ff", fg: "#06121f" },
  { id: "purple", name: "Purple", color: "#a78bfa", fg: "#120b22" },
  { id: "pink", name: "Pink", color: "#f472b6", fg: "#1f0613" },
] as const;
export type AccentId = (typeof ACCENTS)[number]["id"];

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable */
  }
}

export const favKey = (m: { source: string; id: number }) => `${m.source}:${m.id}`;

/** How My Mods sorts its bundles. */
export type LibrarySort = "name" | "recent";

interface Prefs {
  favorites: Record<string, ModSummary>;
  toggleFavorite: (m: ModSummary) => void;
  accent: AccentId;
  setAccent: (a: AccentId) => void;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (v: boolean) => void;
  librarySort: LibrarySort;
  setLibrarySort: (s: LibrarySort) => void;
}

export const usePrefs = create<Prefs>((set, get) => ({
  favorites: load("favorites", {}),
  toggleFavorite: (m) => {
    const favorites = { ...get().favorites };
    const k = favKey(m);
    if (favorites[k]) delete favorites[k];
    else {
      // Keep only the card fields, never a full detail payload.
      const { source, id, name, author, summary, thumbnail, category, likes, downloads, views, updatedAt, createdAt, adult, url } = m;
      favorites[k] = { source, id, name, author, summary, thumbnail, category, likes, downloads, views, updatedAt, createdAt, adult, url };
    }
    save("favorites", favorites);
    set({ favorites });
  },
  accent: load("accent", "gold"),
  setAccent: (accent) => {
    save("accent", accent);
    applyAccent(accent);
    set({ accent });
  },
  sidebarCollapsed: load("sidebarCollapsed", false),
  setSidebarCollapsed: (sidebarCollapsed) => {
    save("sidebarCollapsed", sidebarCollapsed);
    set({ sidebarCollapsed });
  },
  librarySort: load("librarySort", "name"),
  setLibrarySort: (librarySort) => {
    save("librarySort", librarySort);
    set({ librarySort });
  },
}));

export function applyAccent(id: AccentId) {
  const a = ACCENTS.find((x) => x.id === id) ?? ACCENTS[0];
  document.documentElement.style.setProperty("--color-accent", a.color);
  document.documentElement.style.setProperty("--color-accent-fg", a.fg);
}
