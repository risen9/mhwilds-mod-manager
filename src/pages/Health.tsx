import { useQuery, useQueryClient } from "@tanstack/react-query";
import { openUrl } from "@tauri-apps/plugin-opener";
import clsx from "clsx";
import { AlertTriangle, CheckCircle2, Download, FolderOpen, RefreshCw, ShieldCheck, Wrench, XCircle } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { Badge, Button, PageHeader } from "../components/ui";
import type { GameStatus, InstalledMod, LibraryView, Settings } from "../lib/api";
import { api, applySummary, missingFileOwners } from "../lib/api";
import { errText, useUi } from "../lib/store";

function Card({ title, icon, tone = "ok", children, actions }: { title: string; icon?: ReactNode; tone?: "ok" | "warn" | "bad"; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className={clsx("rounded-lg border bg-panel", tone === "bad" ? "border-danger/50" : tone === "warn" ? "border-accent/50" : "border-line")}>
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <span className={clsx(tone === "bad" ? "text-danger" : tone === "warn" ? "text-accent" : "text-ok")}>
          {icon ?? (tone === "ok" ? <CheckCircle2 size={17} /> : tone === "bad" ? <XCircle size={17} /> : <AlertTriangle size={17} />)}
        </span>
        <span className="flex-1 text-sm font-semibold">{title}</span>
        {actions}
      </div>
      <div className="space-y-2 p-4 text-sm text-muted">{children}</div>
    </section>
  );
}

const fmtDate = (s?: string | number | null) => (s ? new Date(s).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "unknown");

/** Everything that can stop mods from loading, in one place. */
export function HealthPage({ status, view, settings }: { status?: GameStatus; view?: LibraryView; settings?: Settings }) {
  const qc = useQueryClient();
  const { toast, setPage, ask } = useUi();
  const [busy, setBusy] = useState<string | null>(null);
  const channel = settings?.refChannel ?? "nightly";
  const latest = useQuery({ queryKey: ["ref-latest", channel], queryFn: () => api.refLatest(channel), staleTime: 10 * 60 * 1000, retry: false });
  const ref = status?.reframework;
  const lib = view?.library;
  const refMod = lib?.mods.find((m) => m.reframework);
  const byId = new Map((lib?.mods ?? []).map((m) => [m.id, m]));
  const missingGroups = (() => {
    const groups = new Map<string, { key: string; mods: InstalledMod[]; files: string[] }>();
    for (const line of ref?.faultyFiles ?? []) {
      const path = line.replace(/\s*\([^)]*\)\s*$/, "");
      const owners = missingFileOwners(path, lib?.mods ?? []);
      const key = owners.map((m) => m.id).join(",") || "none";
      const g = groups.get(key) ?? groups.set(key, { key, mods: owners, files: [] }).get(key)!;
      g.files.push(path);
    }
    return [...groups.values()].sort((a, b) => (a.key === "none" ? 1 : b.key === "none" ? -1 : b.files.length - a.files.length));
  })();
  const refOutdated = !!refMod && !!latest.data && refMod.source?.fileName !== latest.data.tag;

  const run = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try {
      const r = await fn();
      if (ok) toast(ok, "ok");
      else if (r && typeof r === "object" && "refSettings" in r) toast(applySummary(r as never), "ok");
    } catch (e) {
      toast(errText(e), "error");
    } finally {
      setBusy(null);
      qc.invalidateQueries({ queryKey: ["library"] });
      qc.invalidateQueries({ queryKey: ["status"] });
    }
  };

  const installRef = () =>
    run(
      "ref",
      async () => {
        await api.installReframework(channel);
        if (!settings?.autoApply) await api.applyChanges();
      },
      `REFramework (${channel}) installed`,
    );

  if (!status?.valid)
    return (
      <div className="flex h-full flex-col">
        <PageHeader title="Health" />
        <div className="p-6 text-sm text-muted">
          Set your Monster Hunter Wilds folder in{" "}
          <button className="text-accent underline" onClick={() => setPage("settings")}>
            Settings
          </button>{" "}
          first.
        </div>
      </div>
    );

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Health"
        subtitle={[status.buildId && `Steam build ${status.buildId}`, status.running && "Game is running"].filter(Boolean).join(" · ") || undefined}
        actions={
          <Button onClick={() => qc.invalidateQueries()}>
            <RefreshCw size={14} /> Recheck
          </Button>
        }
      />
      <div className="max-w-4xl flex-1 space-y-5 overflow-auto p-6">
        {status.running && (
          <Card title="Monster Hunter Wilds is running" tone="warn">
            Close the game before applying changes. Files the game has open can't be replaced.
          </Card>
        )}

        {view?.gameUpdated && (
          <Card
            title="The game updated since you last applied mods"
            tone="warn"
            actions={
              <Button variant="ghost" disabled={busy === "ack"} onClick={() => run("ack", api.acknowledgeUpdate, "Marked as checked")}>
                I've checked
              </Button>
            }
          >
            <p>Title updates usually break REFramework until praydog ships a new build, and can break pak mods and scripts that touch changed files.</p>
            <ol className="list-decimal space-y-1 pl-5">
              <li>Update REFramework below (nightly builds usually follow a patch within a day or two).</li>
              <li>Launch the game. REFramework lists anything that failed to load, and it shows up here.</li>
              <li>Check your mods' Nexus pages for updates (My Mods → Check for updates).</li>
              <li>If the game crashes on start, use Launch Vanilla to play while mods catch up.</li>
            </ol>
          </Card>
        )}

        <Card
          title="REFramework"
          tone={!ref?.installed ? "bad" : refOutdated ? "warn" : "ok"}
          actions={
            <Button variant={!ref?.installed || refOutdated ? "primary" : "secondary"} disabled={busy === "ref" || status.running} onClick={installRef}>
              <Download size={14} /> {busy === "ref" ? "Installing…" : !ref?.installed ? "Install" : refOutdated ? "Update" : "Reinstall"}
            </Button>
          }
        >
          <p>
            {ref?.installed ? (
              <>
                dinput8.dll is installed{ref.dllDate ? ` (file dated ${fmtDate(ref.dllDate)})` : ""}.{" "}
                {refMod ? (
                  <>
                    Managed by this app: <span className="text-fg">{refMod.version || refMod.source?.fileName}</span>.
                  </>
                ) : (
                  "It was installed by hand or by another manager, so the app can't tell which build it is. Reinstalling puts it under the app's control."
                )}
              </>
            ) : (
              "Not installed. Loose-file mods, pak_mods paks and Lua scripts all need it."
            )}
          </p>
          <p>
            Latest {channel} build:{" "}
            {latest.isLoading ? (
              "checking…"
            ) : latest.data ? (
              <>
                <a className="cursor-pointer text-accent underline" onClick={() => openUrl(latest.data.url)}>
                  {latest.data.tag}
                </a>{" "}
                from {fmtDate(latest.data.publishedAt)}
              </>
            ) : (
              `couldn't reach GitHub (${errText(latest.error)})`
            )}
            . Change the channel in Settings.
          </p>
          {ref?.installed && (
            <div className="flex flex-wrap gap-2 pt-1">
              <Badge tone={ref.configFound ? "ok" : "muted"}>{ref.configFound ? "Config found" : "No config yet (made on first launch)"}</Badge>
              <Badge tone={ref.looseFiles ? "ok" : "danger"}>Loose file loader {ref.looseFiles ? "on" : "off"}</Badge>
              <Badge tone={ref.pakFolder ? "ok" : "danger"}>pak_mods folder {ref.pakFolder ? "on" : "off"}</Badge>
              <Badge>{ref.scripts} scripts</Badge>
              <Badge>{ref.plugins} plugins</Badge>
            </div>
          )}
          {ref?.installed && !(ref.looseFiles && ref.pakFolder) && (
            <div className="flex items-center gap-3 pt-1">
              <span className="flex-1">Mods in natives or pak_mods won't load until these are on. The app also turns them on whenever it applies mods.</span>
              <Button disabled={busy === "fix"} onClick={() => run("fix", api.fixRefSettings, "REFramework settings fixed")}>
                <Wrench size={14} /> Fix now
              </Button>
            </div>
          )}
        </Card>

        {!!ref?.faultyFiles.length &&
          (ref.faultyStale ? (
            <Card title="REFramework's missing-file list is out of date" tone="ok">
              <p>
                It lists {ref.faultyFiles.length} file{ref.faultyFiles.length === 1 ? "" : "s"}, but it was written on {fmtDate(ref.faultyAt)}, before the REFramework you have now was
                installed, so it describes an older setup. Nothing to fix. REFramework writes a fresh list the next time you play.
              </p>
            </Card>
          ) : (
            <Card title={`Mods asked for ${ref.faultyFiles.length} file${ref.faultyFiles.length === 1 ? "" : "s"} that aren't there`} tone="warn">
              <p>
                From REFramework's run on {fmtDate(ref.faultyAt)}. A mod points at a file it didn't ship, usually because only some parts of an outfit are switched on, a base
                mod or addon is missing, or the mod is out of date after a game patch. The game skips the missing piece, so it's rarely a crash, but that part may look wrong.
              </p>
              <div className="space-y-2">
                {missingGroups.map((g) => (
                  <div key={g.key} className="rounded-md bg-panel-2 p-2">
                    <div className="flex items-center gap-2">
                      <div className="min-w-0 flex-1 text-sm text-fg">
                        {g.mods.length ? (
                          <>
                            Probably from <span className="font-medium">{g.mods.map((m) => m.name).join(", ")}</span>
                          </>
                        ) : (
                          <span className="text-muted">Not matched to a mod in your library (a pak mod, or one installed outside the app)</span>
                        )}
                      </div>
                      {g.mods.some((m) => m.enabled) && (
                        <Button
                          disabled={busy === g.key}
                          onClick={() =>
                            run(
                              g.key,
                              () =>
                                api.setModsEnabled(
                                  g.mods.filter((m) => m.enabled).map((m) => m.id),
                                  false,
                                ),
                              settings?.autoApply ? undefined : "Disabled. Press Apply in My Mods (or launch) to take it out of the game.",
                            )
                          }
                        >
                          Disable
                        </Button>
                      )}
                    </div>
                    <ul className="mt-1 max-h-32 overflow-auto font-mono text-xs">
                      {g.files.map((f) => (
                        <li key={f} className="truncate" title={f}>
                          {f}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </Card>
          ))}

        <Card
          title={view?.conflicts.length ? `${view.conflicts.length} file${view.conflicts.length === 1 ? "" : "s"} shipped by more than one enabled mod` : "No conflicts between enabled mods"}
          tone={view?.conflicts.length ? "warn" : "ok"}
          actions={
            view?.conflicts.length ? (
              <Button variant="ghost" onClick={() => setPage("library")}>
                Change load order
              </Button>
            ) : undefined
          }
        >
          {view?.conflicts.length ? (
            <>
              <p>The mod that loads last wins. That's often what you want (an outfit recolour over the base outfit), but check anything you didn't expect.</p>
              <ul className="max-h-64 space-y-1 overflow-auto text-xs">
                {view.conflicts.map((c) => (
                  <li key={c.file} className="rounded-md bg-panel-2 px-2 py-1.5">
                    <div className="truncate font-mono text-fg">{c.file}</div>
                    <div>
                      {c.mods.slice(0, -1).map((id) => byId.get(id)?.name ?? id).join(", ")} → <span className="text-fg">{byId.get(c.mods[c.mods.length - 1])?.name}</span> wins
                    </div>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p>Every file in the game folder comes from exactly one mod.</p>
          )}
        </Card>

        <Card
          title={view?.unmanaged.length ? `${view.unmanaged.length} file${view.unmanaged.length === 1 ? "" : "s"} in the game folder the app didn't put there` : "No stray mod files"}
          tone={view?.unmanaged.length ? "warn" : "ok"}
          actions={
            view?.unmanaged.length ? (
              <div className="flex gap-1">
                <Button variant="ghost" onClick={() => api.openPath("natives")}>
                  <FolderOpen size={14} /> natives
                </Button>
                <Button variant="ghost" onClick={() => api.openPath("pak_mods")}>
                  <FolderOpen size={14} /> pak_mods
                </Button>
              </div>
            ) : undefined
          }
        >
          {view?.unmanaged.length ? (
            <>
              <p>
                These sit in natives or pak_mods but aren't from any mod in your library, so they load even with every mod switched off. They're usually
                leftovers from Fluffy or a manual install. Import your Fluffy mods in Settings, or delete files you don't need.
              </p>
              <ul className="max-h-48 overflow-auto rounded-md bg-panel-2 p-2 font-mono text-xs">
                {view.unmanaged.slice(0, 300).map((f) => (
                  <li key={f}>{f}</li>
                ))}
                {view.unmanaged.length > 300 && <li>…and {view.unmanaged.length - 300} more</li>}
              </ul>
            </>
          ) : (
            <p>Everything in natives and pak_mods belongs to a mod in your library.</p>
          )}
        </Card>

        <Card title="Start clean" icon={<ShieldCheck size={17} />}>
          <p>
            Removes every mod file the app deployed, puts back any game files it replaced, then asks Steam to verify the game. Your library and profiles are
            kept, so Apply puts everything back afterwards. REFramework stays installed only if it isn't managed by this app.
          </p>
          <Button
            variant="danger"
            disabled={busy === "verify" || status.running}
            onClick={async () => {
              if (await ask("Remove all mods from the game folder and verify with Steam?", "Remove and verify")) run("verify", api.verifyGame);
            }}
          >
            <ShieldCheck size={14} /> Remove mods and verify game files
          </Button>
        </Card>
      </div>
    </div>
  );
}
