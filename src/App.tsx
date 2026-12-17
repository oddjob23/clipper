import { useCallback, useEffect, useRef, useState } from "react";
import { Crosshair, Film, Music, Tv } from "lucide-react";
import { ClipVaultView } from "./components/ClipVaultView";
import { MusicSettingsView } from "./components/MusicSettingsView";
import { ObsOverlaysView } from "./components/ObsOverlaysView";
import { SniperChamberView } from "./components/SniperChamberView";
import { StatusTopBar } from "./components/StatusTopBar";
import {
  getDashboardState,
  isTauriRuntime,
  listClips,
  listMontages,
  listMusicTracks,
  runDemoMatchSimulation,
  subscribeToStudioEvents,
} from "./lib/bridge";
import type {
  ClipFilter,
  ClipRecord,
  DashboardState,
  MontageRecord,
  MusicTrack,
} from "./types/contracts";

type StudioTabId = "clips" | "chamber" | "obs" | "settings";

interface TabDef {
  id: StudioTabId;
  label: string;
}

const STUDIO_TABS: TabDef[] = [
  { id: "clips", label: "Clip Vault" },
  { id: "chamber", label: "Sniper Chamber" },
  { id: "obs", label: "OBS & Overlays" },
  { id: "settings", label: "Music & Mix" },
];

export function App() {
  const [activeTab, setActiveTab] = useState<StudioTabId>("clips");
  const [dashboard, setDashboard] = useState<DashboardState | null>(null);
  const [clips, setClips] = useState<ClipRecord[]>([]);
  const [allClipsForChamber, setAllClipsForChamber] = useState<ClipRecord[]>(
    []
  );
  const [montages, setMontages] = useState<MontageRecord[]>([]);
  const [musicTracks, setMusicTracks] = useState<MusicTrack[]>([]);
  const [clipFilter, setClipFilter] = useState<ClipFilter>({
    tag: null,
    enemy_champion: null,
    unused_only: false,
  });

  const [chamberClipIds, setChamberClipIds] = useState<string[]>([]);
  const [isSimulating, setIsSimulating] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const tabRefs = useRef<Record<StudioTabId, HTMLButtonElement | null>>({
    clips: null,
    chamber: null,
    obs: null,
    settings: null,
  });
  const toastTimerRef = useRef<number | null>(null);

  const notify = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
    }, 3600);
  }, []);

  const refreshDashboard = useCallback(async () => {
    const next = await getDashboardState();
    setDashboard(next);
  }, []);

  const refreshClips = useCallback(async () => {
    const [filtered, unfiltered] = await Promise.all([
      listClips(clipFilter),
      listClips({ tag: null, enemy_champion: null, unused_only: false }),
    ]);
    setClips(filtered);
    setAllClipsForChamber(unfiltered);
  }, [clipFilter]);

  const refreshMontages = useCallback(async () => {
    const list = await listMontages();
    setMontages(list);
  }, []);

  const refreshTracks = useCallback(async () => {
    const list = await listMusicTracks();
    setMusicTracks(list);
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      await Promise.all([
        refreshDashboard(),
        refreshClips(),
        refreshMontages(),
        refreshTracks(),
      ]);
      setLoadError(null);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Failed to load Clipper Studio."
      );
    }
  }, [refreshDashboard, refreshClips, refreshMontages, refreshTracks]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    void refreshClips();
  }, [refreshClips]);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;

    void subscribeToStudioEvents((eventName) => {
      if (!active) return;
      if (
        eventName === "dashboard:updated" ||
        eventName === "overlay:updated"
      ) {
        void refreshDashboard();
      } else if (
        eventName === "clip:created" ||
        eventName === "clip:updated"
      ) {
        void refreshClips();
        void refreshDashboard();
      } else if (eventName === "montage:rendered") {
        void refreshMontages();
        void refreshClips();
        void refreshDashboard();
      }
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      active = false;
      unlisten?.();
    };
  }, [refreshDashboard, refreshClips, refreshMontages]);

  const handleSimulateMatch = async () => {
    setIsSimulating(true);
    try {
      const result = await runDemoMatchSimulation();
      await Promise.all([refreshDashboard(), refreshClips()]);
      notify(
        `Simulated Jhin match (${result.match_id}): captured ${result.clips.length} highlight clip${result.clips.length === 1 ? "" : "s"}.`
      );
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Match simulation failed."
      );
    } finally {
      setIsSimulating(false);
    }
  };

  const handleAddToChamber = (clip: ClipRecord) => {
    setChamberClipIds((prev) => {
      if (prev.includes(clip.id)) {
        notify("Clip is already loaded in the Sniper Chamber.");
        return prev;
      }
      if (prev.length >= 4) {
        notify("Sniper Chamber is full (4/4). Remove a shot to swap.");
        return prev;
      }
      const next = [...prev, clip.id];
      const numerals = ["I", "II", "III", "IV"];
      notify(
        `Loaded vs ${clip.enemy_champion ?? "Enemy"} into Shot ${numerals[next.length - 1]}.`
      );
      return next;
    });
  };

  const handleAutoLoadChamber = () => {
    const candidates = [
      ...allClipsForChamber.filter(
        (c) => !c.used_in_short && c.tags.includes("curtain_call")
      ),
      ...allClipsForChamber.filter(
        (c) => !c.used_in_short && !c.tags.includes("curtain_call")
      ),
      ...allClipsForChamber.filter((c) => c.used_in_short),
    ];

    const picked: string[] = [...chamberClipIds];
    for (const c of candidates) {
      if (picked.length >= 4) break;
      if (!picked.includes(c.id)) {
        picked.push(c.id);
      }
    }
    if (picked.length === chamberClipIds.length) {
      notify("No additional clips available to load.");
      return;
    }
    setChamberClipIds(picked);
    notify(`Loaded ${picked.length}/4 shots into the Sniper Chamber.`);
  };

  const handleReorderChamber = (fromIdx: number, toIdx: number) => {
    setChamberClipIds((prev) => {
      if (toIdx < 0 || toIdx >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(fromIdx, 1);
      copy.splice(toIdx, 0, moved);
      return copy;
    });
  };

  const handleRemoveFromChamber = (clipId: string) => {
    setChamberClipIds((prev) => prev.filter((id) => id !== clipId));
  };

  const handleTabKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    idx: number
  ) => {
    let nextIdx: number | null = null;
    if (e.key === "ArrowRight") {
      nextIdx = (idx + 1) % STUDIO_TABS.length;
    } else if (e.key === "ArrowLeft") {
      nextIdx = (idx - 1 + STUDIO_TABS.length) % STUDIO_TABS.length;
    } else if (e.key === "Home") {
      nextIdx = 0;
    } else if (e.key === "End") {
      nextIdx = STUDIO_TABS.length - 1;
    }

    if (nextIdx !== null) {
      e.preventDefault();
      const targetTab = STUDIO_TABS[nextIdx];
      setActiveTab(targetTab.id);
      tabRefs.current[targetTab.id]?.focus();
    }
  };

  const chamberClips = chamberClipIds
    .map((id) => allClipsForChamber.find((c) => c.id === id))
    .filter((c): c is ClipRecord => Boolean(c));

  const renderTabIcon = (id: StudioTabId) => {
    switch (id) {
      case "clips":
        return <Film className="h-4 w-4" aria-hidden="true" />;
      case "chamber":
        return <Crosshair className="h-4 w-4" aria-hidden="true" />;
      case "obs":
        return <Tv className="h-4 w-4" aria-hidden="true" />;
      case "settings":
        return <Music className="h-4 w-4" aria-hidden="true" />;
    }
  };

  if (loadError) {
    return (
      <main className="mx-auto flex min-h-screen max-w-2xl items-center justify-center p-6">
        <div className="virtuoso-panel w-full rounded-[20px] p-6 text-center">
          <h1 className="text-lg font-semibold text-[#f3a6ae]">
            Unable to Load Clipper Studio
          </h1>
          <p className="mt-2 text-sm text-zinc-300">{loadError}</p>
          <button
            type="button"
            onClick={() => void refreshAll()}
            className="mt-4 inline-flex min-h-10 items-center justify-center rounded-xl bg-[#D4AF37] px-4 py-2 text-xs font-semibold text-[#08090D] active:scale-[0.96] transition-transform"
          >
            Retry Connection
          </button>
        </div>
      </main>
    );
  }

  if (!dashboard) {
    return (
      <main className="mx-auto flex min-h-screen max-w-2xl items-center justify-center p-6">
        <div className="virtuoso-panel flex items-center gap-3 rounded-[20px] px-6 py-5 text-sm text-zinc-300">
          <img
            src="/assets/virtuoso-crest.png"
            alt=""
            className="img-hairline h-8 w-8 rounded-lg object-cover"
          />
          <span>Initializing Clipper Virtuoso Studio…</span>
        </div>
      </main>
    );
  }

  const tabsNav = (
    <nav aria-label="Studio workspace navigation">
      <div
        role="tablist"
        aria-label="Studio workspace views"
        className="flex flex-nowrap items-center gap-1 overflow-x-auto"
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
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
              className={`studio-tab inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-semibold transition-colors ${
                isSelected
                  ? "text-[#D4AF37]"
                  : "text-zinc-400 hover:text-zinc-100"
              }`}
            >
              {renderTabIcon(tab.id)}
              <span>{tab.label}</span>
              {tab.id === "clips" && (
                <span className="tabular-nums rounded-md bg-white/8 px-1.5 py-0.5 text-[11px] text-zinc-300">
                  {dashboard.clips_count}
                </span>
              )}
              {tab.id === "chamber" && (
                <span
                  className={`tabular-nums rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${
                    chamberClipIds.length === 4
                      ? "bg-[#C83E4D]/25 text-[#f3a6ae]"
                      : "bg-white/8 text-zinc-300"
                  }`}
                >
                  {chamberClipIds.length}/4
                </span>
              )}
              {tab.id === "obs" && dashboard.overlay.obs_connected && (
                <span
                  className="h-1.5 w-1.5 rounded-full bg-emerald-400"
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );

  return (
    <div className="min-h-screen bg-[#08090D] text-zinc-100">
      {/* Unified Command Deck Header w/ Nano Banana Atmospheric Backdrop */}
      <header className="sticky top-0 z-20 overflow-hidden border-b border-white/8 bg-[#08090D]/92 backdrop-blur-md">
        <img
          src="/assets/stage-atmosphere.png"
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-35 mix-blend-screen"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-b from-transparent via-[#08090D]/40 to-[#08090D]/95"
        />
        <div className="relative mx-auto max-w-[1520px]">
          <StatusTopBar
            dashboard={dashboard}
            isSimulating={isSimulating}
            isPreviewMock={!isTauriRuntime()}
            onSimulateMatch={handleSimulateMatch}
            tabsSlot={tabsNav}
          />
        </div>
      </header>

      {/* Active Workspace Panel */}
      <main className="mx-auto max-w-[1520px] px-4 py-4 sm:px-6">
        <div
          role="tabpanel"
          id={`panel-${activeTab}`}
          aria-labelledby={`tab-${activeTab}`}
        >
          {activeTab === "clips" && (
            <ClipVaultView
              clips={clips}
              filter={clipFilter}
              chamberClipIds={chamberClipIds}
              onFilterChange={setClipFilter}
              onClipsUpdated={async () => {
                await Promise.all([refreshClips(), refreshDashboard()]);
              }}
              onAddToChamber={handleAddToChamber}
              onNotify={notify}
            />
          )}

          {activeTab === "chamber" && (
            <SniperChamberView
              chamberClips={chamberClips}
              availableClips={allClipsForChamber}
              nextPartNumber={dashboard.settings.next_sniper_part_number}
              musicTracks={musicTracks}
              montages={montages}
              onReorderChamber={handleReorderChamber}
              onRemoveFromChamber={handleRemoveFromChamber}
              onAddToChamber={handleAddToChamber}
              onAutoLoadChamber={handleAutoLoadChamber}
              onClearChamber={() => setChamberClipIds([])}
              onMontageBuilt={async () => {
                await Promise.all([
                  refreshMontages(),
                  refreshClips(),
                  refreshDashboard(),
                ]);
              }}
              onGoToVault={() => setActiveTab("clips")}
              onNotify={notify}
            />
          )}

          {activeTab === "obs" && (
            <ObsOverlaysView
              dashboard={dashboard}
              onRefreshDashboard={refreshDashboard}
              onNotify={notify}
            />
          )}

          {activeTab === "settings" && (
            <MusicSettingsView
              settings={dashboard.settings}
              musicTracks={musicTracks}
              onTracksUpdated={refreshTracks}
              onSettingsUpdated={refreshDashboard}
              onNotify={notify}
            />
          )}
        </div>
      </main>

      {/* Non-blocking live toast feedback */}
      <div
        aria-live="polite"
        aria-atomic="true"
        className="pointer-events-none fixed bottom-5 right-5 z-30 max-w-sm"
      >
        {toastMessage && (
          <div className="virtuoso-panel pointer-events-auto rounded-2xl border border-[#D4AF37]/35 px-4 py-3 text-xs font-medium text-zinc-100">
            {toastMessage}
          </div>
        )}
      </div>
    </div>
  );
}

export default App;
