import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { installFiles } from "../lib/install";
import type { ModSummary } from "../lib/sources";
import { providers } from "../lib/sources";
import { errText, useUi } from "../lib/store";
import { FileList } from "./FileList";
import { Modal, Spinner } from "./ui";

/** Opened by a card's download button. A mod with one current file installs
 * straight away; otherwise the user picks files or variants. */
export function QuickInstall({ mod, installed, onClose }: { mod: ModSummary | null; installed: Set<string>; onClose: () => void }) {
  const toast = useUi((s) => s.toast);
  const q = useQuery({
    queryKey: ["details", mod?.source, mod?.id],
    queryFn: () => providers[mod!.source].details(mod!.id),
    enabled: !!mod,
  });
  const d = q.data && mod && q.data.id === mod.id ? q.data : undefined;
  const current = d?.files.filter((f) => !f.archived) ?? [];
  const direct = !!d && current.length === 1;

  const done = useRef<string | null>(null);
  useEffect(() => {
    const k = d ? `${d.source}:${d.id}` : null;
    if (direct && d && done.current !== k) {
      done.current = k;
      installFiles(d, current);
      onClose();
    }
  }, [direct, d]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (q.error) {
      toast(errText(q.error), "error");
      onClose();
    }
  }, [q.error]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!mod || direct) return null;
  return (
    <Modal open onClose={onClose}>
      <div className="flex max-h-[80vh] flex-col p-5">
        <h2 className="text-lg font-semibold">Choose files to install</h2>
        <p className="mt-1 mb-4 truncate text-sm text-muted">{mod.name}</p>
        {!d ? (
          <div className="flex justify-center py-8">
            <Spinner />
          </div>
        ) : (
          <FileList
            mod={d}
            installed={installed}
            onInstall={(files) => {
              installFiles(d, files);
              onClose();
            }}
          />
        )}
      </div>
    </Modal>
  );
}
