import { useMemo } from "react";
import type { LibraryView } from "./api";

/** Lookup sets for "is this mod / file installed?" badges. */
export function useInstalled(library?: LibraryView) {
  return useMemo(() => {
    const mods = new Set<string>();
    const files = new Set<string>();
    for (const m of library?.library.mods ?? []) {
      if (!m.source) continue;
      mods.add(`${m.source.provider}:${m.source.modId}`);
      files.add(`${m.source.provider}:${m.source.modId}:${m.source.fileId}`);
    }
    return { mods, files };
  }, [library]);
}
