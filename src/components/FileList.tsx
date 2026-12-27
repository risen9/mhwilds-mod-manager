import { Archive, Download } from "lucide-react";
import { useState } from "react";
import { formatBytes, timeAgo } from "../lib/api";
import type { ModDetail, ModFile } from "../lib/sources";
import { Badge, Button } from "./ui";

/** A mod's files, with one button that downloads all the current ones (the
 * components are picked at install). Old versions download one at a time. */
export function FileList({
  mod,
  installed,
  onInstall,
  busy,
}: {
  mod: ModDetail;
  /** "provider:modId:fileId" keys of installed files. */
  installed: Set<string>;
  /** Download everything current, or just the given old version. */
  onInstall: (old?: ModFile) => void;
  busy?: boolean;
}) {
  const [showOld, setShowOld] = useState(false);
  const current = mod.files.filter((f) => !f.archived);
  const files = showOld ? mod.files : current;
  const old = mod.files.length - current.length;
  const allInstalled = current.length > 0 && current.every((f) => installed.has(`${mod.source}:${mod.id}:${f.id}`));

  if (!mod.files.length) return <div className="text-sm text-muted">No downloadable files.</div>;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-2 overflow-auto">
        {files.map((f) => {
          const have = installed.has(`${mod.source}:${mod.id}:${f.id}`);
          return (
            <div key={f.id} className="flex gap-3 rounded-md border border-line bg-panel-2 p-3">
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
              {f.archived && (
                <Button variant="ghost" className="self-center !px-2" disabled={busy} title="Download this old version" aria-label={`Download ${f.name}`} onClick={() => onInstall(f)}>
                  <Download size={14} />
                </Button>
              )}
            </div>
          );
        })}
        {old > 0 && (
          <button className="w-full text-center text-xs text-muted hover:text-fg" onClick={() => setShowOld(!showOld)}>
            {showOld ? "Hide old versions" : `Show ${old} old version${old > 1 ? "s" : ""}`}
          </button>
        )}
      </div>
      {current.length > 1 && <div className="mt-3 text-xs text-muted">Downloads everything. You pick the components when it installs.</div>}
      <Button variant="primary" className="mt-2 w-full" disabled={!current.length || busy} onClick={() => onInstall()}>
        <Download size={14} />
        {current.length > 1 ? `Download all ${current.length} files (${formatBytes(current.reduce((n, f) => n + f.size, 0))})` : allInstalled ? "Reinstall" : "Install"}
      </Button>
    </div>
  );
}
