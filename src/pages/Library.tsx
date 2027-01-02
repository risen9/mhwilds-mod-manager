import { useQueryClient } from "@tanstack/react-query";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import clsx from "clsx";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpCircle,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileUp,
  FolderOpen,
  GripVertical,
  Layers,
  Library as LibraryIcon,
  ListOrdered,
  MoreVertical,
  Pencil,
  Plus,
  PowerOff,
  RefreshCw,
  Share2,
  Shirt,
  Trash2,
  Undo2,
  Upload,
} from "lucide-react";
import type React from "react";
import { useMemo, useState } from "react";
import { ArmorModal } from "../components/ArmorModal";
import { Badge, Button, Empty, Modal, PageHeader, Toggle } from "../components/ui";
import type { ApplyReport, Folder, InstalledMod, LibraryView, Settings } from "../lib/api";
import { api, applySummary, formatBytes, modImage, modKinds, timeAgo } from "../lib/api";
import { encodeProfile, importProfile, installFiles, installLocalFile, modPageUrl } from "../lib/install";
import { type LibrarySort, usePrefs } from "../lib/prefs";
import type { ModDetail, ModFile } from "../lib/sources";
import { providers } from "../lib/sources";
import { errText, useUi } from "../lib/store";
import { useDragReorder } from "../lib/useDragReorder";

interface Update {
  detail: ModDetail;
  file: ModFile;
}

type Tab = "all" | "enabled" | "disabled";
type Mode = "bundles" | "order";

interface Group {
  key: string;
  name: string;
  mods: InstalledMod[];
}

/** Bundle a mod belongs to: its modinfo bundle, else its Nexus page, else itself. */
/** Variants of one option in a bundle, like "Body Gloss Option (Oily)" and "(Wet)": only one is on at a time. */
const exclusiveKey = (m: InstalledMod) => {
  const n = m.name.trim();
  const i = n.lastIndexOf("(");
  return m.bundle && n.endsWith(")") && i > 0 ? `${m.bundle.toLowerCase()}|${n.slice(0, i).trim().toLowerCase()}` : null;
};

/** When a bundle last got something new. */
const installedAt = (mods: InstalledMod[]) => Math.max(...mods.map((m) => Date.parse(m.installedAt) || 0));

const groupKey = (m: InstalledMod) => (m.bundle ? `b:${m.bundle.toLowerCase()}` : m.source?.modId ? `n:${m.source.modId}` : m.id);

export function LibraryPage({ view, settings }: { view?: LibraryView; settings?: Settings }) {
  const qc = useQueryClient();
  const { toast, setPage, ask } = useUi();
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [updates, setUpdates] = useState<Record<string, Update>>({});
  const [checking, setChecking] = useState(false);
  const [tab, setTab] = useState<Tab>("all");
  const [mode, setMode] = useState<Mode>("bundles");
  const { librarySort: sort, setLibrarySort: setSort } = usePrefs();
  const [menu, setMenu] = useState<string | null>(null);
  const [folders, setFolders] = useState(false);
  const [share, setShare] = useState<null | { code: string; skipped: number }>(null);
  const [importing, setImporting] = useState<null | { code: string; busy: boolean }>(null);
  const [profileDialog, setProfileDialog] = useState<null | { mode: "new" | "rename"; name: string; copy: boolean }>(null);
  const [changing, setChanging] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<null | { id: string; name: string; bundle: string }>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const refresh = () => qc.invalidateQueries({ queryKey: ["library"] });

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    try {
      const r = await fn();
      // Commands return an ApplyReport when "apply right away" is on.
      if (r && typeof r === "object" && "refSettings" in r) toast(applySummary(r as ApplyReport), "ok");
    } catch (e) {
      toast(errText(e), "error");
    } finally {
      setBusy(null);
      refresh();
      qc.invalidateQueries({ queryKey: ["status"] });
    }
  };

  const lib = view?.library;
  const all = useMemo(() => lib?.mods ?? [], [lib]);
  const byId = useMemo(() => new Map(all.map((m) => [m.id, m])), [all]);
  const enabledCount = all.filter((m) => m.enabled).length;
  // Mods the last "Disable all" switched off in this profile that are still off.
  const undoCount = lib?.disabledAll?.profile === lib?.activeProfile ? (lib?.disabledAll?.ids.filter((id) => byId.get(id)?.enabled === false).length ?? 0) : 0;
  const pendingCount = (view?.pending.add ?? 0) + (view?.pending.remove ?? 0);
  const activeProfile = lib?.profiles.find((p) => p.id === lib.activeProfile);

  // Which mods overwrite each other, and who wins (the later one in load order).
  const clashes = useMemo(() => {
    const map = new Map<string, { beats: Set<string>; loses: Set<string>; files: number }>();
    const get = (id: string) => map.get(id) ?? map.set(id, { beats: new Set(), loses: new Set(), files: 0 }).get(id)!;
    for (const c of view?.conflicts ?? []) {
      const winner = c.mods[c.mods.length - 1];
      for (const id of c.mods) {
        const e = get(id);
        e.files++;
        if (id === winner) c.mods.filter((x) => x !== id).forEach((x) => e.beats.add(x));
        else e.loses.add(winner);
      }
    }
    return map;
  }, [view?.conflicts]);

  // Pak number each enabled pak file gets in pak_mods (x0000, x0001…).
  const pakSlots = useMemo(() => {
    const out = new Map<string, number[]>();
    let n = 0;
    for (const m of all)
      if (m.enabled)
        for (const f of m.files)
          if (f.pak) {
            out.set(m.id, [...(out.get(m.id) ?? []), n]);
            n++;
          }
    return out;
  }, [all]);

  // Variant sets with more than one choice installed.
  const variantSets = useMemo(() => {
    const n = new Map<string, number>();
    for (const m of all) {
      const k = exclusiveKey(m);
      if (k) n.set(k, (n.get(k) ?? 0) + 1);
    }
    return new Set([...n].filter(([, c]) => c > 1).map(([k]) => k));
  }, [all]);

  const matches = (m: InstalledMod) => {
    const q = filter.trim().toLowerCase();
    if (q && !`${m.name} ${m.bundle} ${m.author} ${m.category}`.toLowerCase().includes(q)) return false;
    return tab === "all" ? true : tab === "enabled" ? m.enabled : !m.enabled;
  };

  const groups = useMemo(() => {
    const map = new Map<string, Group>();
    for (const m of all) {
      if (!matches(m)) continue;
      const key = groupKey(m);
      const g = map.get(key);
      if (g) g.mods.push(m);
      else map.set(key, { key, name: m.bundle || m.name, mods: [m] });
    }
    return [...map.values()].sort((a, b) => (sort === "recent" ? installedAt(b.mods) - installedAt(a.mods) : 0) || a.name.localeCompare(b.name));
  }, [all, filter, tab, sort]); // eslint-disable-line react-hooks/exhaustive-deps

  const installFromFile = async () => {
    const paths = await openDialog({ multiple: true, filters: [{ name: "Mod archives or paks", extensions: ["zip", "7z", "rar", "pak"] }] });
    for (const p of paths ?? []) await installLocalFile(p);
    refresh();
  };

  const setEnabled = (ids: string[], on: boolean, key = ids[0]) => run(key, () => api.setModsEnabled(ids, on));
  const uninstall = async (mods: InstalledMod[]) => {
    const what = mods.length === 1 ? mods[0].name : `${mods.length} mods`;
    if (await ask(`Uninstall ${what}? Their files are removed from the game folder and the library.`, "Uninstall"))
      run(mods[0].id, () => api.uninstallMods(mods.map((m) => m.id)));
  };
  const apply = () => run("apply", () => api.applyChanges());

  const reorder = (ids: string[]) => run("order", () => api.reorderMods(ids));
  const move = (id: string, to: number) => {
    const ids = all.map((m) => m.id).filter((x) => x !== id);
    ids.splice(Math.max(0, Math.min(to, ids.length)), 0, id);
    reorder(ids);
  };
  const { list, scroller, dragId, dropAt, start: startDrag } = useDragReorder(
    all.map((m) => m.id),
    move,
  );

  const update = async (g: Group) => {
    const m = g.mods.find((x) => updates[x.id]);
    if (!m) return;
    const u = updates[m.id];
    const r = await installFiles(u.detail, [u.file], g.mods.length === 1 ? { replaces: m.id } : {});
    if (r.queued || r.browser)
      setUpdates((cur) => {
        const next = { ...cur };
        g.mods.forEach((x) => delete next[x.id]);
        return next;
      });
  };

  const checkUpdates = async () => {
    setChecking(true);
    const found: Record<string, Update> = {};
    const pages = new Map<number, InstalledMod[]>();
    for (const m of all) if (m.source?.modId && m.source.fileId > 0) pages.set(m.source.modId, [...(pages.get(m.source.modId) ?? []), m]);
    for (const [modId, mods] of pages) {
      try {
        const d = await providers.nexus.details(modId);
        for (const m of mods) {
          const current = d.files.find((f) => f.id === m.source!.fileId);
          // Newest non-archived file with the same name, or the main file if the old one was archived.
          const candidates = d.files.filter((f) => !f.archived && f.id !== m.source!.fileId);
          const newer =
            candidates.find((f) => f.name === current?.name && f.uploadedAt > (current?.uploadedAt ?? 0)) ??
            (current?.archived || !current ? candidates.find((f) => f.primary) : undefined);
          if (newer) found[m.id] = { detail: d, file: newer };
        }
      } catch {
        /* skip mods whose page is gone */
      }
    }
    setUpdates(found);
    setChecking(false);
    const n = new Set(Object.keys(found).map((id) => groupKey(byId.get(id)!))).size;
    toast(n ? `${n} update${n > 1 ? "s" : ""} available` : "Everything is up to date", n ? "info" : "ok");
  };

  const openSource = (m: InstalledMod) => m.source?.modId && openUrl(modPageUrl("nexus", m.source.modId));

  const exportProfile = () => {
    if (!lib || !activeProfile) return;
    setShare(encodeProfile(activeProfile.name, lib.mods.filter((m) => activeProfile.enabled.includes(m.id))));
  };

  const doImport = async () => {
    if (!importing || !lib) return;
    setImporting({ ...importing, busy: true });
    try {
      const r = await importProfile(importing.code, lib.mods);
      const parts = [`Created profile “${r.name}”`, r.enabled && `${r.enabled} enabled`, r.downloading && `${r.downloading} downloading`].filter(Boolean);
      toast(parts.join(" · "), "ok");
      if (r.problems.length) toast(`Some mods couldn't be added: ${r.problems.join("; ")}`, "error");
      setImporting(null);
      if (r.downloading) setPage("downloads");
    } catch (e) {
      toast(errText(e), "error");
      setImporting({ ...importing, busy: false });
    } finally {
      refresh();
    }
  };

  const saveProfile = async () => {
    if (!profileDialog || !lib) return;
    const name = profileDialog.name.trim();
    if (!name) return;
    await run("profile", async () => {
      if (profileDialog.mode === "new") {
        const p = await api.createProfile(name, profileDialog.copy);
        return api.applyProfile(p.id);
      }
      await api.renameProfile(lib.activeProfile, name);
    });
    setProfileDialog(null);
  };

  const saveRename = async () => {
    if (!renaming?.name.trim()) return;
    await run(renaming.id, () => api.renameMod(renaming.id, renaming.name.trim(), renaming.bundle.trim()));
    setRenaming(null);
  };

  const toggleExpanded = (k: string) =>
    setExpanded((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  const clashBadge = (m: InstalledMod) => {
    const c = clashes.get(m.id);
    if (!c || !m.enabled) return null;
    const names = (ids: Set<string>) => [...ids].map((i) => byId.get(i)?.name ?? "?").join(", ");
    if (c.loses.size)
      return (
        <span title={`Some of its files are replaced by ${names(c.loses)}, which loads later. Change the load order to pick the winner.`}>
          <Badge tone="danger">Overridden</Badge>
        </span>
      );
    return (
      <span title={`Replaces files from ${names(c.beats)}.`}>
        <Badge tone="warn">Overrides {c.beats.size}</Badge>
      </span>
    );
  };

  const thumb = (m: InstalledMod, small?: boolean) => {
    const src = modImage(m, view?.libraryDir);
    return (
      <div className={clsx("shrink-0 overflow-hidden rounded bg-panel-2", small ? "h-8 w-12" : "h-11 w-18")}>
        {src && <img src={src} draggable={false} className="h-full w-full object-cover" loading="lazy" onError={(e) => (e.currentTarget.style.display = "none")} />}
      </div>
    );
  };

  /** The outfit "Change armor" works on: the mod itself, or a bundle's main file (the one that's on, if it was changed before). */
  const armorMod = (m: InstalledMod, group?: Group) => {
    const can = (group ? group.mods : [m]).filter((x) => view?.armor[x.id]);
    return can.find((x) => x.enabled) ?? can[0];
  };

  const modMenu = (m: InstalledMod, group?: Group) => (
    <div className="relative">
      <Button variant="ghost" onClick={() => setMenu(menu === m.id ? null : m.id)} aria-label="More">
        <MoreVertical size={15} />
      </Button>
      {menu === m.id && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setMenu(null)} />
          <div className="absolute top-full right-0 z-20 mt-1 w-56 overflow-hidden rounded-md border border-line bg-panel-2 py-1 text-sm shadow-xl" onClick={() => setMenu(null)}>
            {!group && (
              <>
                <MenuItem icon={<FolderOpen size={14} />} onClick={() => api.openModFolder(m.id).catch((e) => toast(errText(e), "error"))}>
                  Open files folder
                </MenuItem>
                <MenuItem icon={<Pencil size={14} />} onClick={() => setRenaming({ id: m.id, name: m.name, bundle: m.bundle })}>
                  Rename or regroup
                </MenuItem>
              </>
            )}
            {armorMod(m, group) && (
              <MenuItem icon={<Shirt size={14} />} onClick={() => setChanging(armorMod(m, group)!.id)}>
                Change armor…
              </MenuItem>
            )}
            {m.source?.modId ? (
              <>
                <MenuItem icon={<ExternalLink size={14} />} onClick={() => openSource(m)}>
                  Open Nexus page
                </MenuItem>
                <MenuItem
                  icon={<Copy size={14} />}
                  onClick={() =>
                    navigator.clipboard.writeText(modPageUrl("nexus", m.source!.modId)).then(
                      () => toast("Link copied", "ok"),
                      () => toast("Couldn't copy the link", "error"),
                    )
                  }
                >
                  Copy link
                </MenuItem>
              </>
            ) : null}
            <MenuItem danger icon={<Trash2 size={14} />} onClick={() => uninstall(group ? group.mods : [m])}>
              {group ? `Uninstall all ${group.mods.length}` : "Uninstall"}
            </MenuItem>
          </div>
        </>
      )}
    </div>
  );

  /** Only shown while sorting by it. */
  const installedText = (mods: InstalledMod[]) => mode === "bundles" && sort === "recent" && `installed ${timeAgo(installedAt(mods))}`;

  const meta = (m: InstalledMod, child: boolean) =>
    [!child && m.author && `by ${m.author}`, m.version && `v${m.version}`, formatBytes(m.size), `${m.files.length} file${m.files.length === 1 ? "" : "s"}`, installedText([m])]
      .filter(Boolean)
      .join(" · ");

  const row = (m: InstalledMod, child: boolean) => (
    <div key={m.id} className={clsx("flex items-center gap-4 border-b border-line px-4 py-2.5 last:border-0", child ? "bg-panel-2/40 pl-14" : "bg-panel")}>
      <Toggle checked={m.enabled} disabled={busy === m.id} onChange={(v) => setEnabled([m.id], v)} label={`Enable ${m.name}`} />
      {thumb(m, child)}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className={clsx("truncate text-sm", !child && "font-medium")} title={m.summary || undefined}>
            {m.name}
          </span>
          {modKinds(m).map((k) => (
            <Badge key={k}>{k}</Badge>
          ))}
          {child && variantSets.has(exclusiveKey(m) ?? "") && (
            <span title="Only one of these variants can be on. Turning this on turns the others off.">
              <Badge tone="accent">Pick one</Badge>
            </span>
          )}
          {clashBadge(m)}
        </div>
        <div className="truncate text-xs text-muted">{meta(m, child)}</div>
      </div>
      {!child && updates[m.id] && (
        <Button variant="primary" className="!py-1 text-xs" onClick={() => update({ key: m.id, name: m.name, mods: [m] })} title={updates[m.id].file.name}>
          <ArrowUpCircle size={13} /> Update{updates[m.id].file.version ? ` to v${updates[m.id].file.version}` : ""}
        </Button>
      )}
      {modMenu(m)}
    </div>
  );

  const bundleView = groups.map((g) => {
    if (g.mods.length === 1 && !g.mods[0].bundle) return row(g.mods[0], false);
    const on = g.mods.filter((m) => m.enabled).length;
    const first = g.mods[0];
    const open = expanded.has(g.key) || !!filter.trim();
    const hasUpdate = g.mods.some((m) => updates[m.id]);
    return (
      <div key={g.key} className="border-b border-line last:border-0">
        <div className="flex items-center gap-4 bg-panel px-4 py-3">
          <Toggle
            checked={on > 0}
            disabled={busy === g.key}
            onChange={(v) =>
              setEnabled(
                g.mods.map((m) => m.id),
                v,
                g.key,
              )
            }
            label={`Enable all of ${g.name}`}
          />
          {thumb(g.mods.find((m) => m.preview) ?? first)}
          <button className="min-w-0 flex-1 text-left" onClick={() => toggleExpanded(g.key)}>
            <div className="flex items-center gap-2">
              <ChevronRight size={14} className={clsx("shrink-0 text-muted transition", open && "rotate-90")} />
              <span className="truncate text-sm font-medium">{g.name}</span>
              {on > 0 && on < g.mods.length && <Badge tone="accent">Partly on</Badge>}
              {g.mods.some((m) => clashes.get(m.id)?.loses.size && m.enabled) && <Badge tone="danger">Overridden</Badge>}
            </div>
            <div className="truncate pl-5 text-xs text-muted">
              {[first.author && `by ${first.author}`, `${g.mods.length} parts, ${on} on`, formatBytes(g.mods.reduce((a, m) => a + m.size, 0)), installedText(g.mods)].filter(Boolean).join(" · ")}
            </div>
          </button>
          {hasUpdate && (
            <Button variant="primary" className="!py-1 text-xs" onClick={() => update(g)}>
              <ArrowUpCircle size={13} /> Update
            </Button>
          )}
          {modMenu({ ...first, id: `group:${g.key}` }, g)}
        </div>
        {open && <div className="border-t border-line">{g.mods.map((m) => row(m, true))}</div>}
      </div>
    );
  });

  const orderView = all.map((m, i) => {
    const slots = pakSlots.get(m.id);
    const dim = !matches(m);
    return (
      <div
        key={m.id}
        onPointerDown={(e) => busy !== "order" && startDrag(e, m.id)}
        className={clsx(
          "flex items-center gap-3 border-b border-line bg-panel px-3 py-2 select-none last:border-0",
          dragId ? "cursor-grabbing" : "cursor-grab",
          dragId === m.id && "opacity-40",
          dim && "opacity-40",
          dropAt === i && "shadow-[inset_0_2px_0_var(--color-accent)]",
          dropAt === i + 1 && i === all.length - 1 && "shadow-[inset_0_-2px_0_var(--color-accent)]",
        )}
      >
        <GripVertical size={15} className="shrink-0 cursor-[inherit] touch-none text-muted" />
        <span className="w-8 shrink-0 text-right font-mono text-xs text-muted">{i + 1}</span>
        <Toggle checked={m.enabled} disabled={busy === m.id} onChange={(v) => setEnabled([m.id], v)} label={`Enable ${m.name}`} />
        {thumb(m, true)}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm">{m.name}</span>
            {m.bundle && <span className="truncate text-xs text-muted">{m.bundle}</span>}
            {clashBadge(m)}
          </div>
          <div className="truncate text-xs text-muted">
            {modKinds(m).join(", ")}
            {slots && ` · pak ${slots.map((n) => `x${String(n).padStart(4, "0")}`).join(", ")}`}
          </div>
        </div>
        <Button variant="ghost" disabled={i === 0 || busy === "order"} onClick={() => move(m.id, i - 1)} aria-label="Move up">
          <ArrowUp size={14} />
        </Button>
        <Button variant="ghost" disabled={i === all.length - 1 || busy === "order"} onClick={() => move(m.id, i + 1)} aria-label="Move down">
          <ArrowDown size={14} />
        </Button>
      </div>
    );
  });

  const openFolder = (w: Folder) => api.openPath(w).catch((e) => toast(errText(e), "error"));

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="My Mods"
        subtitle={lib ? `${lib.mods.length} installed · ${enabledCount} enabled${activeProfile ? ` · profile “${activeProfile.name}”` : ""}` : undefined}
        actions={
          <>
            <Button onClick={checkUpdates} disabled={checking || !all.some((m) => m.source?.modId)}>
              <RefreshCw size={14} className={checking ? "animate-spin" : ""} /> Check for updates
            </Button>
            <div className="relative">
              <Button onClick={() => setFolders(!folders)}>
                <FolderOpen size={14} /> Folders
              </Button>
              {folders && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setFolders(false)} />
                  <div className="absolute top-full right-0 z-20 mt-1 w-48 overflow-hidden rounded-md border border-line bg-panel-2 py-1 text-sm shadow-xl" onClick={() => setFolders(false)}>
                    <MenuItem icon={<FolderOpen size={14} />} onClick={() => openFolder("game")}>
                      Game folder
                    </MenuItem>
                    <MenuItem icon={<FolderOpen size={14} />} onClick={() => openFolder("pak_mods")}>
                      pak_mods
                    </MenuItem>
                    <MenuItem icon={<FolderOpen size={14} />} onClick={() => openFolder("natives")}>
                      natives
                    </MenuItem>
                    <MenuItem icon={<FolderOpen size={14} />} onClick={() => openFolder("reframework")}>
                      reframework
                    </MenuItem>
                    <MenuItem icon={<FolderOpen size={14} />} onClick={() => openFolder("library")}>
                      Mod library
                    </MenuItem>
                  </div>
                </>
              )}
            </div>
            <Button variant="primary" onClick={installFromFile}>
              <FileUp size={14} /> Install from file
            </Button>
          </>
        }
      />

      {lib && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-6 py-3">
          <span className="text-sm text-muted">Profile</span>
          <select
            value={lib.activeProfile}
            onChange={(e) => run("profile", () => api.applyProfile(e.target.value))}
            disabled={busy === "profile"}
            className="rounded-md border border-line bg-panel px-3 py-1.5 text-sm outline-none"
          >
            {lib.profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.enabled.length})
              </option>
            ))}
          </select>
          <Button variant="ghost" onClick={() => setProfileDialog({ mode: "new", name: "", copy: true })}>
            <Plus size={14} /> New
          </Button>
          <Button variant="ghost" onClick={() => setProfileDialog({ mode: "rename", name: activeProfile?.name ?? "", copy: false })}>
            <Pencil size={14} /> Rename
          </Button>
          {lib.profiles.length > 1 && (
            <Button
              variant="ghost"
              onClick={async () => {
                const other = lib.profiles.find((p) => p.id !== lib.activeProfile)!;
                if (await ask(`Delete profile “${activeProfile?.name}”? Mods stay installed.`, "Delete profile"))
                  run("profile", async () => {
                    const doomed = lib.activeProfile;
                    await api.applyProfile(other.id);
                    await api.deleteProfile(doomed);
                  });
              }}
            >
              <Trash2 size={14} /> Delete
            </Button>
          )}
          <div className="mx-1 h-5 w-px bg-line" />
          <Button variant="ghost" onClick={exportProfile} title="Get a code friends can import">
            <Share2 size={14} /> Share
          </Button>
          <Button variant="ghost" onClick={() => setImporting({ code: "", busy: false })} title="Create a profile from a share code">
            <Download size={14} /> Import
          </Button>
        </div>
      )}

      {lib?.vanillaMode && (
        <div className="flex items-center gap-3 border-b border-line bg-panel-2 px-6 py-2.5 text-sm">
          <Upload size={16} className="text-muted" />
          <div className="flex-1 text-muted">Mods are parked: the game folder is vanilla right now. Launch Modded or press Put back to deploy this profile.</div>
          <Button disabled={busy === "apply"} onClick={apply}>
            Put back
          </Button>
        </div>
      )}

      {pendingCount > 0 && !settings?.autoApply && (
        <div className="flex items-center gap-3 border-b border-accent/40 bg-accent/10 px-6 py-2.5 text-sm">
          <Upload size={16} className="text-accent" />
          <div className="flex-1">
            <span className="font-medium">Changes not applied yet.</span>{" "}
            <span className="text-muted">
              {view!.pending.add} file{view!.pending.add === 1 ? "" : "s"} to deploy, {view!.pending.remove} to remove. Launching the game applies them too.
            </span>
          </div>
          <Button variant="primary" disabled={busy === "apply"} onClick={apply}>
            {busy === "apply" ? "Applying…" : "Apply"}
          </Button>
        </div>
      )}

      {lib && lib.mods.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 px-6 pt-4">
          <div className="flex rounded-lg border border-line bg-panel p-0.5">
            <ModeButton active={mode === "bundles"} onClick={() => setMode("bundles")} icon={<Layers size={14} />}>
              Bundles
            </ModeButton>
            <ModeButton active={mode === "order"} onClick={() => setMode("order")} icon={<ListOrdered size={14} />}>
              Load order
            </ModeButton>
          </div>
          {mode === "bundles" && (
            <div className="flex rounded-lg border border-line bg-panel p-0.5">
              {(["all", "enabled", "disabled"] as Tab[]).map((v) => {
                const n = v === "all" ? all.length : all.filter((m) => (v === "enabled" ? m.enabled : !m.enabled)).length;
                return (
                  <button
                    key={v}
                    onClick={() => setTab(v)}
                    className={clsx("rounded-md px-3 py-1 text-sm capitalize", tab === v ? "bg-panel-2 font-medium text-fg" : "text-muted hover:text-fg")}
                  >
                    {v} <span className="text-xs text-muted">{n}</span>
                  </button>
                );
              })}
            </div>
          )}
          <Button
            variant="ghost"
            disabled={!enabledCount || busy === "all"}
            onClick={async () => {
              if (await ask("Disable every mod in this profile? You can undo this afterwards.", "Disable all")) run("all", api.disableAll);
            }}
          >
            <PowerOff size={14} /> Disable all
          </Button>
          {undoCount > 0 && (
            <Button disabled={busy === "all"} onClick={() => run("all", api.undoDisableAll)} title="Turn on the mods that Disable all switched off">
              <Undo2 size={14} /> Undo Disable all ({undoCount})
            </Button>
          )}
          <div className="ml-auto flex items-center gap-2">
            {mode === "bundles" && (
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as LibrarySort)}
                aria-label="Sort mods"
                className="rounded-md border border-line bg-panel px-2 py-1.5 text-sm outline-none focus:border-accent"
              >
                <option value="name">Name (A to Z)</option>
                <option value="recent">Recently installed</option>
              </select>
            )}
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter installed mods…"
              className="w-56 rounded-md border border-line bg-panel px-3 py-1.5 text-sm outline-none focus:border-accent"
            />
          </div>
        </div>
      )}

      <div ref={scroller} className="flex-1 space-y-4 overflow-auto p-6">
        {view && view.unmanaged.length > 0 && (
          <button onClick={() => setPage("health")} className="flex w-full items-center gap-2 rounded-lg border border-accent/40 bg-accent/5 p-3 text-left text-sm hover:border-accent">
            <AlertTriangle size={15} className="shrink-0 text-accent" />
            <span className="flex-1">
              {view.unmanaged.length} file{view.unmanaged.length === 1 ? "" : "s"} in natives or pak_mods weren't put there by this app. They may override your mods.
            </span>
            <span className="text-accent">Review in Health</span>
          </button>
        )}
        {mode === "order" && (
          <p className="text-xs text-muted">
            Mods lower in the list load later and win when two mods change the same file. Drag to reorder, or use the arrows. Pak mods are renumbered
            for you, so there are no gaps to fix.
          </p>
        )}

        {lib && lib.mods.length === 0 && (
          <Empty icon={<LibraryIcon size={40} />} title="No mods yet">
            Browse the{" "}
            <button className="text-accent underline" onClick={() => setPage("store")}>
              Mods Store
            </button>
            , drop an archive on the window, or import your Fluffy mods in{" "}
            <button className="text-accent underline" onClick={() => setPage("settings")}>
              Settings
            </button>
            .
          </Empty>
        )}

        {lib && lib.mods.length > 0 && <div ref={list} className={clsx("rounded-lg border border-line", !menu && "overflow-hidden")}>{mode === "bundles" ? bundleView : orderView}</div>}
      </div>

      {changing && byId.has(changing) && view && (
        <ArmorModal
          key={changing}
          mod={byId.get(changing)!}
          armor={view.armor[changing] ?? ""}
          settings={settings}
          onClose={() => setChanging(null)}
          onChanged={() => {
            refresh();
            qc.invalidateQueries({ queryKey: ["settings"] });
            qc.invalidateQueries({ queryKey: ["status"] });
          }}
        />
      )}

      <Modal open={!!renaming} onClose={() => setRenaming(null)}>
        {renaming && (
          <div className="space-y-3 p-5">
            <h2 className="text-lg font-semibold">Rename mod</h2>
            <label className="block text-sm">
              <span className="text-muted">Name</span>
              <input
                autoFocus
                value={renaming.name}
                onChange={(e) => setRenaming({ ...renaming, name: e.target.value })}
                onKeyDown={(e) => e.key === "Enter" && saveRename()}
                className="mt-1 w-full rounded-md border border-line bg-panel-2 px-3 py-2 text-sm outline-none focus:border-accent"
              />
            </label>
            <label className="block text-sm">
              <span className="text-muted">Bundle (mods with the same bundle are grouped together; leave empty for none)</span>
              <input
                value={renaming.bundle}
                onChange={(e) => setRenaming({ ...renaming, bundle: e.target.value })}
                onKeyDown={(e) => e.key === "Enter" && saveRename()}
                list="bundle-names"
                className="mt-1 w-full rounded-md border border-line bg-panel-2 px-3 py-2 text-sm outline-none focus:border-accent"
              />
              <datalist id="bundle-names">
                {[...new Set(all.map((m) => m.bundle).filter(Boolean))].map((b) => (
                  <option key={b} value={b} />
                ))}
              </datalist>
            </label>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setRenaming(null)}>
                Cancel
              </Button>
              <Button variant="primary" onClick={saveRename} disabled={!renaming.name.trim()}>
                Save
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={!!share} onClose={() => setShare(null)}>
        {share && (
          <div className="space-y-4 p-5">
            <h2 className="text-lg font-semibold">Share “{activeProfile?.name}”</h2>
            <p className="text-sm text-muted">Send this code to a friend. In My Mods they press Import, paste it, and get the same mods from Nexus.</p>
            <textarea
              readOnly
              value={share.code}
              onFocus={(e) => e.target.select()}
              className="h-28 w-full resize-none rounded-md border border-line bg-panel-2 p-2 font-mono text-xs break-all outline-none"
            />
            {share.skipped > 0 && (
              <p className="text-xs text-muted">
                {share.skipped} mod{share.skipped > 1 ? "s weren't" : " wasn't"} installed from Nexus (from a file or Fluffy), so {share.skipped > 1 ? "they aren't" : "it isn't"} in
                the code.
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setShare(null)}>
                Close
              </Button>
              <Button
                variant="primary"
                onClick={() =>
                  navigator.clipboard.writeText(share.code).then(
                    () => toast("Profile code copied", "ok"),
                    () => toast("Couldn't copy. Select the text and copy it.", "error"),
                  )
                }
              >
                <Copy size={14} /> Copy code
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={!!importing} onClose={() => !importing?.busy && setImporting(null)}>
        {importing && (
          <div className="space-y-4 p-5">
            <h2 className="text-lg font-semibold">Import a profile</h2>
            <p className="text-sm text-muted">Paste a profile code. The app creates a new profile, turns on the mods you already have, and downloads the rest.</p>
            <textarea
              autoFocus
              value={importing.code}
              onChange={(e) => setImporting({ ...importing, code: e.target.value })}
              placeholder="wmm1:…"
              className="h-28 w-full resize-none rounded-md border border-line bg-panel-2 p-2 font-mono text-xs break-all outline-none focus:border-accent"
            />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" disabled={importing.busy} onClick={() => setImporting(null)}>
                Cancel
              </Button>
              <Button variant="primary" disabled={!importing.code.trim() || importing.busy} onClick={doImport}>
                {importing.busy ? "Importing…" : "Import"}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={!!profileDialog} onClose={() => setProfileDialog(null)}>
        {profileDialog && (
          <div className="space-y-4 p-5">
            <h2 className="text-lg font-semibold">{profileDialog.mode === "new" ? "New profile" : "Rename profile"}</h2>
            <input
              autoFocus
              value={profileDialog.name}
              onChange={(e) => setProfileDialog({ ...profileDialog, name: e.target.value })}
              onKeyDown={(e) => e.key === "Enter" && saveProfile()}
              placeholder="e.g. Hunting, Photo mode, Online-safe"
              className="w-full rounded-md border border-line bg-panel-2 px-3 py-2 text-sm outline-none focus:border-accent"
            />
            {profileDialog.mode === "new" && (
              <label className="flex items-center gap-2 text-sm text-muted">
                <input type="checkbox" checked={profileDialog.copy} onChange={(e) => setProfileDialog({ ...profileDialog, copy: e.target.checked })} />
                Start with the mods that are enabled now
              </label>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setProfileDialog(null)}>
                Cancel
              </Button>
              <Button variant="primary" onClick={saveProfile} disabled={!profileDialog.name.trim()}>
                Save
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

function ModeButton({ active, onClick, icon, children }: { active: boolean; onClick: () => void; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <button onClick={onClick} className={clsx("flex items-center gap-1.5 rounded-md px-3 py-1 text-sm", active ? "bg-panel-2 font-medium text-fg" : "text-muted hover:text-fg")}>
      {icon}
      {children}
    </button>
  );
}

function MenuItem({ icon, children, onClick, danger }: { icon: React.ReactNode; children: React.ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button onClick={onClick} className={clsx("flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-line", danger ? "text-danger" : "text-fg")}>
      {icon}
      {children}
    </button>
  );
}
