import { openUrl } from "@tauri-apps/plugin-opener";
import { Check, Copy, ExternalLink } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ArmorPrepared, InstalledMod, Settings } from "../lib/api";
import { api } from "../lib/api";
import { MANGIE_PATREON, pickArmorTool } from "../lib/armorTool";
import { errText, useUi } from "../lib/store";
import { Button, Modal, Spinner } from "./ui";

/** Changes which armor one of Mangie's outfits replaces, by handing a copy of
 * it to the user's own copy of Mangie's tool and installing the result. */
export function ArmorModal({ mod, armor, settings, onClose, onChanged }: { mod: InstalledMod; armor: string; settings?: Settings; onClose: () => void; onChanged: () => void }) {
  const { toast } = useUi();
  const [prepared, setPrepared] = useState<ArmorPrepared | null>(null);
  const [running, setRunning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [copied, setCopied] = useState(false);
  /** The window is gone, or the result is already in: ignore the tool closing. */
  const over = useRef(false);
  const finishing = useRef(false);
  useEffect(() => {
    over.current = false;
    return () => {
      over.current = true;
    };
  }, []);

  const copyPath = (folder: string) =>
    navigator.clipboard.writeText(folder).then(
      () => setCopied(true),
      () => setCopied(false),
    );

  const finish = async (closed: boolean) => {
    if (over.current || finishing.current) return;
    finishing.current = true;
    setBusy(true);
    try {
      const r = await api.armorFinish();
      if (!r) {
        setProblem(closed ? "The tool was closed without changing the outfit." : "The tool hasn't changed the outfit yet. Press Apply Changes in it first.");
        return;
      }
      over.current = true;
      const { from, to, leftBehind } = r.changed;
      toast(`${mod.bundle || mod.name} now replaces ${to} instead of ${from}`, "ok");
      if (leftBehind.length) toast(`Not changed: ${leftBehind.join(", ")}. In Mangie's tool, pick the folder with Browse so it finds the optional parts too.`, "error");
      if (r.applyError) toast(r.applyError, "error");
      onChanged();
      onClose();
    } catch (e) {
      setProblem(errText(e));
    } finally {
      finishing.current = false;
      setBusy(false);
    }
  };

  const start = async () => {
    setProblem("");
    setBusy(true);
    try {
      const p = prepared ?? (await api.armorPrepare(mod.id));
      if (over.current) return void api.armorCancel();
      setPrepared(p);
      await copyPath(p.folder);
      setBusy(false);
      setRunning(true);
      await api.armorRun();
      await finish(true);
    } catch (e) {
      setProblem(errText(e));
    } finally {
      setBusy(false);
      setRunning(false);
    }
  };

  const close = () => {
    if (busy) return;
    over.current = true;
    api.armorCancel().catch(() => {});
    onClose();
  };

  const credit = (
    <button className="inline-flex items-center gap-1 text-accent underline" onClick={() => openUrl(MANGIE_PATREON)}>
      Mangie's Patreon <ExternalLink size={12} />
    </button>
  );

  return (
    <Modal open onClose={close}>
      <div className="space-y-4 p-5">
        <div className="pr-8">
          <h2 className="text-lg font-semibold">Change armor</h2>
          <p className="text-sm text-muted">
            {mod.bundle || mod.name} replaces <span className="text-fg">{armor}</span> now.
          </p>
        </div>

        {!settings?.armorToolPath ? (
          <>
            <p className="text-sm">
              This uses Mangie's own Armor Replacement Editor, which comes with the essential files on {credit}. It isn't part of this app, so you need your own copy.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={close}>
                Cancel
              </Button>
              <Button variant="primary" onClick={() => pickArmorTool().then((ok) => ok && onChanged(), (e) => toast(errText(e), "error"))}>
                I have it, choose the file…
              </Button>
            </div>
          </>
        ) : (
          <>
            <ol className="list-decimal space-y-2 pl-5 text-sm">
              <li>Open Mangie's tool with the button below. The outfit's folder is copied for you.</li>
              <li>
                In the tool, press <b>Browse</b>, paste into the folder box and confirm.
                {prepared && (
                  <span className="mt-1 flex items-center gap-2">
                    <code className="min-w-0 flex-1 truncate rounded bg-panel-2 px-2 py-1 text-xs" title={prepared.folder}>
                      {prepared.folder}
                    </code>
                    <Button className="!py-1 text-xs" onClick={() => copyPath(prepared.folder)}>
                      {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? "Copied" : "Copy"}
                    </Button>
                  </span>
                )}
              </li>
              <li>
                Choose the <b>Target Armor</b>, press <b>Apply Changes</b>, then close the tool. You can ignore its note about Fluffy Manager.
              </li>
            </ol>
            {prepared && prepared.parts.length > 0 && <p className="text-xs text-muted">Changed along with it: {prepared.parts.join(", ")}.</p>}
            <p className="text-xs text-muted">
              The result is added to My Mods as a new entry and takes over from the original, which stays installed but switched off. The tool is made by Mangie: {credit}
            </p>
            {problem && <p className="text-sm text-danger">{problem}</p>}
            <div className="flex items-center justify-end gap-2">
              {running && (
                <span className="mr-auto flex items-center gap-2 text-sm text-muted">
                  <Spinner /> Waiting for the tool…
                </span>
              )}
              <Button variant="ghost" disabled={busy} onClick={close}>
                Cancel
              </Button>
              {running ? (
                <Button variant="primary" disabled={busy} onClick={() => finish(false)}>
                  I've applied the change
                </Button>
              ) : (
                <Button variant="primary" disabled={busy} onClick={start}>
                  {busy ? "Working…" : prepared ? "Open the tool again" : "Open Mangie's tool"}
                </Button>
              )}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
