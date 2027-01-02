// Shared install flows used by the store cards, mod details, My Mods,
// share codes and the Downloads page.
import { openUrl } from "@tauri-apps/plugin-opener";
import { api, formatBytes } from "./api";
import type { DownloadEvent, InstallMeta, InstalledMod, ProviderId } from "./api";
import type { ModDetail, ModFile } from "./sources";
import { providers } from "./sources";
import { nexusFileUrl } from "./sources/nexus";
import { errText, useUi } from "./store";

const fileKey = (p: string, modId: number, fileId: number) => `${p}:${modId}:${fileId}`;
export const browserEntryId = (modId: number, fileId: number) => `browser:${modId}:${fileId}`;

/** Updates: once the new file is installed, the old copy is removed. */
const replaceAfter = new Map<string, string>();

const errored = (d: DownloadEvent, e: unknown): DownloadEvent => ({ ...d, status: "error", error: errText(e) });

/** Download files of a mod. Free Nexus accounts get the site opened and a
 * "waiting for your click" entry in Downloads. With `hold`, the files wait
 * until all are in, and the user then picks components across them; their
 * Nexus pages open one after another. */
export async function installFiles(mod: ModDetail, files: ModFile[], opts: { replaces?: string; hold?: boolean } = {}) {
  const { toast, upsertDownload } = useUi.getState();
  let browser = 0;
  let queued = 0;
  const entry = (f: ModFile): DownloadEvent => ({
    id: browserEntryId(mod.id, f.id),
    provider: mod.source,
    modId: mod.id,
    fileId: f.id,
    name: mod.name,
    fileName: f.name,
    thumbnailUrl: mod.thumbnail ?? null,
    status: "queued",
    received: 0,
    total: 0,
    hold: opts.hold,
  });
  // List every file up front, so nobody mistakes the first few for all of them.
  files.forEach((f) => upsertDownload(entry(f)));
  for (const f of files) {
    if (opts.replaces) replaceAfter.set(fileKey(mod.source, mod.id, f.id), opts.replaces);
    if (opts.hold && browser) {
      upsertDownload({ ...entry(f), status: "browser", later: true });
      browser++;
      continue;
    }
    const failed = (e: unknown) => {
      upsertDownload(errored(entry(f), e));
      toast(errText(e), "error");
      if (opts.hold) chooseWhenReady(mod.id);
    };
    try {
      if ((await providers[mod.source].install(mod, f, { hold: opts.hold, onError: failed })) === "browser") {
        browser++;
        upsertDownload({ ...entry(f), status: "browser" });
      } else queued++;
    } catch (e) {
      failed(e);
    }
  }
  if (browser)
    toast(
      browser > 1 && opts.hold
        ? `Nexus opened in your browser. Click “Slow download” there. The page for the next file opens by itself (${browser} files).`
        : browser > 1
          ? `Nexus opened ${browser} pages in your browser. Click “Slow download” on each and the app installs them by itself.`
          : "Nexus opened in your browser. Click “Slow download” there and the app installs it by itself.",
      "info",
    );
  if (queued) {
    const size = formatBytes(files.reduce((n, f) => n + f.size, 0));
    toast(queued > 1 ? `Downloading ${queued} files of ${mod.name} (${size})…` : `Downloading ${mod.name}…`, "info");
  }
  return { browser, queued };
}

/** What the picker needs to know about a file beyond its download. */
const fileInfo = new Map<string, { order: number; description: string }>();
export const infoFor = (d: DownloadEvent) => fileInfo.get(fileKey(d.provider, d.modId, d.fileId));

const heldOf = (modId: number) => Object.values(useUi.getState().downloads).filter((d) => d.hold && d.modId === modId);
const active = (d: DownloadEvent) => ["browser", "queued", "downloading", "extracting"].includes(d.status);

/** The Download button: get every current file of a mod. A single file
 * installs right away; several are picked from once they're all in. */
export async function downloadMod(mod: ModDetail) {
  const { toast, removeDownload } = useUi.getState();
  const files = mod.files.filter((f) => !f.archived);
  if (!files.length) {
    toast(`${mod.name} has no files to download.`, "error");
    return { browser: 0, queued: 0 };
  }
  if (files.length === 1) return installFiles(mod, files);
  files.forEach((f, order) => fileInfo.set(fileKey(mod.source, mod.id, f.id), { order, description: f.description.replace(/<[^>]+>/g, " ").trim() }));
  const held = heldOf(mod.id);
  held.filter((d) => d.status === "installed" || d.status === "error").forEach((d) => removeDownload(d.id));
  // Files already here or on their way aren't fetched twice.
  const have = new Set(held.filter((d) => d.status === "choose" || active(d)).map((d) => d.fileId));
  const missing = files.filter((f) => !have.has(f.id));
  if (missing.length) return installFiles(mod, missing, { hold: true });
  if (held.some(active)) toast(`${mod.name} is already downloading.`, "info");
  else chooseNow(mod.id);
  return { browser: 0, queued: 0 };
}

/** Pick from the files of a mod that have arrived so far. */
export function chooseNow(modId: number) {
  const order = (d: DownloadEvent) => infoFor(d)?.order ?? 0;
  const ready = heldOf(modId)
    .filter((d) => d.status === "choose" && d.staged)
    .sort((a, b) => order(a) - order(b));
  if (ready.length) useUi.getState().askChoice(ready);
}

function chooseWhenReady(modId: number) {
  if (!heldOf(modId).some(active)) chooseNow(modId);
}

/** Free accounts: open the Nexus page of the next file in line. */
function openNextPage(modId: number) {
  const next = heldOf(modId)
    .filter((d) => d.status === "browser" && d.later)
    .sort((a, b) => (infoFor(a)?.order ?? 0) - (infoFor(b)?.order ?? 0))[0];
  if (!next) return;
  useUi.getState().upsertDownload({ ...next, later: false });
  openUrl(nexusFileUrl(next.modId, next.fileId)).catch((e) => useUi.getState().toast(errText(e), "error"));
}

/** Call whenever a download event arrives from the backend. */
export function onDownloadEvent(d: DownloadEvent) {
  const ui = useUi.getState();
  // The real download replaces the entry that stood in for it.
  const placeholder = ui.downloads[browserEntryId(d.modId, d.fileId)];
  if (placeholder) ui.removeDownload(placeholder.id);
  ui.upsertDownload(d);
  if (d.hold && placeholder?.status === "browser") openNextPage(d.modId);
  if (d.status === "installed") afterInstalled(d);
  if (d.status === "choose" && !d.hold) ui.askChoice([d]);
  if (d.hold && (d.status === "choose" || d.status === "error")) chooseWhenReady(d.modId);
}

export function afterInstalled(d: Pick<DownloadEvent, "provider" | "modId" | "fileId">) {
  const k = fileKey(d.provider, d.modId, d.fileId);
  const old = replaceAfter.get(k);
  if (!old) return;
  replaceAfter.delete(k);
  // The new install may already have replaced it (same file names); ignore that case.
  api.uninstallMods([old]).catch(() => {});
}

/** Install the same file again after a failure. */
export async function retryDownload(d: DownloadEvent) {
  const { removeDownload, toast } = useUi.getState();
  try {
    const mod = await providers[d.provider].details(d.modId);
    const file = mod.files.find((f) => f.id === d.fileId);
    if (!file) throw new Error("That file is no longer on the mod's page.");
    removeDownload(d.id);
    await installFiles(mod, [file], { hold: d.hold });
  } catch (e) {
    toast(errText(e), "error");
  }
}

/** After an install from the user's own archive: move that archive to the
 * Recycle Bin, unless they turned this off. */
export async function recycleArchive(stagingId: string) {
  const { toast } = useUi.getState();
  try {
    const name = await api.recycleArchive(stagingId);
    if (name) toast(`Moved ${name} to the Recycle Bin`, "info");
  } catch (e) {
    toast(errText(e), "error");
  }
}

/** Install an archive or pak from disk (button or drag and drop). */
export async function installLocalFile(path: string) {
  const { toast, askChoice } = useUi.getState();
  const name = path.split(/[\\/]/).pop()!.replace(/\.(zip|7z|rar|pak)$/i, "");
  try {
    const staged = await api.stageLocal(path);
    const meta: InstallMeta = { name, author: "", version: "", summary: "Installed from a file", category: "" };
    if (staged.scan.options.length === 1) {
      const added = await api.finalizeInstall(staged.stagingId, [0], meta);
      toast(`Installed ${added[0]?.name ?? name}`, "ok");
      await recycleArchive(staged.stagingId);
    } else {
      askChoice([{ id: staged.stagingId, provider: "nexus", modId: 0, fileId: 0, name, status: "choose", received: 0, total: 0, staged, meta }]);
    }
  } catch (e) {
    toast(`${name}: ${errText(e)}`, "error");
  }
}

export function modPageUrl(provider: ProviderId, modId: number) {
  void provider;
  return `https://www.nexusmods.com/monsterhunterwilds/mods/${modId}`;
}

// ---------- profile share codes ----------

interface ShareData {
  v: 1;
  n: string;
  m: [number, number][];
}

const toB64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const fromB64 = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));

export function encodeProfile(name: string, mods: InstalledMod[]) {
  const shareable = mods.filter((m) => m.source?.provider === "nexus" && m.source.modId);
  const data: ShareData = { v: 1, n: name, m: shareable.map((m) => [m.source!.modId, m.source!.fileId]) };
  return { code: `wmm1:${toB64(JSON.stringify(data))}`, skipped: mods.length - shareable.length };
}

export function decodeProfile(code: string): { name: string; mods: { provider: ProviderId; modId: number; fileId: number }[] } {
  const body = code.trim().replace(/^wmm1:/, "");
  let data: ShareData;
  try {
    data = JSON.parse(fromB64(body));
  } catch {
    throw new Error("That doesn't look like a profile code. It should start with wmm1:");
  }
  if (data.v !== 1 || !Array.isArray(data.m)) throw new Error("This profile code is from a newer version of the app.");
  return {
    name: String(data.n || "Shared profile").slice(0, 60),
    mods: data.m
      .filter((x) => Array.isArray(x) && Number.isInteger(x[0]) && Number.isInteger(x[1]))
      .map(([modId, fileId]) => ({ provider: "nexus" as const, modId, fileId })),
  };
}

/** Create a profile from a share code: enable what's installed, download the rest. */
export async function importProfile(code: string, library: InstalledMod[]) {
  const { name, mods } = decodeProfile(code);
  const profile = await api.createProfile(name, false);
  await api.applyProfile(profile.id);
  const missing: typeof mods = [];
  const problems: string[] = [];
  const have: string[] = [];
  for (const want of mods) {
    const found = library.filter((m) => m.source?.provider === want.provider && m.source.modId === want.modId && m.source.fileId === want.fileId);
    if (found.length) have.push(...found.map((m) => m.id));
    else missing.push(want);
  }
  let enabled = 0;
  if (have.length) {
    try {
      await api.setModsEnabled(have, true);
      enabled = have.length;
    } catch (e) {
      problems.push(errText(e));
    }
  }
  let downloading = 0;
  for (const want of missing) {
    try {
      const mod = await providers[want.provider].details(want.modId);
      const file = mod.files.find((f) => f.id === want.fileId) ?? mod.files.find((f) => f.primary && !f.archived);
      if (!file) throw new Error("no downloadable file");
      await installFiles(mod, [file]);
      downloading++;
    } catch (e) {
      problems.push(`mod ${want.modId}: ${errText(e)}`);
    }
  }
  return { name, enabled, downloading, problems };
}
