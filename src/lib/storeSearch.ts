// The Mods Store's search, filters and page live here instead of in the page
// component, so they survive switching to Downloads or My Mods and back.
import { create } from "zustand";
import type { Filters } from "./sources";
import { DEFAULT_FILTERS } from "./sources";

export interface StoreSearch {
  query: string;
  category: string;
  filters: Filters;
  showFilters: boolean;
  hideInstalled: boolean;
  favOnly: boolean;
  sort: string;
  page: number;
  /** Source the fields above belong to; switching source resets source-specific ones. */
  source: string;
  /** Search the page number belongs to; a different search goes back to page 1. */
  pageKey: string;
  scrollTop: number;
}

type Value<K extends keyof StoreSearch> = StoreSearch[K] | ((prev: StoreSearch[K]) => StoreSearch[K]);

export const useStoreSearch = create<StoreSearch & { set: <K extends keyof StoreSearch>(k: K, v: Value<K>) => void }>((set) => ({
  query: "",
  category: "",
  filters: DEFAULT_FILTERS,
  showFilters: false,
  hideInstalled: false,
  favOnly: false,
  sort: "",
  page: 1,
  source: "",
  pageKey: "",
  scrollTop: 0,
  set: (k, v) => set((s) => ({ [k]: typeof v === "function" ? (v as (p: unknown) => unknown)(s[k]) : v }) as Partial<StoreSearch>),
}));

/** useState-style access to one field. */
export function useSearchField<K extends keyof StoreSearch>(k: K): [StoreSearch[K], (v: Value<K>) => void] {
  const value = useStoreSearch((s) => s[k]);
  const set = useStoreSearch((s) => s.set);
  return [value, (v) => set(k, v)];
}
