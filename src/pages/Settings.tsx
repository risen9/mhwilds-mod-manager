import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getVersion } from "@tauri-apps/api/app";
import { listen } from "@tauri-apps/api/event";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import clsx from "clsx";
import { Check, CheckCircle2, FolderInput, Link2, Search, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { Badge, Button, PageHeader, Toggle } from "../components/ui";
import type { FluffyPreview, FluffyReport, Settings } from "../lib/api";
import { api, formatBytes } from "../lib/api";
import { MANGIE_PATREON, pickArmorTool } from "../lib/armorTool";
import { ACCENTS, usePrefs } from "../lib/prefs";
import { errText, useUi } from "../lib/store";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-line bg-panel">
      <div className="border-b border-line px-4 py-3 text-sm font-semibold">{title}</div>
      <div className="space-y-4 p-4">{children}</div>
    </section>
  );
}

export function SettingsPage({ settings }: { settings?: Settings }) {
  const qc = useQueryClient();
  const { toast } = useUi();
  const [key, setKey] = useState("");
  const [checking, setChecking] = useState(false);
  useEffect(() => setKey(settings?.nexusApiKey ?? ""), [settings?.nexusApiKey]);
  const { accent, setAccent, sidebarCollapsed, setSidebarCollapsed } = usePrefs();
  const waiting = useUi((s) => Object.values(s.downloads).some((d) => ["queued", "downloading", "extracting", "choose"].includes(d.status)));
  const [storageBusy, setStorageBusy] = useState(false);
  const storage = async (fn: () => Promise<void>) => {
    setStorageBusy(true);
    try {
      await fn();
    } catch (e) {
      toast(errText(e), "error");
    } finally {
      setStorageBusy(false);
    }
  };
  const nxm = useQuery({ queryKey: ["nxm"], queryFn: api.isNxmHandler });
  const version = useQuery({ queryKey: ["version"], queryFn: getVersion });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["settings"] });
    qc.invalidateQueries({ queryKey: ["status"] });
    qc.invalidateQueries({ queryKey: ["library"] });
  };

  const save = async (patch: Partial<Settings>) => {
    if (!settings) return;
    try {
      await api.updateSettings({ ...settings, ...patch });
      refresh();
    } catch (e) {
      toast(errText(e), "error");
    }
  };

  const pickFolder = async () => {
    const dir = await openDialog({ directory: true, title: "Select your MonsterHunterWilds folder" });
    if (dir) save({ gamePath: dir as string });
  };

  const detect = async () => {
    const found = await api.detectGame();
    if (found) {
      await save({ gamePath: found });
      toast(`Found Monster Hunter Wilds at ${found}`, "ok");
    } else toast("Couldn't find Monster Hunter Wilds automatically. Pick the folder by hand.", "error");
  };

  const validate = async () => {
    setChecking(true);
    try {
      const u = await api.validateApiKey(key);
      toast(`Connected as ${u.name}${u.isPremium ? " (Premium)" : ""}`, "ok");
      refresh();
    } catch (e) {
      toast(errText(e), "error");
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Settings" />
      <div className="max-w-3xl flex-1 space-y-5 overflow-auto p-6">
        <Section title="Game">
          <div>
            <div className="mb-1 text-sm">Monster Hunter Wilds folder</div>
            <div className="flex gap-2">
              <input readOnly value={settings?.gamePath ?? ""} placeholder="Not set" className="flex-1 rounded-md border border-line bg-panel-2 px-3 py-2 text-sm" />
              <Button onClick={detect}>
                <Search size={14} /> Detect
              </Button>
              <Button onClick={pickFolder}>Browse…</Button>
            </div>
            <div className="mt-1 text-xs text-muted">The folder that contains MonsterHunterWilds.exe, e.g. E:\SteamLibrary\steamapps\common\MonsterHunterWilds</div>
          </div>
          <label className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm">Enable mods right after installing</div>
              <div className="text-xs text-muted">Turn off to review mods in My Mods before they go live.</div>
            </div>
            <Toggle checked={!!settings?.autoEnable} onChange={(v) => save({ autoEnable: v })} />
          </label>
          <label className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm">Apply changes right away</div>
              <div className="text-xs text-muted">
                Off: switching mods on and off is staged, and nothing in the game folder changes until you press Apply (or launch the game). On: every
                change is written to the game folder immediately.
              </div>
            </div>
            <Toggle checked={!!settings?.autoApply} onChange={(v) => save({ autoApply: v })} />
          </label>
          <label className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm">Move archives to the Recycle Bin after installing</div>
              <div className="text-xs text-muted">
                When you install a .zip, .7z or .rar from your PC, the archive goes to the Recycle Bin once the mod is in your library. It stays where it is if
                the install fails or you cancel.
              </div>
            </div>
            <Toggle checked={settings?.recycleArchives !== false} onChange={(v) => save({ recycleArchives: v })} />
          </label>
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm">REFramework channel</div>
              <div className="text-xs text-muted">Nightly gets fixes for new game patches first and is what most Wilds mods expect. Stable updates less often.</div>
            </div>
            <select
              value={settings?.refChannel ?? "nightly"}
              onChange={(e) => save({ refChannel: e.target.value as Settings["refChannel"] })}
              className="rounded-md border border-line bg-panel-2 px-2 py-1.5 text-sm"
            >
              <option value="nightly">Nightly</option>
              <option value="stable">Stable</option>
            </select>
          </div>
        </Section>

        <FluffySection onDone={refresh} settings={settings} />

        <Section title="Mangie's armor tool">
          <div>
            <div className="mb-1 text-sm">Armor Replacement Editor</div>
            <div className="flex gap-2">
              <input readOnly value={settings?.armorToolPath ?? ""} placeholder="Not set" className="flex-1 rounded-md border border-line bg-panel-2 px-3 py-2 text-sm" />
              {settings?.armorToolPath && (
                <Button variant="ghost" onClick={() => api.setArmorTool(null).then(refresh, (e) => toast(errText(e), "error"))}>
                  Clear
                </Button>
              )}
              <Button onClick={() => pickArmorTool().then((ok) => ok && refresh(), (e) => toast(errText(e), "error"))}>Browse…</Button>
            </div>
            <div className="mt-1 text-xs text-muted">
              Lets you change which armor Mangie's outfits replace, from an outfit's menu in My Mods. The tool is made by Mangie and isn't included here. It comes with the essential
              files on{" "}
              <a className="cursor-pointer text-accent underline" onClick={() => openUrl(MANGIE_PATREON)}>
                Mangie's Patreon
              </a>
              ; pick MMArmorReplacementEditor.exe from your own copy.
            </div>
          </div>
        </Section>

        <Section title="Nexus Mods">
          <div>
            <div className="mb-1 flex items-center gap-2 text-sm">
              Personal API key
              {settings?.nexusUser && (
                <Badge tone="ok">
                  <CheckCircle2 size={11} /> {settings.nexusUser.name}
                  {settings.nexusUser.isPremium ? " · Premium" : " · Free"}
                </Badge>
              )}
            </div>
            <div className="flex gap-2">
              <input
                type="password"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder="Paste your key"
                className="flex-1 rounded-md border border-line bg-panel-2 px-3 py-2 text-sm outline-none focus:border-accent"
              />
              <Button variant="primary" onClick={validate} disabled={!key.trim() || checking}>
                {checking ? "Checking…" : "Save & verify"}
              </Button>
            </div>
            <div className="mt-1 text-xs text-muted">
              Get it at the bottom of{" "}
              <a className="cursor-pointer text-accent underline" onClick={() => openUrl("https://www.nexusmods.com/settings/api-keys")}>
                nexusmods.com/settings/api-keys
              </a>
              . It's stored only on this PC.
            </div>
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm">Handle “Mod Manager Download” links</div>
              <div className="text-xs text-muted">
                Makes nxm:// links open in this app. Free Nexus accounts need this to install. This takes the links over from Vortex or Fluffy if they have them.
              </div>
            </div>
            {nxm.data ? (
              <Badge tone="ok">
                <CheckCircle2 size={11} /> Active
              </Badge>
            ) : (
              <Button
                onClick={() =>
                  api
                    .registerNxmHandler()
                    .then(() => {
                      toast("nxm:// links now open in Wilds Mod Manager", "ok");
                      nxm.refetch();
                    })
                    .catch((e) => toast(errText(e), "error"))
                }
              >
                <Link2 size={14} /> Use this app
              </Button>
            )}
          </div>
        </Section>

        <Section title="Store">
          <label className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm">Show adult content</div>
              <div className="text-xs text-muted">Off by default.</div>
            </div>
            <Toggle checked={!!settings?.showAdult} onChange={(v) => save({ showAdult: v })} />
          </label>
          <label className="flex items-center justify-between gap-4">
            <div>
              <div className={settings?.showAdult ? "text-sm" : "text-sm text-muted"}>Blur adult thumbnails</div>
              <div className="text-xs text-muted">Turn off to show adult mod images unblurred. Only applies when adult content is shown.</div>
            </div>
            <Toggle checked={settings?.blurAdult !== false} disabled={!settings?.showAdult} onChange={(v) => save({ blurAdult: v })} />
          </label>
        </Section>

        <Section title="Appearance">
          <div>
            <div className="mb-2 text-sm">Accent color</div>
            <div className="flex flex-wrap gap-2">
              {ACCENTS.map((a) => (
                <button
                  key={a.id}
                  title={a.name}
                  onClick={() => setAccent(a.id)}
                  className={clsx("flex h-8 w-8 items-center justify-center rounded-full border-2", accent === a.id ? "border-fg" : "border-transparent")}
                  style={{ background: a.color, color: a.fg }}
                >
                  {accent === a.id && <Check size={15} />}
                </button>
              ))}
            </div>
          </div>
          <label className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm">Compact sidebar</div>
              <div className="text-xs text-muted">Show icons only, for more room in the store.</div>
            </div>
            <Toggle checked={sidebarCollapsed} onChange={setSidebarCollapsed} />
          </label>
        </Section>

        <Section title="Storage">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm">Clear download cache</div>
              <div className="text-xs text-muted">Deletes leftover downloads and unpacked archives. Installed mods aren't touched.</div>
            </div>
            <Button
              disabled={storageBusy || waiting}
              title={waiting ? "Wait for downloads to finish first" : undefined}
              onClick={() =>
                storage(async () => {
                  const freed = await api.clearDownloadCache();
                  toast(freed ? `Freed ${formatBytes(freed)}` : "The cache was already empty", "ok");
                })
              }
            >
              <Trash2 size={14} /> Clear cache
            </Button>
          </div>
        </Section>

        <Section title="About">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm">Wilds Mod Manager {version.data && `v${version.data}`}</div>
              <div className="text-xs text-muted">The app checks for updates when it starts and shows a button in the sidebar when one is ready.</div>
            </div>
            <Button onClick={() => window.dispatchEvent(new Event("check-for-updates"))}>Check for updates</Button>
          </div>
        </Section>

        <div className="text-xs text-muted">Wilds Mod Manager is a fan-made tool, not affiliated with Capcom, Nexus Mods, praydog/REFramework or Fluffy Mod Manager.</div>
      </div>
    </div>
  );
}

function FluffySection({ onDone, settings }: { onDone: () => void; settings?: Settings }) {
  const { toast } = useUi();
  const [preview, setPreview] = useState<(FluffyPreview & { path: string }) | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number; current: string } | null>(null);
  const [report, setReport] = useState<FluffyReport | null>(null);

  const pick = async () => {
    const dir = await openDialog({ directory: true, title: "Select your Fluffy Mod Manager folder (the one with modmanager.exe)" });
    if (!dir) return;
    try {
      const p = await api.fluffyPreview(dir as string);
      setPreview({ ...p, path: dir as string });
      setReport(null);
    } catch (e) {
      toast(errText(e), "error");
    }
  };

  const run = async () => {
    if (!preview) return;
    const un = await listen<{ done: number; total: number; current: string }>("import-progress", (e) => setProgress(e.payload));
    try {
      const r = await api.fluffyImport(preview.path);
      setReport(r);
      setPreview(null);
      toast(`Imported ${r.imported} mods from Fluffy`, "ok");
      onDone();
    } catch (e) {
      toast(errText(e), "error");
    } finally {
      un();
      setProgress(null);
    }
  };

  return (
    <Section title="Move over from Fluffy Mod Manager">
      <div className="text-xs text-muted">
        Imports every Wilds mod in Fluffy's Mods folder into this app, keeps the ones you had enabled switched on in the same order, then removes
        Fluffy's copies from the game folder and redeploys them the clean way. Fluffy's own Mods folder is left untouched, so you can still go back.
      </div>
      {!preview && !progress && (
        <Button onClick={pick}>
          <FolderInput size={14} /> Pick Fluffy folder…
        </Button>
      )}
      {preview && !progress && (
        <div className="rounded-md border border-line bg-panel-2 p-3 text-sm">
          <div className="truncate text-xs text-muted">{preview.modsDir}</div>
          <div className="mt-1">
            {preview.entries} entries ({preview.archives} archives), {preview.installedSections} currently installed in Fluffy.
          </div>
          {preview.gamePath && <div className="mt-1 truncate text-xs text-muted">Fluffy's game folder: {preview.gamePath}</div>}
          {preview.gamePath && settings?.gamePath && preview.gamePath.replace(/[\\/]+$/, "").toLowerCase() !== settings.gamePath.replace(/[\\/]+$/, "").toLowerCase() && (
            <div className="mt-2 text-xs text-accent">
              That's not the game folder this app uses ({settings.gamePath}). Your mods still import and get deployed here; Fluffy's files in the old folder are left
              alone.
            </div>
          )}
          <div className="mt-3 flex gap-2">
            <Button variant="primary" onClick={run}>
              Import
            </Button>
            <Button variant="ghost" onClick={() => setPreview(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {progress && (
        <div className="text-sm">
          <div className="mb-1 truncate text-xs text-muted">
            {progress.done}/{progress.total} · {progress.current}
          </div>
          <div className="h-1.5 overflow-hidden rounded bg-panel-2">
            <div className="h-full bg-accent transition-all" style={{ width: `${progress.total ? (100 * progress.done) / progress.total : 0}%` }} />
          </div>
        </div>
      )}
      {report && (
        <div className="space-y-1 rounded-md border border-line bg-panel-2 p-3 text-xs text-muted">
          <div className="text-sm text-fg">
            Imported {report.imported} mods, {report.enabled} enabled. Removed {report.removedFiles} files Fluffy had put in the game folder.
            {report.skipped > 0 && ` Skipped ${report.skipped} that ${report.skipped > 1 ? "were" : "was"} already in your library.`}
          </div>
          {report.otherGamePath && <div>Fluffy's files in {report.otherGamePath} were left alone, since that's a different copy of the game.</div>}
          {report.unmatched.length > 0 && !report.otherGamePath && (
            <div>
              Fluffy had these installed but they weren't in its Mods folder, so their files were left in place: {report.unmatched.join(", ")}
            </div>
          )}
          {report.failed.length > 0 && <div className="text-danger">Couldn't read: {report.failed.join(", ")}</div>}
        </div>
      )}
    </Section>
  );
}
