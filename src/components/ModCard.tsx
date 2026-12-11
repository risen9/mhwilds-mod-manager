import clsx from "clsx";
import { Download, Eye, Heart, Star } from "lucide-react";
import { formatCount, timeAgo } from "../lib/api";
import { favKey, usePrefs } from "../lib/prefs";
import type { ModSummary } from "../lib/sources";
import { Badge } from "./ui";

export function ModCard({
  mod: m,
  installed,
  blurAdult,
  onOpen,
  onDownload,
  className,
}: {
  mod: ModSummary;
  installed: boolean;
  blurAdult: boolean;
  onOpen: () => void;
  onDownload: () => void;
  className?: string;
}) {
  const fav = usePrefs((s) => !!s.favorites[favKey(m)]);
  const toggleFavorite = usePrefs((s) => s.toggleFavorite);
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => e.key === "Enter" && onOpen()}
      className={clsx("group cursor-pointer overflow-hidden rounded-lg border border-line bg-panel text-left transition hover:-translate-y-0.5 hover:border-muted", className)}
    >
      <div className="relative aspect-video bg-panel-2">
        {m.thumbnail && <img src={m.thumbnail} loading="lazy" className={clsx("h-full w-full object-cover", m.adult && blurAdult && "blur-md")} />}
        <div className="absolute top-2 left-2 flex gap-1">
          {installed && <Badge tone="accent">Installed</Badge>}
          {m.adult && <Badge tone="danger">18+</Badge>}
        </div>
        <div className="absolute top-2 right-2 flex gap-1.5">
          <button
            title={fav ? "Remove from favorites" : "Add to favorites"}
            onClick={(e) => {
              e.stopPropagation();
              toggleFavorite(m);
            }}
            className={clsx(
              "rounded-full bg-black/60 p-1.5 backdrop-blur transition hover:bg-black/80",
              fav ? "text-accent" : "text-white opacity-0 group-hover:opacity-100 focus:opacity-100",
            )}
          >
            <Star size={14} fill={fav ? "currentColor" : "none"} />
          </button>
        </div>
        <button
          title="Download"
          onClick={(e) => {
            e.stopPropagation();
            onDownload();
          }}
          className="absolute right-2 bottom-2 rounded-full bg-accent p-2 text-accent-fg shadow-lg transition hover:scale-110 hover:brightness-110"
        >
          <Download size={15} />
        </button>
      </div>
      <div className="p-3">
        <div className="line-clamp-2 min-h-10 text-sm leading-5 font-medium">{m.name}</div>
        <div className="mt-1 truncate text-xs text-muted">
          {m.author}
          {m.category && <> · {m.category}</>}
        </div>
        <div className="mt-2 flex items-center gap-3 text-xs text-muted">
          <span className="flex items-center gap-1">
            <Heart size={12} /> {formatCount(m.likes)}
          </span>
          {m.downloads != null ? (
            <span className="flex items-center gap-1">
              <Download size={12} /> {formatCount(m.downloads)}
            </span>
          ) : m.views != null ? (
            <span className="flex items-center gap-1">
              <Eye size={12} /> {formatCount(m.views)}
            </span>
          ) : null}
          <span className="ml-auto">{timeAgo(m.updatedAt)}</span>
        </div>
      </div>
    </div>
  );
}
