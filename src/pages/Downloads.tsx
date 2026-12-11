import { openUrl } from "@tauri-apps/plugin-opener";
import clsx from "clsx";
import { Download as DownloadIcon, ExternalLink, RotateCcw, Trash2 } from "lucide-react";
import { Badge, Button, Empty, PageHeader } from "../components/ui";
import type { DownloadEvent } from "../lib/api";
import { formatBytes } from "../lib/api";
import { retryDownload } from "../lib/install";
import { useUi } from "../lib/store";

const label: Record<DownloadEvent["status"], string> = {
  browser: "Waiting for your click on Nexus",
  queued: "Starting",
  downloading: "Downloading",
  extracting: "Extracting",
  choose: "Needs your choice",
  installed: "Installed",
  error: "Failed",
};
const tone = (s: DownloadEvent["status"]) => (s === "installed" ? "ok" : s === "error" ? "danger" : s === "choose" || s === "browser" ? "warn" : "muted");
const finished = (d: DownloadEvent) => ["installed", "error", "browser"].includes(d.status);

interface Group {
  key: string;
  name: string;
  provider: DownloadEvent["provider"];
  thumbnailUrl?: string | null;
  items: DownloadEvent[];
}

/** One group per mod, so a mod's components and variants sit under it. */
function groupDownloads(list: DownloadEvent[]): Group[] {
  const groups = new Map<string, Group>();
  for (const d of list) {
    const key = d.modId > 0 ? `${d.provider}:${d.modId}` : d.id;
    const g = groups.get(key);
    if (g) {
      g.items.push(d);
      // The backend learns the real name and picture a moment after starting.
      if (!g.thumbnailUrl && d.thumbnailUrl) g.thumbnailUrl = d.thumbnailUrl;
      if (/^Nexus mod \d+$/.test(g.name) && !/^Nexus mod \d+$/.test(d.name)) g.name = d.name;
    } else groups.set(key, { key, name: d.name, provider: d.provider, thumbnailUrl: d.thumbnailUrl, items: [d] });
  }
  return [...groups.values()];
}

export function DownloadsPage({ onChoose }: { onChoose: (d: DownloadEvent) => void }) {
  const { downloads, clearFinished, removeDownload } = useUi();
  const list = Object.values(downloads).reverse();
  const groups = groupDownloads(list);
  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Downloads"
        subtitle="Downloads from the Mods Store and from “Mod Manager Download” links on Nexus."
        actions={
          <Button onClick={clearFinished} disabled={!list.some(finished)}>
            Clear finished
          </Button>
        }
      />
      <div className="flex-1 space-y-3 overflow-auto p-6">
        {!list.length && (
          <Empty icon={<DownloadIcon size={40} />} title="Nothing downloading">
            Install something from the Mods Store and it shows up here.
          </Empty>
        )}
        {groups.map((g) => {
          const nested = g.items.length > 1;
          const done = g.items.filter((d) => d.status === "installed").length;
          return (
            <div key={g.key} className="overflow-hidden rounded-lg border border-line bg-panel">
              <div className="flex items-center gap-4 p-3">
                <div className="h-12 w-20 shrink-0 overflow-hidden rounded bg-panel-2">{g.thumbnailUrl && <img src={g.thumbnailUrl} className="h-full w-full object-cover" />}</div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium">{g.name}</span>
                    {!nested && <Badge tone={tone(g.items[0].status)}>{label[g.items[0].status]}</Badge>}
                    {nested && (
                      <Badge tone={done === g.items.length ? "ok" : "muted"}>
                        {done} of {g.items.length} files installed
                      </Badge>
                    )}
                    <Badge>Nexus</Badge>
                  </div>
                  {!nested && <Detail d={g.items[0]} showFile />}
                </div>
                {!nested && <Actions d={g.items[0]} onChoose={onChoose} remove={removeDownload} />}
                {nested && g.items.every(finished) && (
                  <Button variant="ghost" onClick={() => g.items.forEach((d) => removeDownload(d.id))} aria-label="Remove all">
                    <Trash2 size={15} />
                  </Button>
                )}
              </div>
              {nested && (
                <div className="border-t border-line bg-panel-2/40">
                  {g.items.map((d) => (
                    <div key={d.id} className="flex items-center gap-3 border-b border-line py-2 pr-3 pl-[7.5rem] last:border-0">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm">{d.fileName || d.name}</span>
                          <Badge tone={tone(d.status)}>{label[d.status]}</Badge>
                        </div>
                        <Detail d={d} />
                      </div>
                      <Actions d={d} onChoose={onChoose} remove={removeDownload} />
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Detail({ d, showFile }: { d: DownloadEvent; showFile?: boolean }) {
  const pct = d.total ? Math.round((d.received / d.total) * 100) : 0;
  return (
    <>
      {showFile && d.fileName && <div className="truncate text-xs text-muted">{d.fileName}</div>}
      {d.status === "downloading" && (
        <>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-panel-2">
            <div className={clsx("h-full bg-accent transition-all", !d.total && "animate-pulse")} style={{ width: `${d.total ? pct : 30}%` }} />
          </div>
          <div className="mt-1 text-xs text-muted">
            {formatBytes(d.received)}
            {d.total ? ` of ${formatBytes(d.total)} · ${pct}%` : ""}
          </div>
        </>
      )}
      {d.error && <div className="selectable mt-1 text-xs text-danger">{d.error}</div>}
      {d.status === "browser" && (
        <div className="mt-1 text-xs text-muted">Click “Slow download” on the Nexus page that opened. The download starts here on its own.</div>
      )}
    </>
  );
}

function Actions({ d, onChoose, remove }: { d: DownloadEvent; onChoose: (d: DownloadEvent) => void; remove: (id: string) => void }) {
  return (
    <>
      {d.status === "choose" && (
        <Button variant="primary" onClick={() => onChoose(d)}>
          Choose options
        </Button>
      )}
      {d.status === "browser" && (
        <Button
          variant="ghost"
          title="Open the Nexus page again"
          onClick={() => openUrl(`https://www.nexusmods.com/monsterhunterwilds/mods/${d.modId}?tab=files&file_id=${d.fileId}&nmm=1`)}
        >
          <ExternalLink size={15} /> Open page
        </Button>
      )}
      {d.status === "error" && d.modId > 0 && (
        <Button onClick={() => retryDownload(d)}>
          <RotateCcw size={14} /> Retry
        </Button>
      )}
      {finished(d) && (
        <Button variant="ghost" onClick={() => remove(d.id)} aria-label="Remove">
          <Trash2 size={15} />
        </Button>
      )}
    </>
  );
}
