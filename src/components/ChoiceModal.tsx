import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { ImageOff } from "lucide-react";
import type { DownloadEvent, ModOption } from "../lib/api";
import { api, formatBytes, optionImage } from "../lib/api";
import { afterInstalled } from "../lib/install";
import { errText, useUi } from "../lib/store";
import { Button, Modal } from "./ui";

const optionName = (o: ModOption) => o.info?.name?.trim() || o.label.split("/").pop()!.replace(/\.(pak|json)$/i, "") || "Main files";

/** Shown when an archive holds several options (outfit pieces, colour
 * variants, addons): the user ticks which ones to install. Each ticked
 * option becomes its own mod, grouped under one bundle. The option last
 * pointed at or ticked is shown large next to the list. */
export function ChoiceModal({ download, onDone }: { download: DownloadEvent | null; onDone: () => void }) {
  const [picked, setPicked] = useState<number[]>([]);
  const [active, setActive] = useState<number | null>(null);
  /** Images that failed to load, by URL. */
  const [broken, setBroken] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const { toast, upsertDownload } = useUi();
  const qc = useQueryClient();
  useEffect(() => {
    setPicked([]);
    setActive(null);
    setBroken([]);
  }, [download?.id]);
  if (!download?.staged) return null;
  const staged = download.staged;
  const opts = staged.scan.options;
  const usable = (src?: string | null) => (src && !broken.includes(src) ? src : undefined);
  const markBroken = (src: string) => setBroken((b) => (b.includes(src) ? b : [...b, src]));
  const images = opts.map((o) => usable(optionImage(staged, o)));
  const modImg = usable(download.thumbnailUrl ?? download.meta?.thumbnailUrl);
  const hasImages = images.some(Boolean);
  // Until something is pointed at, show the first option that has an image.
  const shown = active ?? Math.max(0, images.findIndex(Boolean));
  const large = images[shown] ?? modImg;

  const install = async () => {
    setBusy(true);
    try {
      const added = await api.finalizeInstall(download.staged!.stagingId, [...picked].sort((a, b) => a - b), download.meta ?? { name: download.name, author: "", version: "", summary: "", category: "" });
      upsertDownload({ ...download, status: "installed", staged: null });
      afterInstalled(download);
      toast(added.length > 1 ? `Installed ${added.length} options of ${download.name}` : `Installed ${added[0]?.name ?? download.name}`, "ok");
      qc.invalidateQueries({ queryKey: ["library"] });
      onDone();
    } catch (e) {
      toast(errText(e), "error");
    } finally {
      setBusy(false);
    }
  };
  const cancel = async () => {
    await api.cancelInstall(download.staged!.stagingId).catch(() => {});
    upsertDownload({ ...download, status: "error", error: "Install cancelled", staged: null });
    onDone();
  };

  return (
    <Modal open onClose={cancel} wide={hasImages || !!modImg}>
      <div className="p-5">
        <h2 className="text-lg font-semibold">Choose what to install</h2>
        <p className="mt-1 text-sm text-muted">
          <span className="text-fg">{download.name}</span> comes with {opts.length} options. Tick the ones you want. Each one shows up as its own
          entry in your library, so you can switch parts on and off later.
        </p>
        <div className="mt-3 flex gap-3 text-xs">
          <button className="text-accent hover:underline" onClick={() => setPicked(opts.map((_, i) => i))}>
            Select all
          </button>
          <button className="text-muted hover:underline" onClick={() => setPicked([])}>
            Clear
          </button>
        </div>
        <div className="mt-2 flex gap-4">
          <div className="max-h-[55vh] min-w-0 flex-1 space-y-1.5 overflow-auto">
            {opts.map((o, i) => (
              <label
                key={i}
                onMouseEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                className={clsx(
                  "flex cursor-pointer items-center gap-3 rounded-md border bg-panel-2 px-3 py-2 hover:border-muted",
                  (hasImages || modImg) && shown === i ? "border-muted" : "border-line",
                )}
              >
                <input
                  type="checkbox"
                  className="accent-[var(--color-accent)]"
                  checked={picked.includes(i)}
                  onChange={(e) => {
                    setPicked(e.target.checked ? [...picked, i] : picked.filter((x) => x !== i));
                    setActive(i);
                  }}
                />
                {hasImages && (
                  <div className="flex h-12 w-18 shrink-0 items-center justify-center overflow-hidden rounded bg-panel text-line">
                    {images[i] ? (
                      <img src={images[i]} alt="" loading="lazy" className="h-full w-full object-cover" onError={() => markBroken(images[i]!)} />
                    ) : (
                      <ImageOff size={16} />
                    )}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm">{optionName(o)}</div>
                  {o.info?.description && <div className="truncate text-xs text-muted">{o.info.description}</div>}
                  <div className="truncate text-xs text-muted" title={o.files.map((f) => f.dest).join("\n")}>
                    {o.files.length} file{o.files.length === 1 ? "" : "s"}
                    {o.files.some((f) => f.pak) ? " · pak" : ""}
                    {o.files.some((f) => f.dest.toLowerCase().startsWith("natives/")) ? " · loose files" : ""}
                    {o.files.some((f) => f.dest.toLowerCase().startsWith("reframework/")) ? " · REFramework script" : ""}
                  </div>
                </div>
                <div className="text-xs text-muted">{formatBytes(o.size)}</div>
              </label>
            ))}
          </div>
          {(hasImages || modImg) && (
            <div className="flex w-[45%] shrink-0 flex-col">
              <div className="flex h-[50vh] items-center justify-center overflow-hidden rounded-md border border-line bg-panel-2 text-line">
                {large ? (
                  <img key={large} src={large} alt={`Preview of ${optionName(opts[shown])}`} className="h-full w-full object-contain" onError={() => markBroken(large)} />
                ) : (
                  <ImageOff size={32} />
                )}
              </div>
              <div className="mt-2 truncate text-sm">{optionName(opts[shown])}</div>
              {!images[shown] && (
                <div className="text-xs text-muted">{modImg ? "This option has no image of its own, so this is the mod's main picture." : "This option has no preview image."}</div>
              )}
            </div>
          )}
        </div>
        {download.staged.scan.ignored.length > 0 && (
          <p className="mt-3 text-xs text-muted">Not installed (readmes, images and other extras): {download.staged.scan.ignored.join(", ")}</p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={cancel}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!picked.length || busy} onClick={install}>
            Install {picked.length > 1 ? `${picked.length} options` : ""}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
