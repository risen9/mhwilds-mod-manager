// Shared install flows used by the store cards, mod details, My Mods,
// share codes and the Downloads page.
import { api } from "./api";
import type { DownloadEvent, InstallMeta, InstalledMod, ProviderId } from "./api";
import type { ModDetail, ModFile } from "./sources";
import { providers } from "./sources";
import { errText, useUi } from "./store";

const fileKey = (p: string, modId: number, fileId: number) => `${p}:${modId}:${fileId}`;
export const browserEntryId = (modId: number, fileId: number) => `browser:${modId}:${fileId}`;

/** Updates: once the new file is installed, the old copy is removed. */
const replaceAfter = new Map<string, string>();

/** Install one or more files of a mod. Free Nexus accounts get the site
 * opened per file and a "waiting for your click" entry in Downloads. */
export async function installFiles(mod: ModDetail, files: ModFile[], opts: { replaces?: string } = {}) {
  const { toast, upsertDownload } = useUi.getState();
  let browser = 0;
  let queued = 0;
  for (const f of files) {
    try {
      if (opts.replaces) replaceAfter.set(fileKey(mod.source, mod.id, f.id), opts.replaces);
      const r = await providers[mod.source].install(mod, f);
      if (r === "browser") {
        browser++;
        upsertDownload({
          id: browserEntryId(mod.id, f.id),
          provider: mod.source,
          modId: mod.id,
          fileId: f.id,
          name: mod.name,
          fileName: f.name,
          thumbnailUrl: mod.thumbnail ?? null,
          status: "browser",
          received: 0,
          total: 0,
        });
      } else queued++;
    } catch (e) {
      toast(errText(e), "error");
    }
  }
  if (browser)
    toast(
      browser > 1
        ? `Nexus opened ${browser} pages in your browser. Click “Slow download” on each and the app installs them by itself.`
        : "Nexus opened in your browser. Click “Slow download” there and the app installs it by itself.",
      "info",
    );
  if (queued) toast(queued > 1 ? `Downloading ${queued} files…` : `Downloading ${mod.name}…`, "info");
  return { browser, queued };
}

/** Call whenever a download event arrives from the backend. */
export function onDownloadEvent(d: DownloadEvent) {
  const ui = useUi.getState();
  // The real download replaces the "waiting for your click" entry.
  if (d.provider === "nexus") ui.removeDownload(browserEntryId(d.modId, d.fileId));
  ui.upsertDownload(d);
  if (d.status === "installed") afterInstalled(d);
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
    await installFiles(mod, [file]);
  } catch (e) {
    toast(errText(e), "error");
  }
}

/** Install an archive or pak from disk (button or drag and drop). */
export async function installLocalFile(path: string, onChoose: (d: DownloadEvent) => void) {
  const { toast } = useUi.getState();
  const name = path.split(/[\\/]/).pop()!.replace(/\.(zip|7z|rar|pak)$/i, "");
  try {
    const staged = await api.stageLocal(path);
    const meta: InstallMeta = { name, author: "", version: "", summary: "Installed from a file", category: "" };
    if (staged.scan.options.length === 1) {
      const added = await api.finalizeInstall(staged.stagingId, [0], meta);
      toast(`Installed ${added[0]?.name ?? name}`, "ok");
    } else {
      onChoose({ id: staged.stagingId, provider: "nexus", modId: 0, fileId: 0, name, status: "choose", received: 0, total: 0, staged, meta });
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
