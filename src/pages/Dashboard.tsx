import clsx from "clsx";
import { AlertTriangle, CheckCircle2, CircleDashed, Download, FolderOpen, Library, XCircle } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { ModDetails } from "../components/ModDetails";
import { ModRow } from "../components/ModRow";
import { QuickInstall } from "../components/QuickInstall";
import { Button, PageHeader } from "../components/ui";
import type { Folder, GameStatus, LibraryView, Settings } from "../lib/api";
import { api, formatBytes } from "../lib/api";
import type { ModSummary } from "../lib/sources";
import { DEFAULT_FILTERS, providers } from "../lib/sources";
import { errText, useUi } from "../lib/store";
import { useInstalled } from "../lib/useInstalled";

function Row({ ok, warn, title, children, action }: { ok: boolean; warn?: boolean; title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-start gap-3 border-b border-line px-4 py-3 last:border-0">
      <div className={clsx("mt-0.5", ok ? "text-ok" : warn ? "text-accent" : "text-danger")}>
        {ok ? <CheckCircle2 size={18} /> : warn ? <CircleDashed size={18} /> : <XCircle size={18} />}
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium">{title}</div>
        <div className="mt-0.5 text-xs text-muted">{children}</div>
      </div>
      {action}
    </div>
  );
}

function Stat({ icon, label, value, onClick }: { icon: ReactNode; label: string; value: ReactNode; onClick?: () => void }) {
  return (
    <button onClick={onClick} className="flex items-center gap-3 rounded-lg border border-line bg-panel p-4 text-left hover:border-muted">
      <div className="rounded-md bg-panel-2 p-2 text-accent">{icon}</div>
      <div>
        <div className="text-xl font-semibold">{value}</div>
        <div className="text-xs text-muted">{label}</div>
      </div>
    </button>
  );
}

export function DashboardPage({ status, library, settings }: { status?: GameStatus; library?: LibraryView; settings?: Settings }) {
  const { setPage, toast, downloads, source } = useUi();
  const installed = useInstalled(library);
  const [detail, setDetail] = useState<ModSummary | null>(null);
  const [quick, setQuick] = useState<ModSummary | null>(null);
  const blurAdult = settings?.blurAdult !== false;
  const rowProps = {
    source,
    showAdult: !!settings?.showAdult,
    blurAdult,
    installed: installed.mods,
    onOpen: setDetail,
    onDownload: setQuick,
    onMore: () => setPage("store"),
  };
  const sorts = providers[source].sorts;
  const mods = library?.library.mods ?? [];
  const enabled = mods.filter((m) => m.enabled);
  const active = Object.values(downloads).filter((d) => ["queued", "downloading", "extracting"].includes(d.status)).length;
  const ref = status?.reframework;
  const open = (w: Folder) => api.openPath(w).catch((e) => toast(errText(e), "error"));

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Dashboard" subtitle={status?.gamePath ?? "Monster Hunter Wilds not found yet"} />
      <div className="flex-1 space-y-6 overflow-auto p-6">
        <div className="grid grid-cols-4 gap-4">
          <Stat icon={<Library size={18} />} label="Installed mods" value={mods.length} onClick={() => setPage("library")} />
          <Stat icon={<CheckCircle2 size={18} />} label="Enabled" value={enabled.length} onClick={() => setPage("library")} />
          <Stat icon={<Download size={18} />} label="Downloading" value={active} onClick={() => setPage("downloads")} />
          <Stat icon={<FolderOpen size={18} />} label="Enabled size" value={formatBytes(enabled.reduce((a, m) => a + m.size, 0))} />
        </div>

        <ModRow title="Trending this week" params={{ sort: sorts[0].id, filters: { ...DEFAULT_FILTERS, dateField: "updated", withinDays: 7 } }} {...rowProps} />
        <ModRow title="New" params={{ sort: sorts.find((x) => x.id === "createdAt" || x.id === "newest")!.id }} {...rowProps} />

        <section>
          <h2 className="mb-2 text-sm font-semibold text-muted">Game setup</h2>
          <div className="overflow-hidden rounded-lg border border-line bg-panel">
            <Row
              ok={!!status?.valid}
              title="Monster Hunter Wilds folder"
              action={
                status?.valid ? (
                  <Button variant="ghost" onClick={() => open("game")}>
                    <FolderOpen size={14} />
                  </Button>
                ) : (
                  <Button onClick={() => setPage("settings")}>Set folder</Button>
                )
              }
            >
              {status?.valid ? (
                <>
                  {status.gamePath}
                  {status.buildId ? ` · Steam build ${status.buildId}` : ""}
                </>
              ) : (
                "Not set or not a Monster Hunter Wilds install. Pick it in Settings."
              )}
            </Row>
            <Row
              ok={!!ref?.installed}
              title="REFramework (needed for loose files, pak folder mods and scripts)"
              action={<Button onClick={() => setPage("health")}>{ref?.installed ? "Manage" : "Install"}</Button>}
            >
              {ref?.installed
                ? `Installed${ref.dllDate ? `, dated ${new Date(ref.dllDate).toLocaleDateString()}` : ""}. ${ref.scripts} script${ref.scripts === 1 ? "" : "s"}, ${ref.plugins} plugin${ref.plugins === 1 ? "" : "s"}.`
                : "Not installed. The Health page can install it for you in one click."}
            </Row>
            <Row
              ok={!!ref?.looseFiles && !!ref?.pakFolder}
              warn={!ref?.installed}
              title="REFramework mod loading settings"
              action={
                ref?.installed && !(ref.looseFiles && ref.pakFolder) ? (
                  <Button onClick={() => api.fixRefSettings().then(() => toast("REFramework settings fixed", "ok")).catch((e) => toast(errText(e), "error"))}>Fix</Button>
                ) : undefined
              }
            >
              {ref?.looseFiles && ref.pakFolder
                ? "Loose file loader and pak_mods folder are both on."
                : "The app turns on the loose file loader and the pak_mods folder the next time it applies your mods."}
            </Row>
            {!!ref?.faultyFiles.length && !ref.faultyStale && (
              <Row ok={false} warn title="REFramework reported missing files" action={<Button onClick={() => setPage("health")}>Review</Button>}>
                Mods asked for {ref.faultyFiles.length} file{ref.faultyFiles.length === 1 ? "" : "s"} that aren't there. The Health page shows which mods.
              </Row>
            )}
            {status?.fluffyDetected && (
              <Row ok={false} warn title="Fluffy Mod Manager has files in this game folder" action={<Button onClick={() => setPage("settings")}>Import</Button>}>
                Import your Fluffy mods once in Settings and the app takes over from there. Don't manage the same game with both.
              </Row>
            )}
            {status?.reshade && (
              <Row ok warn={false} title="ReShade found">
                Left alone. The app never touches ReShade files.
              </Row>
            )}
          </div>
        </section>

        {library?.gameUpdated && (
          <section className="flex items-start gap-3 rounded-lg border border-accent/50 bg-panel p-4 text-sm">
            <AlertTriangle size={18} className="mt-0.5 shrink-0 text-accent" />
            <div className="flex-1">
              <div className="font-medium">The game updated since you last applied your mods</div>
              <div className="mt-1 text-muted">Update REFramework first, then check the Health page for mods that broke.</div>
            </div>
            <Button onClick={() => setPage("health")}>Open Health</Button>
          </section>
        )}

        <section className="flex items-start gap-3 rounded-lg border border-line bg-panel p-4 text-sm text-muted">
          <AlertTriangle size={18} className="mt-0.5 shrink-0 text-accent" />
          <div>
            Mods are for single player and cosmetics. Capcom doesn't support them, and title updates often break REFramework and pak mods until they're updated.
            Use <span className="text-fg">Launch Vanilla</span> to start the game with every mod removed.
          </div>
        </section>

        {!settings?.nexusApiKey && (
          <section className="rounded-lg border border-line bg-panel p-4 text-sm">
            <div className="font-medium">Using Nexus Mods?</div>
            <div className="mt-1 text-muted">Add your personal API key in Settings. Premium accounts get one-click installs; free accounts click “Slow download” on the site and the app does the rest.</div>
            <Button className="mt-3" onClick={() => setPage("settings")}>
              Open Settings
            </Button>
          </section>
        )}
      </div>
      <QuickInstall mod={quick} installed={installed.files} onClose={() => setQuick(null)} />
      <ModDetails mod={detail} onClose={() => setDetail(null)} installedFileIds={installed.files} blurAdult={blurAdult} />
    </div>
  );
}
