import { useQuery, useQueryClient } from "@tanstack/react-query";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { FileDown } from "lucide-react";
import { useEffect, useState } from "react";
import { ChoiceModal } from "./components/ChoiceModal";
import { Sidebar } from "./components/Sidebar";
import { Toasts } from "./components/Toasts";
import type { DownloadEvent } from "./lib/api";
import { api, applySummary } from "./lib/api";
import { installLocalFile, onDownloadEvent } from "./lib/install";
import { applyAccent, usePrefs } from "./lib/prefs";
import { errText, useUi } from "./lib/store";
import { DashboardPage } from "./pages/Dashboard";
import { DownloadsPage } from "./pages/Downloads";
import { HealthPage } from "./pages/Health";
import { LibraryPage } from "./pages/Library";
import { SettingsPage } from "./pages/Settings";
import { StorePage } from "./pages/Store";

export default function App() {
  const qc = useQueryClient();
  const { page, setPage, toast } = useUi();
  const [choice, setChoice] = useState<DownloadEvent | null>(null);
  const [dragging, setDragging] = useState(false);
  const accent = usePrefs((s) => s.accent);
  useEffect(() => applyAccent(accent), [accent]);

  // Drop archives or paks anywhere on the window to install them.
  useEffect(() => {
    const un = getCurrentWebview().onDragDropEvent(async (e) => {
      const p = e.payload;
      if (p.type === "enter") setDragging(p.paths.some((x) => /\.(zip|7z|rar|pak)$/i.test(x)));
      else if (p.type === "leave") setDragging(false);
      else if (p.type === "drop") {
        setDragging(false);
        const files = p.paths.filter((x) => /\.(zip|7z|rar|pak)$/i.test(x));
        if (!files.length) return toast("Drop a .zip, .7z, .rar or .pak file to install it.", "error");
        for (const f of files) await installLocalFile(f, setChoice);
        qc.invalidateQueries({ queryKey: ["library"] });
      }
    });
    return () => {
      un.then((f) => f());
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const settings = useQuery({ queryKey: ["settings"], queryFn: api.getSettings });
  const status = useQuery({ queryKey: ["status"], queryFn: api.gameStatus });
  const library = useQuery({ queryKey: ["library"], queryFn: api.getLibrary });

  // First run: find the game automatically.
  useEffect(() => {
    if (settings.data && !settings.data.gamePath) {
      api.detectGame().then((p) => {
        if (p) {
          qc.invalidateQueries();
          toast(`Found Monster Hunter Wilds at ${p}`, "ok");
        }
      });
    }
  }, [settings.data?.gamePath]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const drainLinks = async () => {
      const links = await api.takePendingLinks();
      for (const link of links) {
        // Never start a second copy of a file that's already downloading.
        const busy = Object.values(useUi.getState().downloads).some(
          (d) => d.provider === "nexus" && d.modId === link.modId && d.fileId === link.fileId && ["queued", "downloading", "extracting"].includes(d.status),
        );
        if (busy) continue;
        setPage("downloads");
        api.installFromNexus(link).catch((e) => toast(errText(e), "error"));
      }
    };
    const unsubs = [
      listen<DownloadEvent>("download", (e) => {
        onDownloadEvent(e.payload);
        if (e.payload.status === "installed") toast(`Installed ${e.payload.name}`, "ok");
        if (e.payload.status === "choose") setChoice(e.payload);
        if (e.payload.status === "error") toast(`${e.payload.name}: ${e.payload.error}`, "error");
      }),
      listen("library-changed", () => {
        qc.invalidateQueries({ queryKey: ["library"] });
        qc.invalidateQueries({ queryKey: ["status"] });
      }),
      listen("nxm-pending", drainLinks),
    ];
    drainLinks();
    return () => unsubs.forEach((u) => u.then((f) => f()));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Re-check the game folder now and then: REFramework writes its config and
  // faulty-file list while the game runs, and Steam may update the game.
  useEffect(() => {
    const t = setInterval(() => qc.invalidateQueries({ queryKey: ["status"] }), 60_000);
    const onFocus = () => {
      qc.invalidateQueries({ queryKey: ["status"] });
      qc.invalidateQueries({ queryKey: ["library"] });
    };
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", onFocus);
    };
  }, [qc]);

  const st = status.data;
  const healthIssues =
    (st?.valid && !st.reframework.installed ? 1 : 0) +
    (st?.reframework.faultyFiles.length && !st.reframework.faultyStale ? 1 : 0) +
    (library.data?.gameUpdated ? 1 : 0) +
    (library.data?.unmanaged.length ? 1 : 0);

  const launch = async (vanilla: boolean) => {
    try {
      const r = await api.launchGame(vanilla);
      qc.invalidateQueries({ queryKey: ["library"] });
      qc.invalidateQueries({ queryKey: ["status"] });
      toast(vanilla ? "Mods removed from the game folder. Launching Monster Hunter Wilds…" : `${applySummary(r)}. Launching Monster Hunter Wilds…`, "ok");
    } catch (e) {
      toast(errText(e), "error");
    }
  };

  return (
    <div className="flex h-full">
      <Sidebar
        onLaunch={launch}
        vanillaMode={!!library.data?.library.vanillaMode}
        pending={settings.data?.autoApply ? 0 : (library.data?.pending.add ?? 0) + (library.data?.pending.remove ?? 0)}
        health={healthIssues}
      />
      <main className="min-w-0 flex-1">
        {page === "dashboard" && <DashboardPage status={status.data} library={library.data} settings={settings.data} />}
        {page === "store" && <StorePage settings={settings.data} library={library.data} />}
        {page === "library" && <LibraryPage view={library.data} settings={settings.data} onChoose={setChoice} />}
        {page === "health" && <HealthPage status={status.data} view={library.data} settings={settings.data} />}
        {page === "downloads" && <DownloadsPage onChoose={setChoice} />}
        {page === "settings" && <SettingsPage settings={settings.data} />}
      </main>
      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-bg/80 backdrop-blur-sm">
          <div className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-accent px-16 py-12 text-center">
            <FileDown size={44} className="text-accent" />
            <div className="text-lg font-semibold">Drop to install</div>
            <div className="text-sm text-muted">.zip, .7z, .rar or .pak</div>
          </div>
        </div>
      )}
      <ChoiceModal download={choice} onDone={() => setChoice(null)} />
      <Toasts />
    </div>
  );
}
