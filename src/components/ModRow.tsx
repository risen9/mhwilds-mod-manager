import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import type { ModSummary, SearchParams } from "../lib/sources";
import { DEFAULT_FILTERS, providers } from "../lib/sources";
import type { ProviderId } from "../lib/api";
import { ModCard } from "./ModCard";
import { Spinner } from "./ui";

/** A horizontal strip of store cards for the Dashboard. */
export function ModRow({
  title,
  source,
  params,
  showAdult,
  blurAdult,
  installed,
  onOpen,
  onDownload,
  onMore,
}: {
  title: string;
  source: ProviderId;
  params: Partial<SearchParams>;
  showAdult: boolean;
  blurAdult: boolean;
  installed: Set<string>;
  onOpen: (m: ModSummary) => void;
  onDownload: (m: ModSummary) => void;
  onMore: () => void;
}) {
  const p = providers[source];
  const full: SearchParams = { query: "", category: "", sort: p.sorts[0].id, page: 1, showAdult, filters: DEFAULT_FILTERS, ...params };
  const q = useQuery({ queryKey: ["row", source, full], queryFn: () => p.search(full), staleTime: 15 * 60_000 });
  const items = q.data?.items.slice(0, 10) ?? [];
  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-muted">
          {title} <span className="font-normal">on {p.name}</span>
        </h2>
        <button onClick={onMore} className="flex items-center text-xs text-muted hover:text-fg">
          More in the store <ChevronRight size={14} />
        </button>
      </div>
      {q.isLoading && <Spinner />}
      {q.error && <div className="text-xs text-muted">Couldn't load this list right now.</div>}
      <div className="flex gap-3 overflow-x-auto pb-2">
        {items.map((m) => (
          <ModCard
            key={`${m.source}-${m.id}`}
            className="w-56 shrink-0"
            mod={m}
            installed={installed.has(`${m.source}:${m.id}`)}
            blurAdult={blurAdult}
            onOpen={() => onOpen(m)}
            onDownload={() => onDownload(m)}
          />
        ))}
      </div>
    </section>
  );
}
