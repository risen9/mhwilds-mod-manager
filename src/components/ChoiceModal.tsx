import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { ImageOff } from "lucide-react";
import type { DownloadEvent, ModOption } from "../lib/api";
import { api, formatBytes, optionImage } from "../lib/api";
import { afterInstalled, infoFor, recycleArchive } from "../lib/install";
import { errText, useUi } from "../lib/store";
import { Button, Modal } from "./ui";

interface Choice {
  key: string;
  d: DownloadEvent;
  /** Position in the file's own list of options. */
  index: number;
  o: ModOption;
  name: string;
  description: string;
  image?: string;
}

const labelName = (o: ModOption) => o.label.split("/").pop()!.replace(/\.(pak|json)$/i, "");

/** Every option of every file, in the order the mod page lists the files. */
function choicesOf(downloads: DownloadEvent[]): Choice[] {
  return downloads.flatMap((d) => {
    const { options } = d.staged!.scan;
    // A file with one option goes by the file's name (as finalize_batch does).
    const fileName = downloads.length > 1 && options.length === 1 ? d.fileName : "";
    return options.map((o, index) => ({
      key: `${d.id}:${index}`,
      d,
      index,
      o,
      name: o.info?.name?.trim() || fileName || labelName(o) || d.fileName || "Main files",
      description: o.info?.description || (options.length === 1 && infoFor(d)?.description) || "",
      image: optionImage(d.staged!, o),
    }));
  });
}

/** Asks what to install from finished downloads, one mod at a time. */
export function ChoiceModal() {
  const downloads = useUi((s) => s.choices[0]);
  if (!downloads?.length) return null;
  const { modId, id } = downloads[0];
  return <Picker key={modId ? `mod:${modId}` : id} downloads={downloads} />;
}

/** Shown when a mod comes in several parts (outfit pieces, colour variants,
 * addons), in one archive or spread over several files: the user ticks which
 * ones to install. Each becomes its own mod, grouped under one bundle. The
 * one last pointed at or ticked is shown large next to the list. */
function Picker({ downloads }: { downloads: DownloadEvent[] }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  /** Images that failed to load, by URL. */
  const [broken, setBroken] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const { toast, upsertDownload, removeDownload, closeChoice, downloads: allDownloads } = useUi();
  const qc = useQueryClient();

  const first = downloads[0];
  const usable = (src?: string | null) => (src && !broken.includes(src) ? src : undefined);
  const markBroken = (src: string) => setBroken((b) => (b.includes(src) ? b : [...b, src]));
  const choices = choicesOf(downloads).map((c) => ({ ...c, image: usable(c.image) }));
  const chosen = choices.filter((c) => picked.includes(c.key));
  const modImg = usable(first.thumbnailUrl ?? first.meta?.thumbnailUrl);
  const hasImages = choices.some((c) => c.image);
  // Until something is pointed at, show the first option that has an image.
  const shown = choices.find((c) => c.key === activeKey) ?? choices.find((c) => c.image) ?? choices[0];
  const large = shown.image ?? modImg;
  const failed = first.hold ? Object.values(allDownloads).filter((d) => d.hold && d.modId === first.modId && d.status === "error") : [];
  const ignored = downloads.flatMap((d) => d.staged!.scan.ignored);
  /** Downloads from Nexus stay listed, so closing the window loses nothing. */
  const keepable = first.modId > 0;

  const install = async () => {
    setBusy(true);
    try {
      const report = await api.finalizeBatch(
        downloads.map((d) => ({
          stagingId: d.staged!.stagingId,
          choices: chosen.filter((c) => c.d === d).map((c) => c.index),
          meta: d.meta ?? { name: d.name, author: "", version: "", summary: "", category: "" },
        })),
      );
      for (const d of downloads) {
        const r = report.results.find((x) => x.stagingId === d.staged!.stagingId);
        if (!r) removeDownload(d.id); // nothing picked from this file
        else if (r.error) toast(`${d.fileName || d.name}: ${r.error}`, "error");
        else {
          if (keepable) upsertDownload({ ...d, status: "installed", staged: null });
          afterInstalled(d);
          if (!keepable) recycleArchive(d.staged!.stagingId);
        }
      }
      const added = report.results.flatMap((r) => r.installed);
      if (added.length) toast(added.length > 1 ? `Installed ${added.length} components of ${first.name}` : `Installed ${added[0].name}`, "ok");
      if (report.applyError) toast(`Installed, but not put into the game yet: ${report.applyError}`, "error");
      qc.invalidateQueries({ queryKey: ["library"] });
      closeChoice();
    } catch (e) {
      toast(errText(e), "error");
    } finally {
      setBusy(false);
    }
  };
  const discard = async () => {
    for (const d of downloads) {
      await api.cancelInstall(d.staged!.stagingId).catch(() => {});
      removeDownload(d.id);
    }
    closeChoice();
  };
  const close = () => {
    if (busy) return;
    if (!keepable) return void discard();
    toast(`${first.name} is waiting in Downloads. Pick its components there when you're ready.`, "info");
    closeChoice();
  };

  const kinds = (o: ModOption) =>
    [
      `${o.files.length} file${o.files.length === 1 ? "" : "s"}`,
      o.files.some((f) => f.pak) && "pak",
      o.files.some((f) => f.dest.toLowerCase().startsWith("natives/")) && "loose files",
      o.files.some((f) => f.dest.toLowerCase().startsWith("reframework/")) && "REFramework script",
    ]
      .filter(Boolean)
      .join(" · ");

  return (
    <Modal open onClose={close} wide={hasImages || !!modImg}>
      <div className="p-5">
        <h2 className="text-lg font-semibold">Choose what to install</h2>
        <p className="mt-1 pr-8 text-sm text-muted">
          <span className="text-fg">{first.name}</span> comes with {choices.length} component{choices.length === 1 ? "" : "s"}. Tick the ones you want. Each one shows up as
          its own entry in your library, so you can switch parts on and off later.
        </p>
        <div className="mt-3 flex gap-3 text-xs">
          <button className="text-accent hover:underline" onClick={() => setPicked(choices.map((c) => c.key))}>
            Select all
          </button>
          <button className="text-muted hover:underline" onClick={() => setPicked([])}>
            Clear
          </button>
        </div>
        <div className="mt-2 flex gap-4">
          <div className="max-h-[50vh] min-w-0 flex-1 space-y-1.5 overflow-auto">
            {choices.map((c) => (
              <label
                key={c.key}
                onMouseEnter={() => setActiveKey(c.key)}
                onFocus={() => setActiveKey(c.key)}
                className={clsx(
                  "flex cursor-pointer items-center gap-3 rounded-md border bg-panel-2 px-3 py-2 hover:border-muted",
                  (hasImages || modImg) && shown.key === c.key ? "border-muted" : "border-line",
                )}
              >
                <input
                  type="checkbox"
                  className="accent-[var(--color-accent)]"
                  checked={picked.includes(c.key)}
                  onChange={(e) => {
                    setPicked(e.target.checked ? [...picked, c.key] : picked.filter((x) => x !== c.key));
                    setActiveKey(c.key);
                  }}
                />
                {hasImages && (
                  <div className="flex h-12 w-18 shrink-0 items-center justify-center overflow-hidden rounded bg-panel text-line">
                    {c.image ? (
                      <img src={c.image} alt="" loading="lazy" className="h-full w-full object-cover" onError={() => markBroken(c.image!)} />
                    ) : (
                      <ImageOff size={16} />
                    )}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm" title={c.name}>
                    {c.name}
                  </div>
                  {c.description && (
                    <div className="truncate text-xs text-muted" title={c.description}>
                      {c.description}
                    </div>
                  )}
                  <div className="truncate text-xs text-muted" title={c.o.files.map((f) => f.dest).join("\n")}>
                    {kinds(c.o)}
                    {downloads.length > 1 && c.d.fileName && c.d.fileName !== c.name && ` · from ${c.d.fileName}`}
                  </div>
                </div>
                <div className="text-xs text-muted">{formatBytes(c.o.size)}</div>
              </label>
            ))}
          </div>
          {(hasImages || modImg) && (
            <div className="flex w-[45%] shrink-0 flex-col">
              <div className="flex h-[44vh] items-center justify-center overflow-hidden rounded-md border border-line bg-panel-2 text-line">
                {large ? (
                  <img key={large} src={large} alt={`Preview of ${shown.name}`} className="h-full w-full object-contain" onError={() => markBroken(large)} />
                ) : (
                  <ImageOff size={32} />
                )}
              </div>
              <div className="mt-2 truncate text-sm">{shown.name}</div>
              {!shown.image && (
                <div className="text-xs text-muted">{modImg ? "This one has no image of its own, so this is the mod's main picture." : "This one has no preview image."}</div>
              )}
            </div>
          )}
        </div>
        {failed.length > 0 && (
          <p className="mt-3 line-clamp-2 text-xs text-danger">
            Not in this list because they failed (retry them in Downloads): {failed.map((d) => d.fileName || d.name).join(", ")}
          </p>
        )}
        {ignored.length > 0 && (
          <p className="mt-3 line-clamp-2 text-xs text-muted" title={ignored.join("\n")}>
            Not installed (readmes, images and other extras): {ignored.join(", ")}
          </p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" disabled={busy} onClick={discard}>
            {keepable ? "Discard download" : "Cancel"}
          </Button>
          {keepable && (
            <Button variant="ghost" disabled={busy} onClick={close}>
              Later
            </Button>
          )}
          <Button variant="primary" disabled={!chosen.length || busy} onClick={install}>
            Install {chosen.length > 1 ? `${chosen.length} components` : ""}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
