import type React from "react";
import { useEffect, useRef, useState } from "react";

/** How far the pointer moves before a press counts as a drag. */
const THRESHOLD = 4;
/** Distance from the scroll area's edge where dragging starts to scroll it. */
const EDGE = 48;

/**
 * Drag rows of a list to reorder them.
 *
 * Built on pointer events, not HTML5 drag and drop: on Windows, Tauri's own
 * file drop handler (which the app needs to install dropped archives) replaces
 * WebView2's, so dragover and drop never reach the page.
 *
 * `list` goes on the element whose children are the rows, `scroller` on the
 * scrolling element around it. `dropAt` is the gap the row would land in: 0 is
 * above the first row. `onMove` gets the row's new index.
 */
export function useDragReorder(ids: string[], onMove: (id: string, to: number) => void) {
  const list = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ id: string; dropAt: number } | null>(null);
  const stop = useRef<(() => void) | null>(null);
  // The list can change mid-drag (a download finishing), so the drop reads the current one.
  const latest = useRef({ ids, onMove });
  useEffect(() => {
    latest.current = { ids, onMove };
  });
  useEffect(() => () => stop.current?.(), []);

  const start = (e: React.PointerEvent, id: string) => {
    if (e.button !== 0 || !e.isPrimary || (e.target as Element).closest("button, input, a, label")) return;
    stop.current?.();
    const { pointerId, clientX: x0, clientY: y0 } = e;
    let y = y0;
    let active = false;
    let frame = 0;

    const gap = () => {
      const rows = [...(list.current?.children ?? [])];
      const i = rows.findIndex((r) => {
        const b = r.getBoundingClientRect();
        return y < b.top + b.height / 2;
      });
      return i < 0 ? rows.length : i;
    };
    const tick = () => {
      const s = scroller.current;
      if (s) {
        const b = s.getBoundingClientRect();
        const over = y < b.top + EDGE ? y - b.top - EDGE : y > b.bottom - EDGE ? y - b.bottom + EDGE : 0;
        if (over) s.scrollTop += Math.max(-EDGE, Math.min(EDGE, over)) / 3;
      }
      const dropAt = gap();
      setDrag((d) => (d?.id === id && d.dropAt === dropAt ? d : { id, dropAt }));
      frame = requestAnimationFrame(tick);
    };
    const end = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key);
      window.removeEventListener("blur", end);
      document.body.style.cursor = "";
      stop.current = null;
      setDrag(null);
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      y = ev.clientY;
      if (active || Math.hypot(ev.clientX - x0, y - y0) < THRESHOLD) return;
      active = true;
      document.body.style.cursor = "grabbing";
      tick();
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      y = ev.clientY;
      const dropAt = gap();
      end();
      if (!active) return;
      const from = latest.current.ids.indexOf(id);
      const to = dropAt > from ? dropAt - 1 : dropAt;
      if (from >= 0 && to !== from) latest.current.onMove(id, to);
    };
    const cancel = (ev: PointerEvent) => {
      if (ev.pointerId === pointerId) end();
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") end();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key);
    window.addEventListener("blur", end);
    stop.current = end;
  };

  return { list, scroller, dragId: drag?.id ?? null, dropAt: drag?.dropAt ?? null, start };
}
