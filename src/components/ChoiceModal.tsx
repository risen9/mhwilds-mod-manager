import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { DownloadEvent, ModOption } from "../lib/api";
import { api, formatBytes } from "../lib/api";
import { afterInstalled } from "../lib/install";
import { errText, useUi } from "../lib/store";
import { Button, Modal } from "./ui";

const optionName = (o: ModOption) => o.info?.name?.trim() || o.label.split("/").pop()!.replace(/\.(pak|json)$/i, "") || "Main files";

/** Shown when an archive holds several options (outfit pieces, colour
 * variants, addons): the user ticks which ones to install. Each ticked
 * option becomes its own mod, grouped under one bundle. */
export function ChoiceModal({ download, onDone }: { download: DownloadEvent | null; onDone: () => void }) {
  const [picked, setPicked] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const { toast, upsertDownload } = useUi();
  const qc = useQueryClient();
  useEffect(() => setPicked([]), [download?.id]);
  if (!download?.staged) return null;
  const opts = download.staged.scan.options;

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
    <Modal open onClose={cancel}>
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
        <div className="mt-2 max-h-96 space-y-1.5 overflow-auto">
          {opts.map((o, i) => (
            <label key={i} className="flex cursor-pointer items-center gap-3 rounded-md border border-line bg-panel-2 px-3 py-2 hover:border-muted">
              <input
                type="checkbox"
                className="accent-[var(--color-accent)]"
                checked={picked.includes(i)}
                onChange={(e) => setPicked(e.target.checked ? [...picked, i] : picked.filter((x) => x !== i))}
              />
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
