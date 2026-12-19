import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Loader2, X } from "lucide-react";
import { AudioLibraryView } from "./components/AudioLibraryView";
import { ClipVaultView } from "./components/ClipVaultView";
import { ObsOverlaysView } from "./components/ObsOverlaysView";
import { SettingsView } from "./components/SettingsView";
import {
  STUDIO_TABS,
  SidebarNav,
  type StudioTabId,
} from "./components/SidebarNav";
import { SniperChamberView } from "./components/SniperChamberView";
import { StudioEditorView } from "./components/StudioEditorView";
import { TopCommandBar } from "./components/TopCommandBar";
import {
  formatClipHeading,
  getDashboardState,
  isTauriRuntime,
  listClips,
  listMontages,
  listMusicTracks,
  runDemoMatchSimulation,
  subscribeToStudioEvents,
} from "./lib/bridge";
import {
  checkForAppUpdate,
  getCurrentAppVersion,
  type AvailableAppUpdate,
} from "./lib/updater";
import type {
  ClipFilter,
  ClipRecord,
  DashboardState,
  MontageRecord,
  MusicTrack,
} from "./types/contracts";

interface SimulationProgressPayload {
  stage?: string;
  detail?: string;
  percent?: number;
}

export function App() {
  const [activeTab, setActiveTab] = useState<StudioTabId>("clips");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [importPanelOpen, setImportPanelOpen] = useState(false);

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
  const [editorSeedRequest, setEditorSeedRequest] = useState<{
    clip: ClipRecord;
    nonce: number;
  } | null>(null);
  const [editorTrackSeed, setEditorTrackSeed] = useState<{
    trackId: string;
    nonce: number;
  } | null>(null);
  const [isSimulating, setIsSimulating] = useState(false);
  const [simulationStage, setSimulationStage] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [appVersion, setAppVersion] = useState("0.1.0");
  const [availableUpdate, setAvailableUpdate] =
    useState<AvailableAppUpdate | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [isInstallingUpdate, setIsInstallingUpdate] = useState(false);
  const [updateProgressPct, setUpdateProgressPct] = useState<number | null>(
    null
  );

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
    void getCurrentAppVersion().then((v) => setAppVersion(v));
    void checkForAppUpdate()
      .then((found) => {
        if (found) {
          setAvailableUpdate(found);
          setUpdateDismissed(false);
        }
      })
      .catch(() => {
        // Silent background update check failure (offline or browser mode)
      });
  }, []);

  const handleManualCheckUpdates = useCallback(async () => {
    if (!isTauriRuntime()) {
      notify("Auto-updates run inside the Windows desktop app.");
      return;
    }
    setIsCheckingUpdate(true);
    try {
      const found = await checkForAppUpdate();
      if (found) {
        setAvailableUpdate(found);
        setUpdateDismissed(false);
        notify(`Clipper v${found.version} is ready to install.`);
      } else {
        setAvailableUpdate(null);
        notify(`Clipper v${appVersion} is up to date.`);
      }
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Failed to check for updates."
      );
    } finally {
      setIsCheckingUpdate(false);
    }
  }, [appVersion, notify]);

  const handleInstallUpdate = useCallback(async () => {
    if (!availableUpdate) return;
    setIsInstallingUpdate(true);
    setUpdateProgressPct(0);
    try {
      await availableUpdate.install((pct) => setUpdateProgressPct(pct));
    } catch (err) {
      setIsInstallingUpdate(false);
      notify(
        err instanceof Error ? err.message : "Failed to install update."
      );
    }
  }, [availableUpdate, notify]);

  useEffect(() => {
    void refreshClips();
  }, [refreshClips]);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;

    void subscribeToStudioEvents((eventName, payload) => {
      if (!active) return;
      if (eventName === "simulation:progress") {
        const progress = (payload ?? {}) as SimulationProgressPayload;
        if (progress.detail) {
          setSimulationStage(progress.detail);
        } else if (progress.stage) {
          setSimulationStage(progress.stage);
        }
      } else if (
        eventName === "dashboard:updated" ||
        eventName === "overlay:updated"
      ) {
        void refreshDashboard();
      } else if (
        eventName === "clip:created" ||
        eventName === "clip:updated" ||
        eventName === "clip:deleted"
      ) {
        void refreshClips();
        void refreshDashboard();
      } else if (eventName === "montage:rendered") {
        void refreshMontages();
        void refreshClips();
        void refreshDashboard();
      } else if (eventName === "tracks:updated") {
        void refreshTracks();
      } else if (
        eventName === "studio:notice" &&
        typeof payload === "string" &&
        payload.trim()
      ) {
        notify(payload);
      }
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      active = false;
      unlisten?.();
    };
  }, [refreshDashboard, refreshClips, refreshMontages, refreshTracks]);

  const handleSimulateMatch = async () => {
    setIsSimulating(true);
    setSimulationStage("Simulating match…");
    try {
      const result = await runDemoMatchSimulation();
      await Promise.all([refreshDashboard(), refreshClips()]);
      notify(
        `Simulated match (${result.match_id}): captured ${result.clips.length} highlight clip${result.clips.length === 1 ? "" : "s"}.`
      );
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Match simulation failed."
      );
    } finally {
      setIsSimulating(false);
      setSimulationStage(null);
    }
  };

  const handleOpenImportFromBar = () => {
    setActiveTab("clips");
    setImportPanelOpen(true);
  };

  const handleAddToChamber = (clip: ClipRecord) => {
    setChamberClipIds((prev) => {
      if (prev.includes(clip.id)) {
        notify("Clip is already loaded in the Montage Builder.");
        return prev;
      }
      if (prev.length >= 4) {
        notify("Montage timeline is full (4/4). Remove a slot to swap.");
        return prev;
      }
      const next = [...prev, clip.id];
      notify(`Added ${formatClipHeading(clip)} to Slot ${next.length}.`);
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
    notify(`Loaded ${picked.length}/4 clips into Montage Builder.`);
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

  const handleOpenInEditor = (clip: ClipRecord) => {
    setEditorSeedRequest({ clip, nonce: Date.now() });
    setActiveTab("editor");
    notify(`Loaded ${formatClipHeading(clip)} into Studio Editor.`);
  };

  const handleUseAudioInEditor = (track: MusicTrack) => {
    setEditorTrackSeed({ trackId: track.id, nonce: Date.now() });
    setActiveTab("editor");
    notify(`Loaded "${track.name}" on Editor A1 track.`);
  };

  const chamberClips = chamberClipIds
    .map((id) => allClipsForChamber.find((c) => c.id === id))
    .filter((c): c is ClipRecord => Boolean(c));

  if (loadError) {
    return (
      <main className="mx-auto flex min-h-screen max-w-xl items-center justify-center bg-canvas p-6">
        <div className="linear-card w-full p-6 text-center">
          <h1 className="text-[18px] font-semibold tracking-[-0.02em] text-ink">
            Unable to Load Clipper Studio
          </h1>
          <p className="mt-2 text-[13px] text-ink-subtle">{loadError}</p>
          <button
            type="button"
            onClick={() => void refreshAll()}
            className="button-primary mt-5"
          >
            Retry Connection
          </button>
        </div>
      </main>
    );
  }

  if (!dashboard) {
    return (
      <main className="mx-auto flex min-h-screen max-w-xl items-center justify-center bg-canvas p-6">
        <div className="linear-card flex items-center gap-3 px-5 py-4 text-[13px] text-ink-muted">
          <svg
            width="20"
            height="20"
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
            <circle cx="12" cy="12" r="3.25" fill="var(--color-primary)" />
          </svg>
          <span>Initializing Clipper Studio…</span>
        </div>
      </main>
    );
  }

  const activeTabDef =
    STUDIO_TABS.find((t) => t.id === activeTab) ?? STUDIO_TABS[0];

  const getItemCountLabel = () => {
    switch (activeTab) {
      case "clips":
        return `${dashboard.clips_count} clip${dashboard.clips_count === 1 ? "" : "s"} · ${activeTabDef.subtitle}`;
      case "editor":
        return activeTabDef.subtitle;
      case "audio":
        return `${musicTracks.length} track${musicTracks.length === 1 ? "" : "s"} · ${activeTabDef.subtitle}`;
      case "chamber":
        return `${chamberClips.length}/4 loaded · ${montages.length} rendered`;
      case "obs":
        return `${dashboard.overlay.obs_connected ? "OBS connected" : "OBS standby"} · ${dashboard.overlay_url}`;
      case "settings":
        return `Part #${dashboard.settings.next_sniper_part_number} · ${activeTabDef.subtitle}`;
    }
  };

  return (
    <div className="flex min-h-screen bg-canvas text-ink">
      <SidebarNav
        activeTab={activeTab}
        dashboard={dashboard}
        chamberCount={chamberClips.length}
        musicTracksCount={musicTracks.length}
        isPreviewMock={!isTauriRuntime()}
        mobileOpen={mobileNavOpen}
        onSelectTab={setActiveTab}
        onCloseMobile={() => setMobileNavOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <TopCommandBar
          activeTabDef={activeTabDef}
          itemCountLabel={getItemCountLabel()}
          isSimulating={isSimulating}
          simulationStage={simulationStage}
          onOpenMobileNav={() => setMobileNavOpen(true)}
          onOpenImport={handleOpenImportFromBar}
          onSimulateMatch={handleSimulateMatch}
        />

        <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-4 sm:px-6 sm:py-5">
          {availableUpdate && !updateDismissed && (
            <div
              role="status"
              className="linear-card-elevated mb-4 flex flex-wrap items-center justify-between gap-3 border-primary/50 px-4 py-2.5"
            >
              <div className="flex items-center gap-2.5 text-[12px]">
                <span
                  className="h-2 w-2 shrink-0 rounded-full bg-primary"
                  aria-hidden="true"
                />
                <span className="font-semibold text-ink">
                  Update v{availableUpdate.version} ready
                </span>
                <span className="hidden text-ink-subtle sm:inline">
                  Your library, clips, and OBS settings stay untouched.
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleInstallUpdate()}
                  disabled={isInstallingUpdate}
                  className="button-primary min-h-8 shrink-0 whitespace-nowrap px-3 py-1 text-[12px]"
                >
                  {isInstallingUpdate ? (
                    <>
                      <Loader2
                        className="h-3.5 w-3.5 shrink-0 animate-spin"
                        aria-hidden="true"
                      />
                      <span className="tabular-nums">
                        {updateProgressPct !== null
                          ? `Installing ${updateProgressPct}%`
                          : "Installing…"}
                      </span>
                    </>
                  ) : (
                    <>
                      <Download
                        className="h-3.5 w-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span>Install &amp; Restart</span>
                    </>
                  )}
                </button>

                {!isInstallingUpdate && (
                  <button
                    type="button"
                    onClick={() => setUpdateDismissed(true)}
                    aria-label="Dismiss update notification"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-hairline bg-surface-1 text-ink-subtle hover:border-hairline-strong hover:text-ink"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          )}

          {activeTab !== "editor" && (
            <div
              role="tabpanel"
              id={`panel-${activeTab}`}
              aria-labelledby={`tab-${activeTab}`}
            >
              {activeTab === "clips" && (
                <ClipVaultView
                  clips={clips}
                  musicTracks={musicTracks}
                  filter={clipFilter}
                  chamberClipIds={chamberClipIds}
                  importPanelOpen={importPanelOpen}
                  onSetImportPanelOpen={setImportPanelOpen}
                  onFilterChange={setClipFilter}
                  onClipsUpdated={async () => {
                    await Promise.all([refreshClips(), refreshDashboard()]);
                  }}
                  onAddToChamber={handleAddToChamber}
                  onOpenInEditor={handleOpenInEditor}
                  onNotify={notify}
                />
              )}

              {activeTab === "audio" && (
                <AudioLibraryView
                  musicTracks={musicTracks}
                  onTracksUpdated={refreshTracks}
                  onUseInEditor={handleUseAudioInEditor}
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
                  clips={allClipsForChamber}
                  onRefreshDashboard={refreshDashboard}
                  onNotify={notify}
                />
              )}

              {activeTab === "settings" && (
                <SettingsView
                  settings={dashboard.settings}
                  ffmpegEncoder={dashboard.ffmpeg_encoder}
                  appVersion={appVersion}
                  availableUpdateVersion={availableUpdate?.version ?? null}
                  isCheckingUpdate={isCheckingUpdate}
                  isInstallingUpdate={isInstallingUpdate}
                  updateProgressPct={updateProgressPct}
                  onCheckForUpdates={handleManualCheckUpdates}
                  onInstallUpdate={handleInstallUpdate}
                  onSettingsUpdated={refreshDashboard}
                  onNotify={notify}
                />
              )}
            </div>
          )}

          <div
            role="tabpanel"
            id="panel-editor"
            aria-labelledby="tab-editor"
            hidden={activeTab !== "editor"}
          >
            <StudioEditorView
              isActive={activeTab === "editor"}
              availableClips={allClipsForChamber}
              musicTracks={musicTracks}
              seedClipRequest={editorSeedRequest}
              seedTrackRequest={editorTrackSeed}
              defaultGameVolume={dashboard.settings.game_audio_volume}
              defaultMusicVolume={dashboard.settings.music_audio_volume}
              defaultWatermarkEnabled={dashboard.settings.watermark_enabled}
              onClipsUpdated={async () => {
                await Promise.all([refreshClips(), refreshDashboard()]);
              }}
              onNotify={notify}
              onGoToVault={() => setActiveTab("clips")}
            />
          </div>
        </main>
      </div>

      {/* Non-blocking live toast feedback */}
      <div
        aria-live="polite"
        aria-atomic="true"
        className="pointer-events-none fixed bottom-5 right-5 z-30 max-w-sm"
      >
        {toastMessage && (
          <div className="linear-card-elevated pointer-events-auto flex items-center gap-2.5 px-3.5 py-2.5 text-[12px] font-medium text-ink">
            <span
              className="h-2 w-2 shrink-0 rounded-full bg-primary"
              aria-hidden="true"
            />
            <span>{toastMessage}</span>
          </div>
        )}
      </div>
    </div>
  );
}

export default App;
