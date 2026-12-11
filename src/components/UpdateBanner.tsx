import { relaunch } from "@tauri-apps/plugin-process";
import type { Update } from "@tauri-apps/plugin-updater";
import { check } from "@tauri-apps/plugin-updater";
import { ArrowUpCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { errText, useUi } from "../lib/store";

/** Checks GitHub Releases at startup (and every 6 hours) and offers a
 * one-click update. Installs are signature-checked by the updater plugin. */
export function UpdateBanner({ compact }: { compact?: boolean }) {
  const [update, setUpdate] = useState<Update | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const toast = useUi((s) => s.toast);

  useEffect(() => {
    const run = () =>
      check()
        .then((u) => setUpdate(u))
        .catch(() => {}); // offline or no release yet: stay quiet
    run();
    const t = setInterval(run, 6 * 60 * 60 * 1000);
    const onManual = () =>
      check()
        .then((u) => {
          setUpdate(u);
          toast(u ? `Version ${u.version} is available` : "You're on the latest version", "ok");
        })
        .catch((e) => toast(`Update check failed: ${errText(e)}`, "error"));
    window.addEventListener("check-for-updates", onManual);
    return () => {
      clearInterval(t);
      window.removeEventListener("check-for-updates", onManual);
    };
  }, [toast]);

  if (!update) return null;

  const install = async () => {
    let total = 0;
    let got = 0;
    setProgress(0);
    try {
      await update.downloadAndInstall((e) => {
        if (e.event === "Started") total = e.data.contentLength ?? 0;
        if (e.event === "Progress") {
          got += e.data.chunkLength;
          setProgress(total ? Math.round((got / total) * 100) : 50);
        }
      });
      await relaunch();
    } catch (e) {
      setProgress(null);
      toast(`Update failed: ${errText(e)}`, "error");
    }
  };

  if (compact)
    return (
      <button
        onClick={install}
        disabled={progress !== null}
        title={progress === null ? `Update to v${update.version} and restart` : `Installing update… ${progress}%`}
        className="mx-auto mb-2 rounded-md bg-accent/15 p-2 text-accent hover:bg-accent/25"
      >
        <ArrowUpCircle size={18} className={progress !== null ? "animate-pulse" : ""} />
      </button>
    );
  return (
    <div className="mx-3 mb-2 rounded-md border border-accent/40 bg-accent/10 p-2.5 text-xs">
      <div className="flex items-center gap-1.5 font-medium text-fg">
        <ArrowUpCircle size={14} className="text-accent" /> Update available: v{update.version}
      </div>
      {progress === null ? (
        <button onClick={install} className="mt-2 w-full rounded bg-accent py-1.5 font-semibold text-accent-fg hover:brightness-110">
          Update and restart
        </button>
      ) : (
        <div className="mt-2">
          <div className="h-1.5 overflow-hidden rounded-full bg-panel-2">
            <div className="h-full bg-accent transition-all" style={{ width: `${progress}%` }} />
          </div>
          <div className="mt-1 text-muted">Installing… the app restarts when done.</div>
        </div>
      )}
    </div>
  );
}
