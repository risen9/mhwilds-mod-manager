import { useQuery } from "@tanstack/react-query";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Download, ExternalLink, Heart, Star } from "lucide-react";
import type { MouseEvent } from "react";
import { useState } from "react";
import { formatCount, timeAgo } from "../lib/api";
import { downloadMod, installFiles } from "../lib/install";
import { favKey, usePrefs } from "../lib/prefs";
import { providers } from "../lib/sources";
import type { ModFile, ModSummary } from "../lib/sources";
import { errText, useUi } from "../lib/store";
import { FileList } from "./FileList";
import { Badge, Button, Modal, Spinner } from "./ui";

export function ModDetails({
  mod,
  onClose,
  installedFileIds,
  blurAdult,
}: {
  mod: ModSummary | null;
  onClose: () => void;
  installedFileIds: Set<string>;
  blurAdult: boolean;
}) {
  const provider = mod ? providers[mod.source] : null;
  const q = useQuery({
    queryKey: ["details", mod?.source, mod?.id],
    queryFn: () => provider!.details(mod!.id),
    enabled: !!mod,
  });
  const [imgIdx, setImgIdx] = useState(0);
  const setPage = useUi((s) => s.setPage);
  const fav = usePrefs((s) => (mod ? !!s.favorites[favKey(mod)] : false));
  const toggleFavorite = usePrefs((s) => s.toggleFavorite);
  if (!mod || !provider) return null;
  const d = q.data;

  /** Everything current, or one old version. */
  const install = async (old?: ModFile) => {
    const r = old ? await installFiles(d!, [old]) : await downloadMod(d!);
    if (r.queued && !r.browser) {
      setPage("downloads");
      onClose();
    }
  };

  // Links in descriptions open in the real browser, never inside the app.
  const onDescClick = (e: MouseEvent) => {
    const a = (e.target as HTMLElement).closest("a");
    if (a) {
      e.preventDefault();
      const href = a.getAttribute("href");
      if (href && /^https?:/.test(href)) openUrl(href);
    }
  };

  const images = d?.images.length ? d.images : mod.thumbnail ? [mod.thumbnail] : [];

  return (
    <Modal open onClose={onClose} wide>
      <div className="flex max-h-[85vh] flex-col">
        <div className="relative h-56 shrink-0 bg-panel-2">
          {images[imgIdx] && <img src={images[imgIdx]} className={`h-full w-full object-cover ${mod.adult && blurAdult ? "blur-xl" : ""}`} />}
          <div className="absolute inset-0 bg-gradient-to-t from-panel via-panel/40 to-transparent" />
          <div className="absolute right-5 bottom-3 left-5">
            <div className="flex items-center gap-2">
              <Badge>{provider.name}</Badge>
              {mod.category && <Badge>{mod.category}</Badge>}
              {mod.adult && <Badge tone="danger">18+</Badge>}
            </div>
            <h2 className="mt-1 text-2xl font-semibold">{mod.name}</h2>
            <div className="text-sm text-muted">
              by {mod.author} · updated {timeAgo(mod.updatedAt)} · <Heart size={12} className="inline" /> {formatCount(mod.likes)}
              {mod.downloads != null && <> · <Download size={12} className="inline" /> {formatCount(mod.downloads)}</>}
            </div>
          </div>
          {images.length > 1 && (
            <div className="absolute top-3 left-3 flex gap-1">
              {images.slice(0, 12).map((_, i) => (
                <button key={i} onClick={() => setImgIdx(i)} className={`h-1.5 w-5 rounded-full ${i === imgIdx ? "bg-accent" : "bg-white/40"}`} />
              ))}
            </div>
          )}
        </div>
        <div className="grid min-h-0 flex-1 grid-cols-[1fr_340px] gap-0">
          <div className="selectable mod-description overflow-auto p-5 text-sm" onClick={onDescClick}>
            {q.isLoading && <Spinner />}
            {q.error && <div className="text-danger">{errText(q.error)}</div>}
            {d && <div dangerouslySetInnerHTML={{ __html: d.descriptionHtml || "<p>No description.</p>" }} />}
          </div>
          <div className="flex min-h-0 flex-col border-l border-line">
            <div className="flex items-center justify-between px-4 pt-4 pb-2">
              <div className="text-sm font-semibold">Files</div>
              <div className="flex gap-1">
                <Button variant="ghost" className={`!px-2 !py-1 text-xs ${fav ? "!text-accent" : ""}`} onClick={() => toggleFavorite(mod)}>
                  <Star size={13} fill={fav ? "currentColor" : "none"} /> {fav ? "Favorited" : "Favorite"}
                </Button>
                <Button variant="ghost" className="!px-2 !py-1 text-xs" onClick={() => openUrl(mod.url)}>
                  <ExternalLink size={13} /> Open page
                </Button>
              </div>
            </div>
            <div className="flex min-h-0 flex-1 flex-col px-4 pb-4">
              {d && <FileList mod={d} installed={installedFileIds} onInstall={install} />}
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}
