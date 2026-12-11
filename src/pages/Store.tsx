import { keepPreviousData, useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { ChevronLeft, ChevronRight, Search, SlidersHorizontal, Star, Store as StoreIcon, X } from "lucide-react";
import type React from "react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ModCard } from "../components/ModCard";
import { QuickInstall } from "../components/QuickInstall";
import { ModDetails } from "../components/ModDetails";
import { Empty, PageHeader, Spinner } from "../components/ui";
import type { LibraryView, Settings } from "../lib/api";
import { formatCount } from "../lib/api";
import { usePrefs } from "../lib/prefs";
import { useSearchField, useStoreSearch } from "../lib/storeSearch";
import { useInstalled } from "../lib/useInstalled";
import type { Filters, ModSummary } from "../lib/sources";
import { DEFAULT_FILTERS } from "../lib/sources";
import { providers } from "../lib/sources";
import { errText, useUi } from "../lib/store";

function useDebounced<T>(v: T, ms = 350) {
  const [d, setD] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setD(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return d;
}

export function StorePage({ settings, library }: { settings?: Settings; library?: LibraryView }) {
  const { source } = useUi();
  const provider = providers[source];
  const [query, setQuery] = useSearchField("query");
  const [category, setCategory] = useSearchField("category");
  const [filters, setFilters] = useSearchField("filters");
  const [showFilters, setShowFilters] = useSearchField("showFilters");
  const [hideInstalled, setHideInstalled] = useSearchField("hideInstalled");
  const debFilters = useDebounced(filters);
  const setF = (patch: Partial<Filters>) => setFilters((f) => ({ ...f, ...patch }));
  const activeFilters =
    (filters.withinDays ? 1 : 0) + (filters.minLikes ? 1 : 0) + (filters.minDownloads ? 1 : 0) + (filters.maxSizeMb ? 1 : 0) +
    (filters.author.trim() ? 1 : 0) + (filters.tag ? 1 : 0) + (hideInstalled ? 1 : 0);
  const [storedSort, setSort] = useSearchField("sort");
  const sort = provider.sorts.some((x) => x.id === storedSort) ? storedSort : provider.sorts[0].id;
  const [page, setPage] = useSearchField("page");
  const [open, setOpen] = useState<ModSummary | null>(null);
  const q = useDebounced(query);

  // Only a real change of source resets source-specific choices, not coming back to this page.
  useEffect(() => {
    const st = useStoreSearch.getState();
    if (st.source === source) return;
    if (st.source) {
      setCategory("");
      setFilters((f) => ({ ...f, tag: "", minDownloads: 0, maxSizeMb: 0 }));
      setSort(providers[source].sorts[0].id);
    }
    st.set("source", source);
  }, [source]); // eslint-disable-line react-hooks/exhaustive-deps
  const searchKey = JSON.stringify([source, q, category, sort, debFilters]);
  useEffect(() => {
    const st = useStoreSearch.getState();
    if (st.pageKey === searchKey) return;
    if (st.pageKey) {
      setPage(1);
      st.set("scrollTop", 0);
    }
    st.set("pageKey", searchKey);
  }, [searchKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const tags = useQuery({ queryKey: ["tags", source], queryFn: () => provider.tags?.() ?? Promise.resolve([]), enabled: provider.supports.tags, staleTime: 60 * 60_000 });

  const cats = useQuery({ queryKey: ["categories", source], queryFn: () => provider.categories(), staleTime: 60 * 60_000 });
  const res = useQuery({
    queryKey: ["search", source, q, category, sort, page, settings?.showAdult, debFilters],
    queryFn: () => provider.search({ query: q, category, sort, page, showAdult: !!settings?.showAdult, filters: debFilters }),
    placeholderData: keepPreviousData,
  });

  const installed = useInstalled(library);
  // Put the list back where it was when coming back to the store.
  const scroller = useRef<HTMLDivElement>(null);
  const restored = useRef(false);
  useLayoutEffect(() => {
    if (restored.current || !scroller.current || !(favOnly || res.data)) return;
    restored.current = true;
    scroller.current.scrollTop = useStoreSearch.getState().scrollTop;
  });
  const [quick, setQuick] = useState<ModSummary | null>(null);
  const [favOnly, setFavOnly] = useSearchField("favOnly");
  const favorites = usePrefs((s) => s.favorites);
  const favList = useMemo(() => {
    const words = q.trim().toLowerCase();
    return Object.values(favorites)
      .filter((m) => m.source === source)
      .filter((m) => !words || m.name.toLowerCase().includes(words) || m.author.toLowerCase().includes(words))
      .filter((m) => settings?.showAdult || !m.adult)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [favorites, source, q, settings?.showAdult]);
  const items = (favOnly ? favList : (res.data?.items ?? [])).filter((m) => !hideInstalled || !installed.mods.has(`${m.source}:${m.id}`));

  const totalPages = !favOnly && res.data ? Math.max(1, Math.ceil(res.data.total / res.data.perPage)) : 1;

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Mods Store"
        subtitle={provider.blurb}
      />
      <div className="flex flex-wrap items-center gap-2 px-6 py-3">
        <div className="relative min-w-64 flex-1">
          <Search size={15} className="absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${provider.name}… (try a monster, armor or weapon)`}
            className="w-full rounded-md border border-line bg-panel py-2 pr-3 pl-9 text-sm outline-none focus:border-accent"
          />
        </div>
        <select value={category} onChange={(e) => setCategory(e.target.value)} className="rounded-md border border-line bg-panel px-3 py-2 text-sm outline-none">
          <option value="">All categories</option>
          {cats.data?.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {c.count != null ? ` (${c.count})` : ""}
            </option>
          ))}
        </select>
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          className="rounded-md border border-line bg-panel px-3 py-2 text-sm outline-none disabled:opacity-50"
        >
          {provider.sorts.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
        <button
          onClick={() => setFavOnly(!favOnly)}
          title="Show only your favorites"
          className={clsx(
            "flex items-center gap-2 rounded-md border px-3 py-2 text-sm",
            favOnly ? "border-accent text-fg" : "border-line bg-panel text-muted hover:text-fg",
          )}
        >
          <Star size={15} fill={favOnly ? "currentColor" : "none"} className={favOnly ? "text-accent" : ""} /> Favorites
          {Object.keys(favorites).length > 0 && <span className="text-xs text-muted">{favList.length}</span>}
        </button>
        <button
          onClick={() => setShowFilters(!showFilters)}
          className={clsx(
            "flex items-center gap-2 rounded-md border px-3 py-2 text-sm",
            showFilters || activeFilters ? "border-accent text-fg" : "border-line bg-panel text-muted hover:text-fg",
          )}
        >
          <SlidersHorizontal size={15} /> Filters
          {activeFilters > 0 && <span className="rounded-full bg-accent px-1.5 text-[11px] font-semibold text-accent-fg">{activeFilters}</span>}
        </button>
      </div>
      {showFilters && (
        <div className="mx-6 mb-3 grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-3 rounded-lg border border-line bg-panel p-3 text-sm">
          <FilterField label="Date" wide>
            <div className="flex gap-1">
              <select className={sel} value={filters.dateField} onChange={(e) => setF({ dateField: e.target.value as Filters["dateField"] })}>
                <option value="updated">Updated</option>
                <option value="created">Uploaded</option>
              </select>
              <select className={sel} value={filters.withinDays} onChange={(e) => setF({ withinDays: +e.target.value })}>
                <option value={0}>Any time</option>
                <option value={1}>Last 24 hours</option>
                <option value={7}>Last 7 days</option>
                <option value={30}>Last 30 days</option>
                <option value={90}>Last 3 months</option>
                <option value={180}>Last 6 months</option>
                <option value={365}>Last year</option>
              </select>
            </div>
          </FilterField>
          <FilterField label={source === "nexus" ? "Min. endorsements" : "Min. likes"}>
            <select className={sel} value={filters.minLikes} onChange={(e) => setF({ minLikes: +e.target.value })}>
              {[0, 5, 10, 25, 50, 100, 250, 500, 1000].map((n) => (
                <option key={n} value={n}>
                  {n ? `${n}+` : "Any"}
                </option>
              ))}
            </select>
          </FilterField>
          {provider.supports.downloads && (
            <FilterField label="Min. downloads">
              <select className={sel} value={filters.minDownloads} onChange={(e) => setF({ minDownloads: +e.target.value })}>
                {[0, 100, 500, 1000, 5000, 10000, 50000].map((n) => (
                  <option key={n} value={n}>
                    {n ? `${formatCount(n)}+` : "Any"}
                  </option>
                ))}
              </select>
            </FilterField>
          )}
          {provider.supports.size && (
            <FilterField label="Max. size">
              <select className={sel} value={filters.maxSizeMb} onChange={(e) => setF({ maxSizeMb: +e.target.value })}>
                {[0, 10, 50, 100, 250, 500, 1000].map((n) => (
                  <option key={n} value={n}>
                    {n ? (n >= 1000 ? "1 GB" : `${n} MB`) : "Any size"}
                  </option>
                ))}
              </select>
            </FilterField>
          )}
          {provider.supports.tags && (
            <FilterField label="Tag">
              <select className={sel} value={filters.tag} onChange={(e) => setF({ tag: e.target.value })}>
                <option value="">Any tag</option>
                {tags.data?.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </FilterField>
          )}
          <FilterField label="Author">
            <input className={sel} value={filters.author} onChange={(e) => setF({ author: e.target.value })} placeholder="Any author" />
          </FilterField>
          <FilterField label="Installed">
            <label className="flex h-[34px] items-center gap-2 text-muted">
              <input type="checkbox" checked={hideInstalled} onChange={(e) => setHideInstalled(e.target.checked)} /> Hide mods I have
            </label>
          </FilterField>
          <div className="flex items-end">
            <button
              disabled={!activeFilters}
              onClick={() => {
                setFilters(DEFAULT_FILTERS);
                setHideInstalled(false);
              }}
              className="flex h-[34px] items-center gap-1 rounded-md px-2 text-muted hover:text-fg disabled:opacity-40"
            >
              <X size={14} /> Reset filters
            </button>
          </div>
        </div>
      )}

      <div ref={scroller} onScroll={(e) => useStoreSearch.getState().set("scrollTop", e.currentTarget.scrollTop)} className="relative flex-1 overflow-auto px-6 pb-6">
        {!favOnly && res.isFetching && (
          <div className="absolute top-1 right-6">
            <Spinner />
          </div>
        )}
        {res.error && <div className="rounded-md border border-danger/40 bg-danger/10 p-3 text-sm text-danger">{errText(res.error)}</div>}
        {favOnly && !items.length && (
          <Empty icon={<Star size={40} />} title="No favorites here yet">
            Press the star on a mod to keep it here. Favorites only use the search box.
          </Empty>
        )}
        {!favOnly && res.data && items.length === 0 && (
          <Empty icon={<StoreIcon size={40} />} title="No mods found">
            Try another search or category.
          </Empty>
        )}
        <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-4">
          {items.map((m) => (
            <ModCard
              key={`${m.source}-${m.id}`}
              mod={m}
              installed={installed.mods.has(`${m.source}:${m.id}`)}
              blurAdult={settings?.blurAdult !== false}
              onOpen={() => setOpen(m)}
              onDownload={() => setQuick(m)}
            />
          ))}
        </div>
        {!favOnly && res.data && totalPages > 1 && (
          <div className="mt-6 flex items-center justify-center gap-3 text-sm">
            <button disabled={page <= 1} onClick={() => setPage(page - 1)} className="rounded-md border border-line p-1.5 disabled:opacity-40">
              <ChevronLeft size={16} />
            </button>
            <span className="text-muted">
              Page {page} of {totalPages} · {formatCount(res.data.total)} mods
            </span>
            <button disabled={page >= totalPages} onClick={() => setPage(page + 1)} className="rounded-md border border-line p-1.5 disabled:opacity-40">
              <ChevronRight size={16} />
            </button>
          </div>
        )}
      </div>
      <QuickInstall mod={quick} installed={installed.files} onClose={() => setQuick(null)} />
      <ModDetails mod={open} onClose={() => setOpen(null)} installedFileIds={installed.files} blurAdult={settings?.blurAdult !== false} />
    </div>
  );
}

const sel = "w-full rounded-md border border-line bg-panel-2 px-2 py-1.5 text-sm outline-none focus:border-accent";

function FilterField({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? "col-span-2" : undefined}>
      <div className="mb-1 text-xs text-muted">{label}</div>
      {children}
    </div>
  );
}
