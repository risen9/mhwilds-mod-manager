import clsx from "clsx";
import { Download, Gamepad2, HeartPulse, LayoutDashboard, Library, PanelLeftClose, PanelLeftOpen, Play, Settings, ShieldOff, Store } from "lucide-react";
import type { ReactNode } from "react";
import { usePrefs } from "../lib/prefs";
import type { Page } from "../lib/store";
import { useUi } from "../lib/store";
import { UpdateBanner } from "./UpdateBanner";

function Item({ page, icon, label, badge }: { page: Page; icon: ReactNode; label: string; badge?: number }) {
  const { page: current, setPage } = useUi();
  const collapsed = usePrefs((s) => s.sidebarCollapsed);
  if (collapsed)
    return (
      <button
        onClick={() => setPage(page)}
        title={label}
        className={clsx(
          "relative flex w-full items-center justify-center rounded-md py-2.5 transition",
          current === page ? "bg-panel-2 text-accent" : "text-muted hover:bg-panel-2/60 hover:text-fg",
        )}
      >
        {icon}
        {!!badge && <span className="absolute top-1 right-2 h-2 w-2 rounded-full bg-accent" />}
      </button>
    );
  return (
    <button
      onClick={() => setPage(page)}
      className={clsx(
        "flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm transition",
        current === page ? "bg-panel-2 text-fg" : "text-muted hover:bg-panel-2/60 hover:text-fg",
      )}
    >
      <span className={clsx(current === page && "text-accent")}>{icon}</span>
      <span className="flex-1 text-left">{label}</span>
      {!!badge && <span className="rounded-full bg-accent px-1.5 text-[11px] font-semibold text-accent-fg">{badge}</span>}
    </button>
  );
}

export function Sidebar({ onLaunch, vanillaMode, pending, health }: { onLaunch: (vanilla: boolean) => void; vanillaMode: boolean; pending: number; health: number }) {
  const downloads = useUi((s) => s.downloads);
  const active = Object.values(downloads).filter((d) => ["queued", "downloading", "extracting", "choose"].includes(d.status)).length;
  const { sidebarCollapsed: collapsed, setSidebarCollapsed } = usePrefs();
  if (collapsed)
    return (
      <aside className="flex w-16 shrink-0 flex-col border-r border-line bg-panel">
        <button onClick={() => setSidebarCollapsed(false)} title="Expand sidebar" className="mx-auto my-4 flex h-8 w-8 items-center justify-center rounded-md bg-accent text-accent-fg">
          <Gamepad2 size={18} />
        </button>
        <nav className="flex flex-1 flex-col gap-1 px-2">
          <Item page="dashboard" icon={<LayoutDashboard size={18} />} label="Dashboard" />
          <Item page="downloads" icon={<Download size={18} />} label="Downloads" badge={active} />
          <div className="my-1 border-t border-line" />
          <Item page="library" icon={<Library size={18} />} label="My Mods" badge={pending} />
          <Item page="store" icon={<Store size={18} />} label="Mods Store" />
          <Item page="health" icon={<HeartPulse size={18} />} label="Health" badge={health} />
          <div className="mt-auto pb-2">
            <Item page="settings" icon={<Settings size={18} />} label="Settings" />
            <button onClick={() => setSidebarCollapsed(false)} title="Expand sidebar" className="flex w-full justify-center rounded-md py-2.5 text-muted hover:bg-panel-2/60 hover:text-fg">
              <PanelLeftOpen size={18} />
            </button>
          </div>
        </nav>
        <UpdateBanner compact />
        <div className="space-y-2 border-t border-line p-2">
          <button onClick={() => onLaunch(false)} title="Launch Modded" className="flex w-full justify-center rounded-md bg-accent py-2.5 text-accent-fg hover:brightness-110">
            <Play size={16} fill="currentColor" />
          </button>
          <button onClick={() => onLaunch(true)} title="Launch Vanilla" className="flex w-full justify-center rounded-md border border-line py-2 text-muted hover:bg-panel-2 hover:text-fg">
            <ShieldOff size={15} />
          </button>
        </div>
      </aside>
    );
  return (
    <aside className="flex w-56 shrink-0 flex-col border-r border-line bg-panel">
      <div className="flex items-center gap-2 px-4 py-4">
        <div className="flex h-8 w-8 items-center justify-center rounded-md bg-accent text-accent-fg">
          <Gamepad2 size={18} />
        </div>
        <div className="flex-1 leading-tight">
          <div className="text-sm font-semibold">Wilds Mod</div>
          <div className="text-xs text-muted">Manager</div>
        </div>
        <button onClick={() => setSidebarCollapsed(true)} title="Collapse sidebar" className="rounded p-1 text-muted hover:bg-panel-2 hover:text-fg">
          <PanelLeftClose size={16} />
        </button>
      </div>
      <nav className="flex flex-1 flex-col gap-4 px-2">
        <div className="space-y-0.5">
          <div className="px-3 pb-1 text-[11px] font-semibold tracking-wider text-muted uppercase">General</div>
          <Item page="dashboard" icon={<LayoutDashboard size={17} />} label="Dashboard" />
          <Item page="downloads" icon={<Download size={17} />} label="Downloads" badge={active} />
        </div>
        <div className="space-y-0.5">
          <div className="px-3 pb-1 text-[11px] font-semibold tracking-wider text-muted uppercase">Mods</div>
          <Item page="library" icon={<Library size={17} />} label="My Mods" badge={pending} />
          <Item page="store" icon={<Store size={17} />} label="Mods Store" />
          <Item page="health" icon={<HeartPulse size={17} />} label="Health" badge={health} />
        </div>
        <div className="mt-auto space-y-0.5 pb-2">
          <Item page="settings" icon={<Settings size={17} />} label="Settings" />
        </div>
      </nav>
      <UpdateBanner />
      <div className="space-y-2 border-t border-line p-3">
        <button
          onClick={() => onLaunch(false)}
          className="flex w-full items-center justify-center gap-2 rounded-md bg-accent px-3 py-2.5 text-sm font-semibold text-accent-fg hover:brightness-110"
        >
          <Play size={16} fill="currentColor" /> Launch Modded
        </button>
        <button
          onClick={() => onLaunch(true)}
          className="flex w-full items-center justify-center gap-2 rounded-md border border-line px-3 py-2 text-sm text-muted hover:bg-panel-2 hover:text-fg"
        >
          <ShieldOff size={15} /> Launch Vanilla
        </button>
        {vanillaMode && <div className="text-center text-[11px] text-muted">Mods are parked (vanilla)</div>}
      </div>
    </aside>
  );
}
