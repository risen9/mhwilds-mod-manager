import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { downloadMod } from "../lib/install";
import type { ModSummary } from "../lib/sources";
import { providers } from "../lib/sources";
import { errText, useUi } from "../lib/store";

/** A card's download button: looks up the mod's files and downloads all the
 * current ones. Picking components happens once they're in. */
export function QuickInstall({ mod, onClose }: { mod: ModSummary | null; onClose: () => void }) {
  const toast = useUi((s) => s.toast);
  const q = useQuery({
    queryKey: ["details", mod?.source, mod?.id],
    queryFn: () => providers[mod!.source].details(mod!.id),
    enabled: !!mod,
  });
  const d = q.data && mod && q.data.id === mod.id ? q.data : undefined;

  // The mod whose download was started, so a re-render can't start it twice.
  const started = useRef<ModSummary | null>(null);
  useEffect(() => {
    if (!mod) started.current = null;
    else if (d && started.current !== mod) {
      started.current = mod;
      downloadMod(d);
      onClose();
    }
  }, [mod, d]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (mod && q.error) {
      toast(errText(q.error), "error");
      onClose();
    }
  }, [mod, q.error]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
