import { Archive, Download } from "lucide-react";
import { useEffect, useState } from "react";
import { formatBytes, timeAgo } from "../lib/api";
import type { ModDetail, ModFile } from "../lib/sources";
import { Badge, Button } from "./ui";

/** Default pick: the main file, else the newest current file. */
function defaultPick(files: ModFile[]): number[] {
  const current = files.filter((f) => !f.archived);
  const main = current.filter((f) => f.primary);
  if (main.length) return main.map((f) => f.id);
  const newest = [...current].sort((a, b) => b.uploadedAt - a.uploadedAt)[0];
  return newest ? [newest.id] : [];
}

/** A mod's files with checkboxes, so several components or variants can be
 * installed at once. Used on store cards and in mod details. */
export function FileList({
  mod,
  installed,
  onInstall,
  busy,
}: {
  mod: ModDetail;
  /** "provider:modId:fileId" keys of installed files. */
  installed: Set<string>;
  onInstall: (files: ModFile[]) => void;
  busy?: boolean;
}) {
  const [showOld, setShowOld] = useState(false);
  const [picked, setPicked] = useState<number[]>(() => defaultPick(mod.files));
  useEffect(() => setPicked(defaultPick(mod.files)), [mod]);
  const files = mod.files.filter((f) => showOld || !f.archived || picked.includes(f.id));
  const old = mod.files.filter((f) => f.archived).length;
  const toggle = (id: number, on: boolean) => setPicked(on ? [...picked, id] : picked.filter((x) => x !== id));
  const chosen = mod.files.filter((f) => picked.includes(f.id));

  if (!mod.files.length) return <div className="text-sm text-muted">No downloadable files.</div>;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-2 overflow-auto">
        {files.map((f) => {
          const have = installed.has(`${mod.source}:${mod.id}:${f.id}`);
          return (
            <label key={f.id} className="flex cursor-pointer gap-3 rounded-md border border-line bg-panel-2 p-3 hover:border-muted">
              <input type="checkbox" className="mt-0.5 accent-[var(--color-accent)]" checked={picked.includes(f.id)} onChange={(e) => toggle(f.id, e.target.checked)} />
              <div className="min-w-0 flex-1">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1 text-sm leading-snug font-medium break-words">{f.name}</div>
                  {have && <Badge tone="ok">Installed</Badge>}
                  {f.primary && !f.archived && <Badge tone="warn">Main</Badge>}
                  {f.archived && (
                    <Badge>
                      <Archive size={10} /> Old
                    </Badge>
                  )}
                </div>
                <div className="mt-0.5 text-xs text-muted">
                  {f.version && <>v{f.version} · </>}
                  {formatBytes(f.size)} · {timeAgo(f.uploadedAt)}
                </div>
                {f.description && <div className="mt-1 line-clamp-3 text-xs text-muted">{f.description.replace(/<[^>]+>/g, " ")}</div>}
              </div>
            </label>
          );
        })}
        {old > 0 && (
          <button className="w-full text-center text-xs text-muted hover:text-fg" onClick={() => setShowOld(!showOld)}>
            {showOld ? "Hide old versions" : `Show ${old} old version${old > 1 ? "s" : ""}`}
          </button>
        )}
      </div>
      <Button variant="primary" className="mt-3 w-full" disabled={!chosen.length || busy} onClick={() => onInstall(chosen)}>
        <Download size={14} />
        {chosen.length > 1 ? `Install ${chosen.length} files` : chosen.length && installed.has(`${mod.source}:${mod.id}:${chosen[0].id}`) ? "Reinstall" : "Install"}
      </Button>
    </div>
  );
}
