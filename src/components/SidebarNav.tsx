import { useRef } from "react";
import { Film, Layers, Scissors, Sliders, Tv, X } from "lucide-react";
import type { DashboardState } from "../types/contracts";

export type StudioTabId = "clips" | "editor" | "chamber" | "obs" | "settings";

export interface StudioTabDef {
  id: StudioTabId;
  label: string;
  subtitle: string;
}

export const STUDIO_TABS: StudioTabDef[] = [
  { id: "clips", label: "Clips", subtitle: "9:16 trim & recovery vault" },
  {
    id: "editor",
    label: "Editor",
    subtitle: "Studio Editor · Multi-track NLE & GPU 9:16 export",
  },
  { id: "chamber", label: "Montages", subtitle: "4-slot rapid-cut builder" },
  {
    id: "obs",
    label: "OBS & Overlays",
    subtitle: "WebSocket & live browser source",
  },
  {
    id: "settings",
    label: "Audio & Settings",
    subtitle: "Track locker, mix & capture",
  },
];

interface SidebarNavProps {
  activeTab: StudioTabId;
  dashboard: DashboardState;
  chamberCount: number;
  isPreviewMock: boolean;
  mobileOpen: boolean;
  onSelectTab: (tab: StudioTabId) => void;
  onCloseMobile: () => void;
}

export function SidebarNav({
  activeTab,
  dashboard,
  chamberCount,
  isPreviewMock,
  mobileOpen,
  onSelectTab,
  onCloseMobile,
}: SidebarNavProps) {
  const tabRefs = useRef<Record<StudioTabId, HTMLButtonElement | null>>({
    clips: null,
    editor: null,
    chamber: null,
    obs: null,
    settings: null,
  });

  const { overlay, settings } = dashboard;

  const handleTabKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    idx: number
  ) => {
    let nextIdx: number | null = null;
    if (e.key === "ArrowDown" || e.key === "ArrowRight") {
      nextIdx = (idx + 1) % STUDIO_TABS.length;
    } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
      nextIdx = (idx - 1 + STUDIO_TABS.length) % STUDIO_TABS.length;
    } else if (e.key === "Home") {
      nextIdx = 0;
    } else if (e.key === "End") {
      nextIdx = STUDIO_TABS.length - 1;
    }

    if (nextIdx !== null) {
      e.preventDefault();
      const target = STUDIO_TABS[nextIdx];
      onSelectTab(target.id);
      tabRefs.current[target.id]?.focus();
    }
  };

  const renderIcon = (id: StudioTabId) => {
    switch (id) {
      case "clips":
        return <Film className="h-4 w-4 shrink-0" aria-hidden="true" />;
      case "editor":
        return <Scissors className="h-4 w-4 shrink-0" aria-hidden="true" />;
      case "chamber":
        return <Layers className="h-4 w-4 shrink-0" aria-hidden="true" />;
      case "obs":
        return <Tv className="h-4 w-4 shrink-0" aria-hidden="true" />;
      case "settings":
        return <Sliders className="h-4 w-4 shrink-0" aria-hidden="true" />;
    }
  };

  const railContent = (
    <div className="flex h-full flex-col justify-between bg-canvas p-3">
      <div className="space-y-4">
        {/* Brand Header */}
        <div className="flex items-center justify-between gap-2 px-1.5 pt-1">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-sm bg-surface-1 border border-hairline">
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
              >
                <polygon
                  points="12,2.5 21,8 21,16 12,21.5 3,16 3,8"
                  stroke="var(--color-primary)"
                  strokeWidth="1.75"
                  strokeLinejoin="round"
                />
                <circle
                  cx="12"
                  cy="12"
                  r="3.25"
                  fill="var(--color-primary)"
                />
              </svg>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-[14px] font-semibold tracking-[-0.02em] text-ink">
                  Clipper
                </span>
                <span className="rounded-xs border border-hairline bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-ink-subtle">
                  @jnrgames1
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="button-tertiary lg:hidden min-h-10 w-10 p-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <nav aria-label="Studio workspace navigation">
          <div
            role="tablist"
            aria-label="Studio workspace views"
            aria-orientation="vertical"
            className="space-y-1"
          >
            {STUDIO_TABS.map((tab, idx) => {
              const isSelected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabRefs.current[tab.id] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`tab-${tab.id}`}
                  aria-selected={isSelected}
                  aria-controls={`panel-${tab.id}`}
                  tabIndex={isSelected ? 0 : -1}
                  onClick={() => {
                    onSelectTab(tab.id);
                    onCloseMobile();
                  }}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  className={`relative flex min-h-10 w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-[13px] font-medium transition-colors active:scale-[0.98] ${
                    isSelected
                      ? "bg-surface-2 text-ink border border-hairline-strong"
                      : "border border-transparent text-ink-subtle hover:bg-surface-1 hover:text-ink-muted"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <span
                      className={
                        isSelected ? "text-primary" : "text-ink-tertiary"
                      }
                    >
                      {renderIcon(tab.id)}
                    </span>
                    <span className="truncate">{tab.label}</span>
                  </span>

                  {tab.id === "clips" && (
                    <span className="tabular-nums rounded-xs bg-surface-3 px-1.5 py-0.5 text-[11px] font-medium text-ink-muted">
                      {dashboard.clips_count}
                    </span>
                  )}

                  {tab.id === "editor" && (
                    <span className="rounded-xs bg-surface-3 px-1.5 py-0.5 text-[10px] font-medium text-ink-subtle">
                      NLE
                    </span>
                  )}

                  {tab.id === "chamber" && (
                    <span
                      className={`tabular-nums rounded-xs px-1.5 py-0.5 text-[11px] font-medium ${
                        chamberCount >= 4
                          ? "bg-surface-3 text-primary border border-hairline-strong"
                          : "bg-surface-3 text-ink-muted"
                      }`}
                    >
                      {chamberCount}/4
                    </span>
                  )}

                  {tab.id === "obs" && (
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        overlay.obs_connected
                          ? "bg-success"
                          : "bg-ink-tertiary/50"
                      }`}
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </div>
        </nav>
      </div>

      {/* Bottom Compact Telemetry Dock */}
      <div className="space-y-2.5">
        {isPreviewMock && (
          <div className="rounded-md border border-hairline bg-surface-1 px-2.5 py-1.5 text-[11px] text-ink-subtle">
            Browser preview mode
          </div>
        )}

        <div className="linear-card p-3 space-y-2.5">
          <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-[0.04em] text-ink-tertiary">
            <span>Telemetry</span>
            <span className="tabular-nums font-mono text-[10px] text-ink-subtle">
              {overlay.active_champion || "League"}
            </span>
          </div>

          <div className="space-y-1.5 text-[12px]">
            {/* Riot Live Client */}
            <div
              className="flex items-center justify-between gap-2"
              title={`Riot Live Client (${settings.riot_base_url})`}
            >
              <span className="flex items-center gap-2 text-ink-muted">
                <span
                  className={`h-2 w-2 rounded-full ${
                    overlay.riot_connected ? "bg-success" : "bg-ink-tertiary"
                  }`}
                  aria-hidden="true"
                />
                <span>Riot Client</span>
              </span>
              <span className="tabular-nums font-mono text-[11px] text-ink-subtle">
                :2999
              </span>
            </div>

            {/* OBS WebSocket */}
            <div
              className="flex items-center justify-between gap-2"
              title={`OBS WebSocket (ws://${settings.obs_host}:${settings.obs_port})`}
            >
              <span className="flex items-center gap-2 text-ink-muted">
                <span
                  className={`h-2 w-2 rounded-full ${
                    overlay.obs_connected ? "bg-success" : "bg-ink-tertiary"
                  }`}
                  aria-hidden="true"
                />
                <span>OBS Socket</span>
              </span>
              <span className="flex items-center gap-1.5">
                {overlay.obs_recording && (
                  <span className="rounded-xs bg-surface-3 border border-hairline-strong px-1 py-0.5 font-mono text-[10px] font-medium text-ink">
                    REC
                  </span>
                )}
                <span className="tabular-nums font-mono text-[11px] text-ink-subtle">
                  :{settings.obs_port}
                </span>
              </span>
            </div>
          </div>

          {/* Encoder & Session KDA */}
          <div className="border-t border-hairline pt-2 space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-ink-subtle">Encoder</span>
              <span
                className="max-w-[124px] truncate font-mono text-[11px] text-ink-muted"
                title={dashboard.ffmpeg_encoder}
              >
                {dashboard.ffmpeg_encoder}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-ink-subtle">Proxy</span>
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-ink-muted">
                <span
                  className="h-1.5 w-1.5 rounded-full bg-success"
                  aria-hidden="true"
                />
                <span>Low-CPU Ready</span>
              </span>
            </div>

            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-ink-subtle">Session</span>
              <span className="tabular-nums font-mono text-ink-muted">
                {overlay.current_kills}/{overlay.current_deaths}/
                {overlay.current_assists} · {overlay.session_wins}W-
                {overlay.session_losses}L
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Fixed Rail */}
      <aside className="hidden lg:block lg:w-[228px] lg:shrink-0 lg:border-r lg:border-hairline lg:bg-canvas">
        <div className="sticky top-0 h-screen overflow-y-auto">
          {railContent}
        </div>
      </aside>

      {/* Mobile / Tablet Slide-over Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-canvas/80 backdrop-blur-xs"
            aria-hidden="true"
            onClick={onCloseMobile}
          />
          <aside
            aria-label="Mobile navigation drawer"
            className="relative z-10 h-full w-[248px] border-r border-hairline bg-canvas"
          >
            {railContent}
          </aside>
        </div>
      )}
    </>
  );
}
