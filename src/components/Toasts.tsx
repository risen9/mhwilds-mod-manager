import clsx from "clsx";
import { useUi } from "../lib/store";

export function Toasts() {
  const { toasts, dismissToast } = useUi();
  return (
    <div className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-96 flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          onClick={() => dismissToast(t.id)}
          className={clsx(
            "selectable pointer-events-auto cursor-pointer rounded-lg border bg-panel px-4 py-3 text-sm shadow-xl",
            t.kind === "error" ? "border-danger/50" : t.kind === "ok" ? "border-ok/50" : "border-line",
          )}
        >
          {t.text}
        </div>
      ))}
    </div>
  );
}
