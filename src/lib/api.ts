// Typed wrappers around the Rust commands in src-tauri/src/lib.rs.
import { convertFileSrc, invoke } from "@tauri-apps/api/core";

export interface NexusUser {
  name: string;
  isPremium: boolean;
  profileUrl?: string;
}

export interface Settings {
  gamePath?: string | null;
  nexusApiKey: string;
  nexusUser?: NexusUser | null;
  showAdult: boolean;
  blurAdult: boolean;
  autoEnable: boolean;
  /** Apply every change to the game folder right away. */
  autoApply: boolean;
  /** Move an archive to the Recycle Bin once its mod is in the library. */
  recycleArchives: boolean;
  refChannel: "nightly" | "stable";
  /** The user's own copy of Mangie's Armor Replacement Editor. */
  armorToolPath?: string | null;
}

export interface RefStatus {
  installed: boolean;
  dllDate?: number | null;
  configFound: boolean;
  looseFiles: boolean;
  pakFolder: boolean;
  scripts: number;
  plugins: number;
  faultyFiles: string[];
  faultyAt?: number | null;
  /** The list is from before the current REFramework was installed. */
  faultyStale: boolean;
}

export interface GameStatus {
  gamePath?: string | null;
  valid: boolean;
  buildId?: string | null;
  reframework: RefStatus;
  reshade: boolean;
  fluffyDetected: boolean;
  running: boolean;
}

export type ProviderId = "nexus";

export interface ModSource {
  provider: ProviderId | "github";
  modId: number;
  fileId: number;
  fileName: string;
  fileVersion: string;
}

export interface ModFile {
  path: string;
  pak: boolean;
}

export interface InstalledMod {
  id: string;
  name: string;
  author: string;
  version: string;
  summary: string;
  thumbnailUrl?: string | null;
  preview?: string | null;
  category: string;
  bundle: string;
  source?: ModSource | null;
  files: ModFile[];
  enabled: boolean;
  size: number;
  installedAt: string;
  reframework: boolean;
}

export interface Profile {
  id: string;
  name: string;
  enabled: string[];
}

export interface Library {
  /** In load order: later mods win. */
  mods: InstalledMod[];
  profiles: Profile[];
  activeProfile: string;
  /** What the last "Disable all" switched off, until it's undone. */
  disabledAll?: { profile: string; ids: string[] } | null;
  vanillaMode: boolean;
  lastBuildId?: string | null;
  lastApplied?: string | null;
}

export interface Pending {
  add: number;
  remove: number;
}

export interface Conflict {
  file: string;
  /** Mod ids in load order; the last one wins. */
  mods: string[];
}

export interface LibraryView {
  library: Library;
  libraryDir?: string | null;
  pending: Pending;
  conflicts: Conflict[];
  unmanaged: string[];
  /** Mods Mangie's armor tool can change: id -> armor it replaces now. */
  armor: Record<string, string>;
  gameUpdated: boolean;
}

export interface ApplyReport {
  added: number;
  removed: number;
  backedUp: number;
  refSettings: string[];
}

export interface ModInfo {
  name: string;
  author: string;
  version: string;
  description: string;
  category: string;
  screenshot: string;
  homepage: string;
  bundle: string;
  addonFor: string;
}

export interface ModOption {
  label: string;
  info?: ModInfo | null;
  preview?: string | null;
  files: { src: string; dest: string; pak: boolean }[];
  size: number;
}

export interface Staged {
  stagingId: string;
  /** Folder the archive was unpacked to. */
  dir: string;
  scan: { options: ModOption[]; ignored: string[] };
}

export interface InstallMeta {
  name: string;
  author: string;
  version: string;
  summary: string;
  thumbnailUrl?: string | null;
  category: string;
  source?: ModSource | null;
}

export interface NxmLink {
  game: string;
  modId: number;
  fileId: number;
  key?: string | null;
  expires?: number | null;
}

export interface DownloadEvent {
  id: string;
  provider: ProviderId;
  modId: number;
  fileId: number;
  name: string;
  /** The file (component or variant) being downloaded; empty for local installs. */
  fileName?: string;
  thumbnailUrl?: string | null;
  /** "browser" is client-only: a free Nexus download waiting for the user's click on the site. */
  status: "browser" | "queued" | "downloading" | "extracting" | "choose" | "installed" | "error";
  received: number;
  total: number;
  error?: string | null;
  staged?: Staged | null;
  meta?: InstallMeta | null;
  /** One of several files of a mod: it waits at "choose" until all of them are in. */
  hold?: boolean;
  /** Client-only: a free Nexus file whose page opens after the ones before it. */
  later?: boolean;
}

export interface BatchItem {
  stagingId: string;
  choices: number[];
  meta: InstallMeta;
}

export interface BatchReport {
  results: { stagingId: string; installed: InstalledMod[]; error?: string | null }[];
  /** The mods are installed, but couldn't be put into the game folder. */
  applyError?: string | null;
}

export interface FluffyPreview {
  modsDir: string;
  entries: number;
  archives: number;
  installedSections: number;
  gamePath?: string | null;
}

export interface FluffyReport {
  imported: number;
  enabled: number;
  unmatched: string[];
  failed: string[];
  removedFiles: number;
  /** Already in the library, or in Fluffy's folder twice. */
  skipped: number;
  /** Fluffy was set up for another copy of the game; its files there were left alone. */
  otherGamePath?: string | null;
}

export interface ArmorPrepared {
  /** Folder to pick in Mangie's tool. */
  folder: string;
  armor: string;
  parts: string[];
}

export interface ArmorReport {
  changed: { from: string; to: string; installed: InstalledMod[]; leftBehind: string[] };
  applyError?: string | null;
}

export interface RefRelease {
  channel: string;
  tag: string;
  publishedAt: string;
  url: string;
}

export type Folder = "game" | "natives" | "pak_mods" | "reframework" | "library";

export const api = {
  getSettings: () => invoke<Settings>("get_settings"),
  updateSettings: (settings: Settings) => invoke<Settings>("update_settings", { settings }),
  detectGame: () => invoke<string | null>("detect_game"),
  gameStatus: () => invoke<GameStatus>("game_status"),
  openPath: (which: Folder) => invoke<void>("open_path", { which }),
  launchGame: (vanilla: boolean) => invoke<ApplyReport>("launch_game", { vanilla }),
  verifyGame: () => invoke<ApplyReport>("verify_game"),
  acknowledgeUpdate: () => invoke<void>("acknowledge_update"),

  getLibrary: () => invoke<LibraryView>("get_library"),
  disableAll: () => invoke<ApplyReport | null>("disable_all"),
  undoDisableAll: () => invoke<ApplyReport | null>("undo_disable_all"),
  setModsEnabled: (ids: string[], enabled: boolean) => invoke<ApplyReport | null>("set_mods_enabled", { ids, enabled }),
  reorderMods: (ids: string[]) => invoke<ApplyReport | null>("reorder_mods", { ids }),
  renameMod: (id: string, name: string, bundle?: string) => invoke<void>("rename_mod", { id, name, bundle }),
  uninstallMods: (ids: string[]) => invoke<ApplyReport | null>("uninstall_mods", { ids }),
  applyChanges: () => invoke<ApplyReport>("apply_changes"),
  openModFolder: (id: string) => invoke<void>("open_mod_folder", { id }),
  clearDownloadCache: () => invoke<number>("clear_download_cache"),
  applyProfile: (id: string) => invoke<ApplyReport | null>("apply_profile", { id }),
  createProfile: (name: string, copyCurrent: boolean) => invoke<Profile>("create_profile", { name, copyCurrent }),
  renameProfile: (id: string, name: string) => invoke<void>("rename_profile", { id, name }),
  deleteProfile: (id: string) => invoke<void>("delete_profile", { id }),

  fluffyPreview: (path: string) => invoke<FluffyPreview>("fluffy_preview", { path }),
  fluffyImport: (path: string) => invoke<FluffyReport>("fluffy_import", { path }),
  setArmorTool: (path: string | null) => invoke<void>("set_armor_tool", { path }),
  armorPrepare: (id: string) => invoke<ArmorPrepared>("armor_prepare", { id }),
  /** Opens the tool; resolves when the user closes it. */
  armorRun: () => invoke<void>("armor_run"),
  /** Null if the tool hasn't changed anything. */
  armorFinish: () => invoke<ArmorReport | null>("armor_finish"),
  armorCancel: () => invoke<void>("armor_cancel"),

  refLatest: (channel: string) => invoke<RefRelease>("ref_latest", { channel }),
  installReframework: (channel: string) => invoke<InstalledMod>("install_reframework", { channel }),
  fixRefSettings: () => invoke<boolean>("fix_ref_settings"),

  stageLocal: (path: string) => invoke<Staged>("stage_local", { path }),
  /** Call once the mod is installed. Resolves to the archive's name if it went to the Recycle Bin. */
  recycleArchive: (stagingId: string) => invoke<string | null>("recycle_archive", { stagingId }),
  finalizeInstall: (stagingId: string, choices: number[], meta: InstallMeta) =>
    invoke<InstalledMod[]>("finalize_install", { stagingId, choices, meta }),
  finalizeBatch: (items: BatchItem[]) => invoke<BatchReport>("finalize_batch", { items }),
  cancelInstall: (stagingId: string) => invoke<void>("cancel_install", { stagingId }),
  installFromNexus: (link: NxmLink, hold = false) => invoke<void>("install_from_nexus", { link, hold }),

  nexusGraphql: <T = unknown>(query: string, variables: Record<string, unknown>) =>
    invoke<T>("nexus_graphql", { query, variables }),
  validateApiKey: (key: string) => invoke<NexusUser>("validate_api_key", { key }),
  takePendingLinks: () => invoke<NxmLink[]>("take_pending_links"),
  registerNxmHandler: () => invoke<void>("register_nxm_handler"),
  isNxmHandler: () => invoke<boolean>("is_nxm_handler"),
};

/** Image shown for a mod: its own preview from the archive, else the Nexus thumbnail. */
export function modImage(m: InstalledMod, libraryDir?: string | null): string | undefined {
  if (m.preview && libraryDir) return convertFileSrc(`${libraryDir}\\${m.id}\\${m.preview}`);
  return m.thumbnailUrl ?? undefined;
}

/** An option's own preview image, while its archive is still unpacked for the picker. */
export function optionImage(s: Staged, o: ModOption): string | undefined {
  return o.preview ? convertFileSrc(`${s.dir}\\${o.preview.replace(/\//g, "\\")}`) : undefined;
}

/** What kind of files a mod installs, for badges. */
export function modKinds(m: InstalledMod): string[] {
  const k = new Set<string>();
  for (const f of m.files) {
    const p = f.path.toLowerCase();
    if (f.pak) k.add("Pak");
    else if (p.startsWith("natives/")) k.add("Loose files");
    else if ((!p.includes("/") && p.endsWith(".json")) || p.includes("/poses/")) k.add("Pose");
    else if (p.startsWith("reframework/autorun/")) k.add("Script");
    else if (p.startsWith("reframework/plugins/")) k.add("Plugin");
    else if (p.startsWith("reframework/")) k.add("REF data");
    else if (p === "dinput8.dll") k.add("REFramework");
    else k.add("Game folder");
  }
  return [...k];
}

/** One-line summary of what an apply did, for toasts. */
export function applySummary(r: ApplyReport | null | undefined) {
  if (!r) return "Saved";
  const parts = [r.added && `${r.added} file${r.added === 1 ? "" : "s"} deployed`, r.removed && `${r.removed} removed`, r.backedUp && `${r.backedUp} game files backed up`].filter(Boolean);
  if (r.refSettings.length) parts.push(`turned on ${r.refSettings.join(", ")} in REFramework`);
  return parts.length ? `Applied: ${parts.join(", ")}` : "Game folder already up to date";
}

/** Mods in the library that probably reference a file REFramework reported
 * missing: the ones that ship files in the same folder (loose files only;
 * paks are opaque). */
export function missingFileOwners(missing: string, mods: InstalledMod[]): InstalledMod[] {
  const segs = (p: string) => p.toLowerCase().replace(/\\/g, "/").split("/").filter(Boolean);
  const dir = segs(missing).slice(0, -1);
  if (!dir.length) return [];
  const need = Math.max(1, dir.length - 2);
  let best = 0;
  const hits: [number, InstalledMod][] = [];
  for (const m of mods) {
    let score = 0;
    for (const f of m.files) {
      const fs = segs(f.path);
      const rel = fs[0] === "natives" ? fs.slice(2) : fs;
      let n = 0;
      while (n < dir.length && n < rel.length - 1 && rel[n] === dir[n]) n++;
      score = Math.max(score, n);
    }
    if (score >= need) {
      hits.push([score, m]);
      best = Math.max(best, score);
    }
  }
  return hits.filter(([s]) => s === best).map(([, m]) => m);
}

export function formatBytes(n: number): string {
  if (!n) return "0 B";
  const u = ["B", "KB", "MB", "GB"];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`;
}

export function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export function timeAgo(ms: number): string {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.round(s / 86400)}d ago`;
  if (s < 86400 * 365) return `${Math.round(s / (86400 * 30))}mo ago`;
  return `${Math.round(s / (86400 * 365))}y ago`;
}
