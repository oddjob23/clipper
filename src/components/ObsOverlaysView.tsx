import { useEffect, useRef, useState } from "react";
import {
  ArrowRightLeft,
  Check,
  ChevronDown,
  Copy,
  Eye,
  EyeOff,
  Film,
  Flame,
  History,
  Layers,
  ListVideo,
  Loader2,
  Palette,
  Play,
  Plug,
  Radio,
  RefreshCw,
  Save,
  Shield,
  Sparkles,
  Tv,
  X,
} from "lucide-react";
import {
  OVERLAY_SKIN_THEMES,
  connectObs,
  dismissInstantReplay,
  formatClipHeading,
  generateStreamChapters,
  injectObsOverlay,
  isTauriRuntime,
  listObsScenes,
  replayFlightRecording,
  setObsOverlayVisible,
  setOverlayPreviewMode,
  setOverlayTheme,
  triggerInstantReplay,
  triggerSceneCut,
  triggerTestOverlayAlert,
  updateSettings,
} from "../lib/bridge";
import { copyToClipboard } from "../lib/format";
import type {
  AppSettings,
  ClipRecord,
  DashboardState,
  ObsStatus,
  OverlaySkinTheme,
  OverlayTransition,
  StreamChaptersResult,
} from "../types/contracts";

interface ObsOverlaysViewProps {
  dashboard: DashboardState;
  clips: ClipRecord[];
  onRefreshDashboard: () => Promise<void>;
  onNotify: (message: string) => void;
}

export function ObsOverlaysView({
  dashboard,
  clips,
  onRefreshDashboard,
  onNotify,
}: ObsOverlaysViewProps) {
  const { settings, overlay } = dashboard;

  const [obsHost, setObsHost] = useState(settings.obs_host);
  const [obsPort, setObsPort] = useState(settings.obs_port);
  const [obsPassword, setObsPassword] = useState(settings.obs_password ?? "");
  const [showObsPassword, setShowObsPassword] = useState(false);
  const [useSourceRecord, setUseSourceRecord] = useState(
    settings.use_source_record
  );
  const [sourceRecordFilterName, setSourceRecordFilterName] = useState(
    settings.source_record_filter_name ?? "Source Record"
  );
  const [targetScene, setTargetScene] = useState("");
  const [autoSwitchScenes, setAutoSwitchScenes] = useState(
    settings.auto_switch_scenes
  );
  const [gameSceneName, setGameSceneName] = useState(
    settings.game_scene_name ?? "League Gameplay"
  );
  const [lobbySceneName, setLobbySceneName] = useState(
    settings.lobby_scene_name ?? "Client / Lobby"
  );
  const [obsScenes, setObsScenes] = useState<string[]>([]);
  const [isLoadingScenes, setIsLoadingScenes] = useState(false);
  const [isSavingScenes, setIsSavingScenes] = useState(false);
  const [isCuttingScene, setIsCuttingScene] = useState(false);
  const [activeStinger, setActiveStinger] =
    useState<OverlayTransition | null>(null);
  const stingerTimerRef = useRef<number | null>(null);
  const [replayClipId, setReplayClipId] = useState<string>("");
  const [isTriggeringReplay, setIsTriggeringReplay] = useState(false);
  const [vodOffsetInput, setVodOffsetInput] = useState("0");
  const [chaptersResult, setChaptersResult] =
    useState<StreamChaptersResult | null>(null);
  const [isGeneratingChapters, setIsGeneratingChapters] = useState(false);
  const [copiedChapters, setCopiedChapters] = useState(false);

  const effectiveReplayClipId =
    replayClipId && clips.some((c) => c.id === replayClipId)
      ? replayClipId
      : clips[0]?.id ?? "";

  const [flightPath, setFlightPath] = useState(
    dashboard.last_flight_log_path ?? ""
  );

  const [obsStatus, setObsStatus] = useState<ObsStatus | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isInjecting, setIsInjecting] = useState(false);
  const [isReplaying, setIsReplaying] = useState(false);
  const [isSettingTheme, setIsSettingTheme] = useState(false);
  const [iframeKey, setIframeKey] = useState(0);

  const handleTriggerInstantReplay = async () => {
    setIsTriggeringReplay(true);
    try {
      const updated = await triggerInstantReplay(
        effectiveReplayClipId || null
      );
      await onRefreshDashboard();
      setIframeKey((k) => k + 1);
      onNotify(
        updated.instant_replay
          ? `Instant Replay live: ${updated.instant_replay.headline}`
          : "Triggered Instant Replay PiP."
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to trigger Instant Replay."
      );
    } finally {
      setIsTriggeringReplay(false);
    }
  };

  const handleDismissInstantReplay = async () => {
    setIsTriggeringReplay(true);
    try {
      await dismissInstantReplay();
      await onRefreshDashboard();
      setIframeKey((k) => k + 1);
      onNotify("Dismissed Instant Replay PiP.");
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to dismiss Instant Replay."
      );
    } finally {
      setIsTriggeringReplay(false);
    }
  };

  const handleGenerateStreamChapters = async () => {
    setIsGeneratingChapters(true);
    try {
      const parsedOffset = Math.max(0, Number(vodOffsetInput) || 0);
      const result = await generateStreamChapters(
        flightPath.trim() || null,
        parsedOffset
      );
      setChaptersResult(result);
      onNotify(
        `Generated ${result.chapters.length} YouTube chapters (${result.total_matches} match, ${result.total_highlights} highlights).`
      );
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : "Failed to generate stream chapters."
      );
    } finally {
      setIsGeneratingChapters(false);
    }
  };

  const handleCopyStreamChapters = async () => {
    if (!chaptersResult?.youtube_text) return;
    const ok = await copyToClipboard(chaptersResult.youtube_text);
    if (ok) {
      setCopiedChapters(true);
      onNotify("Copied YouTube chapters to clipboard.");
      window.setTimeout(() => setCopiedChapters(false), 1800);
    }
  };
  const previewStageRef = useRef<HTMLDivElement | null>(null);
  const [previewScale, setPreviewScale] = useState(0.5);

  useEffect(() => {
    const el = previewStageRef.current;
    if (!el) return;
    const updateScale = () => {
      const w = el.clientWidth;
      if (w > 0) {
        setPreviewScale(w / 1280);
      }
    };
    updateScale();
    const ro = new ResizeObserver(updateScale);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    setObsHost(settings.obs_host);
    setObsPort(settings.obs_port);
    setObsPassword(settings.obs_password ?? "");
    setUseSourceRecord(settings.use_source_record);
    setSourceRecordFilterName(
      settings.source_record_filter_name ?? "Source Record"
    );
    setAutoSwitchScenes(settings.auto_switch_scenes);
    setGameSceneName(settings.game_scene_name ?? "League Gameplay");
    setLobbySceneName(settings.lobby_scene_name ?? "Client / Lobby");
  }, [settings]);

  useEffect(() => {
    void listObsScenes()
      .then((scenes) => setObsScenes(scenes))
      .catch(() => {
        // Non-fatal initial scene list fallback
      });
  }, []);

  useEffect(() => {
    return () => {
      if (stingerTimerRef.current) {
        window.clearTimeout(stingerTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (dashboard.last_flight_log_path && !flightPath) {
      setFlightPath(dashboard.last_flight_log_path);
    }
  }, [dashboard.last_flight_log_path, flightPath]);

  const persistObsSettings = async (
    overrides?: Partial<AppSettings>
  ): Promise<AppSettings> => {
    const next: AppSettings = {
      ...settings,
      obs_host: obsHost.trim() || "127.0.0.1",
      obs_port: Number(obsPort) || 4455,
      obs_password: obsPassword.trim() ? obsPassword : null,
      use_source_record: useSourceRecord,
      source_record_filter_name: sourceRecordFilterName.trim() || null,
      auto_switch_scenes: autoSwitchScenes,
      game_scene_name: gameSceneName.trim() || null,
      lobby_scene_name: lobbySceneName.trim() || null,
      ...overrides,
    };
    await updateSettings(next);
    return next;
  };

  const handleRefreshScenes = async () => {
    setIsLoadingScenes(true);
    try {
      const scenes = await listObsScenes();
      setObsScenes(scenes);
      onNotify(`Loaded ${scenes.length} OBS scene${scenes.length === 1 ? "" : "s"}.`);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to list OBS scenes."
      );
    } finally {
      setIsLoadingScenes(false);
    }
  };

  const handleToggleAutoSwitchScenes = async (checked: boolean) => {
    setAutoSwitchScenes(checked);
    try {
      await persistObsSettings({ auto_switch_scenes: checked });
      await onRefreshDashboard();
      onNotify(
        checked
          ? "Auto-switch OBS scenes (Game <-> Client) enabled."
          : "Auto-switch OBS scenes disabled."
      );
    } catch (err) {
      setAutoSwitchScenes(!checked);
      onNotify(
        err instanceof Error ? err.message : "Failed to update scene switch setting."
      );
    }
  };

  const handleSaveSceneMapping = async () => {
    setIsSavingScenes(true);
    try {
      await persistObsSettings();
      await onRefreshDashboard();
      onNotify("Saved OBS scene mapping & last-skin stinger preferences.");
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to save scene mapping."
      );
    } finally {
      setIsSavingScenes(false);
    }
  };

  const handleTriggerSceneCut = async (targetMode: "to_game" | "to_lobby") => {
    setIsCuttingScene(true);
    try {
      const nextOverlay = await triggerSceneCut(targetMode);
      await onRefreshDashboard();
      const stinger: OverlayTransition = nextOverlay.transition_stinger ?? {
        id: `stinger-${Date.now()}`,
        kind: targetMode,
        headline:
          targetMode === "to_game" ? "The stage is set." : "Curtain call.",
        subline:
          targetMode === "to_game"
            ? nextOverlay.active_skin_name ?? "League Gameplay"
            : nextOverlay.last_played_skin_name ?? "Client / Lobby",
        theme:
          targetMode === "to_game"
            ? nextOverlay.overlay_theme
            : nextOverlay.last_played_skin_theme,
      };
      setActiveStinger(stinger);
      if (stingerTimerRef.current) {
        window.clearTimeout(stingerTimerRef.current);
      }
      stingerTimerRef.current = window.setTimeout(() => {
        setActiveStinger(null);
      }, 2400);
      onNotify(
        targetMode === "to_game"
          ? `Cut to Game (${gameSceneName || "League Gameplay"}) with Skin Stinger.`
          : `Cut to Lobby (${lobbySceneName || "Client / Lobby"}) with Last-Skin Stinger.`
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to trigger scene stinger."
      );
    } finally {
      setIsCuttingScene(false);
    }
  };

  const handleConnectObs = async () => {
    setIsConnecting(true);
    try {
      await persistObsSettings();
      const status = await connectObs();
      setObsStatus(status);
      await onRefreshDashboard();
      onNotify(status.message || "OBS WebSocket connection updated.");
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to connect to OBS."
      );
    } finally {
      setIsConnecting(false);
    }
  };

  const handleInjectOverlay = async () => {
    setIsInjecting(true);
    try {
      await persistObsSettings();
      const status = await injectObsOverlay(targetScene.trim() || null);
      setObsStatus(status);
      await onRefreshDashboard();
      onNotify(
        status.message || "Injected Clipper Browser Source into OBS scene."
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to inject OBS overlay."
      );
    } finally {
      setIsInjecting(false);
    }
  };

  const handleTriggerFourAlert = async () => {
    try {
      await triggerTestOverlayAlert(
        "four",
        "In carnage, I bloom.",
        "Quartet Execution"
      );
      await onRefreshDashboard();
      onNotify('Triggered "In carnage, I bloom." overlay alert.');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to trigger overlay alert."
      );
    }
  };

  const handleTriggerClutchAlert = async () => {
    try {
      await triggerTestOverlayAlert(
        "clutch",
        "Art requires a certain cruelty.",
        "14% HP 1v1 Outplay"
      );
      await onRefreshDashboard();
      onNotify('Triggered "Art requires a certain cruelty." overlay alert.');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to trigger clutch alert."
      );
    }
  };

  const [isTogglingObsVisibility, setIsTogglingObsVisibility] = useState(false);
  const [obsSourceVisible, setObsSourceVisible] = useState(true);

  const handleToggleObsOverlayVisible = async () => {
    setIsTogglingObsVisibility(true);
    const nextVisible = !obsSourceVisible;
    try {
      const status = await setObsOverlayVisible(nextVisible);
      setObsSourceVisible(nextVisible);
      await onRefreshDashboard();
      onNotify(status.message);
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : "Failed toggling OBS overlay source."
      );
    } finally {
      setIsTogglingObsVisibility(false);
    }
  };

  const handleToggleMatchMode = async () => {
    try {
      const nextActive = !overlay.in_active_match;
      await setOverlayPreviewMode(
        nextActive,
        overlay.show_minimap_cover,
        overlay.show_hud_pill,
        overlay.show_queue_reel
      );
      await onRefreshDashboard();
      onNotify(
        nextActive
          ? "Overlay switched to Active Match HUD."
          : "Overlay switched to Queue Shorts Reel."
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to switch overlay mode."
      );
    }
  };

  const handleToggleMinimapCover = async () => {
    try {
      const nextCover = !overlay.show_minimap_cover;
      await setOverlayPreviewMode(
        overlay.in_active_match,
        nextCover,
        overlay.show_hud_pill,
        overlay.show_queue_reel
      );
      await onRefreshDashboard();
      onNotify(nextCover ? "Minimap shield enabled." : "Minimap shield hidden.");
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to toggle minimap shield."
      );
    }
  };

  const handleToggleHudPill = async () => {
    try {
      const nextHud = !(overlay.show_hud_pill ?? true);
      await setOverlayPreviewMode(
        overlay.in_active_match,
        overlay.show_minimap_cover,
        nextHud,
        overlay.show_queue_reel
      );
      await onRefreshDashboard();
      onNotify(nextHud ? "HUD Banner enabled." : "HUD Banner hidden.");
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to toggle HUD banner."
      );
    }
  };

  const handleToggleQueueReel = async () => {
    try {
      const nextReel = !(overlay.show_queue_reel ?? true);
      await setOverlayPreviewMode(
        overlay.in_active_match,
        overlay.show_minimap_cover,
        overlay.show_hud_pill,
        nextReel
      );
      await onRefreshDashboard();
      onNotify(nextReel ? "Queue Reel enabled." : "Queue Reel hidden.");
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to toggle Queue Reel."
      );
    }
  };

  const handleSelectOverlayTheme = async (
    theme: OverlaySkinTheme,
    label: string
  ) => {
    setIsSettingTheme(true);
    try {
      await setOverlayTheme(theme);
      await onRefreshDashboard();
      onNotify(`Overlay theme switched to ${label}.`);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to update overlay theme."
      );
    } finally {
      setIsSettingTheme(false);
    }
  };

  const handleReplayFlight = async (e: React.FormEvent) => {
    e.preventDefault();
    const path = flightPath.trim();
    if (!path) {
      onNotify("Enter a Flight Recorder .jsonl file path to replay.");
      return;
    }
    setIsReplaying(true);
    try {
      await replayFlightRecording(path);
      await onRefreshDashboard();
      onNotify(`Replayed flight recording: ${path.split(/[/\\]/).pop() ?? path}`);
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : "Failed to replay flight recording."
      );
    } finally {
      setIsReplaying(false);
    }
  };

  return (
    <section className="space-y-4">
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Left: OBS Connection + Source Record + Flight Replay */}
        <div className="space-y-4 xl:col-span-5">
          <div className="linear-card p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-[14px] font-semibold tracking-[-0.01em] text-ink">
                <Plug className="h-4 w-4 text-ink-subtle" aria-hidden="true" />
                <span>OBS WebSocket &amp; Source Record</span>
              </h2>
              <span className="status-badge">
                <span
                  className={`h-2 w-2 rounded-full ${
                    overlay.obs_connected ? "bg-success" : "bg-ink-tertiary"
                  }`}
                  aria-hidden="true"
                />
                <span>
                  {overlay.obs_connected ? "Connected" : "Disconnected"}
                </span>
              </span>
            </div>

            <div className="mt-4 space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="obs-host-input"
                    className="block text-[12px] font-medium text-ink-muted"
                  >
                    OBS Host
                  </label>
                  <input
                    id="obs-host-input"
                    type="text"
                    value={obsHost}
                    onChange={(e) => setObsHost(e.target.value)}
                    className="text-input mt-1.5 font-mono text-[12px]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="obs-port-input"
                    className="block text-[12px] font-medium text-ink-muted"
                  >
                    Port
                  </label>
                  <input
                    id="obs-port-input"
                    type="number"
                    value={obsPort}
                    onChange={(e) => setObsPort(Number(e.target.value))}
                    className="text-input tabular-nums mt-1.5 font-mono text-[12px]"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="obs-password-input"
                  className="block text-[12px] font-medium text-ink-muted"
                >
                  WebSocket Password
                </label>
                <div className="mt-1.5 flex items-center gap-2">
                  <input
                    id="obs-password-input"
                    type={showObsPassword ? "text" : "password"}
                    value={obsPassword}
                    onChange={(e) => setObsPassword(e.target.value)}
                    placeholder="From OBS Tools → WebSocket Server Settings"
                    className="text-input flex-1 text-[12px]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowObsPassword((prev) => !prev)}
                    aria-label={
                      showObsPassword
                        ? "Hide OBS WebSocket password"
                        : "Show OBS WebSocket password"
                    }
                    className="button-secondary min-h-9 shrink-0 whitespace-nowrap px-2.5 text-[12px]"
                  >
                    {showObsPassword ? (
                      <EyeOff
                        className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
                        aria-hidden="true"
                      />
                    ) : (
                      <Eye
                        className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
                        aria-hidden="true"
                      />
                    )}
                    <span>{showObsPassword ? "Hide" : "Show"}</span>
                  </button>
                </div>
              </div>
            </div>

            {obsStatus && (
              <div className="mt-3 rounded-md border border-hairline bg-surface-2 p-3 text-[12px] text-ink-muted">
                <p className="font-medium text-ink">{obsStatus.message}</p>
                {obsStatus.current_scene && (
                  <p className="mt-0.5 text-[11px] text-ink-subtle">
                    Active Scene: {obsStatus.current_scene}
                  </p>
                )}
              </div>
            )}

            <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
              <button
                type="button"
                onClick={handleConnectObs}
                disabled={isConnecting}
                className="button-secondary flex-1 shrink-0 whitespace-nowrap"
              >
                {isConnecting ? (
                  <Loader2
                    className="h-3.5 w-3.5 shrink-0 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <Radio className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>Connect OBS</span>
              </button>

              <button
                type="button"
                onClick={handleInjectOverlay}
                disabled={isInjecting}
                className="button-primary flex-1 shrink-0 whitespace-nowrap"
              >
                {isInjecting ? (
                  <Loader2
                    className="h-3.5 w-3.5 shrink-0 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>Inject Overlay</span>
              </button>

              <button
                type="button"
                onClick={handleToggleObsOverlayVisible}
                disabled={isTogglingObsVisibility}
                className="button-secondary shrink-0 whitespace-nowrap"
              >
                {obsSourceVisible ? (
                  <EyeOff
                    className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
                    aria-hidden="true"
                  />
                ) : (
                  <Eye
                    className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
                    aria-hidden="true"
                  />
                )}
                <span>{obsSourceVisible ? "Hide in OBS" : "Show in OBS"}</span>
              </button>
            </div>
          </div>

          {/* OBS Scene Cuts & Last-Skin Stinger */}
          <div className="linear-card space-y-3.5 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-[14px] font-semibold tracking-[-0.01em] text-ink">
                <ArrowRightLeft
                  className="h-4 w-4 shrink-0 text-ink-subtle"
                  aria-hidden="true"
                />
                <span>Scene Cuts &amp; Skin Stinger</span>
              </h2>

              <button
                type="button"
                onClick={handleRefreshScenes}
                disabled={isLoadingScenes}
                className="button-secondary min-h-8 shrink-0 whitespace-nowrap px-2.5 py-1 text-[11px]"
              >
                {isLoadingScenes ? (
                  <Loader2
                    className="h-3 w-3 shrink-0 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <RefreshCw className="h-3 w-3 shrink-0" aria-hidden="true" />
                )}
                <span>Refresh Scenes</span>
              </button>
            </div>

            <label className="linear-card-elevated flex min-h-10 cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-[12px] font-medium text-ink">
              <span>Auto-Switch Scenes (Game &lt;-&gt; Lobby)</span>
              <input
                type="checkbox"
                checked={autoSwitchScenes}
                onChange={(e) =>
                  void handleToggleAutoSwitchScenes(e.target.checked)
                }
                className="h-4 w-4 shrink-0 accent-primary"
              />
            </label>

            <datalist id="obs-scenes-list">
              {obsScenes.map((scene) => (
                <option key={scene} value={scene} />
              ))}
            </datalist>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="obs-game-scene-input"
                  className="block text-[12px] font-medium text-ink-muted"
                >
                  Game Scene
                </label>
                <input
                  id="obs-game-scene-input"
                  type="text"
                  list="obs-scenes-list"
                  value={gameSceneName}
                  onChange={(e) => setGameSceneName(e.target.value)}
                  placeholder="League Gameplay"
                  className="text-input mt-1.5 text-[12px]"
                />
              </div>

              <div>
                <label
                  htmlFor="obs-lobby-scene-input"
                  className="block text-[12px] font-medium text-ink-muted"
                >
                  Lobby Scene
                </label>
                <input
                  id="obs-lobby-scene-input"
                  type="text"
                  list="obs-scenes-list"
                  value={lobbySceneName}
                  onChange={(e) => setLobbySceneName(e.target.value)}
                  placeholder="Client / Lobby"
                  className="text-input mt-1.5 text-[12px]"
                />
              </div>
            </div>

            <button
              type="button"
              onClick={handleSaveSceneMapping}
              disabled={isSavingScenes}
              className="button-secondary w-full shrink-0 whitespace-nowrap"
            >
              {isSavingScenes ? (
                <>
                  <Loader2
                    className="h-3.5 w-3.5 shrink-0 animate-spin"
                    aria-hidden="true"
                  />
                  <span>Saving…</span>
                </>
              ) : (
                <>
                  <Save className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Save Scene Mapping</span>
                </>
              )}
            </button>

            <div className="grid grid-cols-1 gap-2 border-t border-hairline pt-3 sm:grid-cols-2">
              <button
                type="button"
                disabled={isCuttingScene}
                onClick={() => void handleTriggerSceneCut("to_game")}
                className="button-primary shrink-0 whitespace-nowrap px-3 text-[12px]"
              >
                <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Cut to Game</span>
              </button>

              <button
                type="button"
                disabled={isCuttingScene}
                onClick={() => void handleTriggerSceneCut("to_lobby")}
                className="button-secondary shrink-0 whitespace-nowrap px-3 text-[12px]"
              >
                <History
                  className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
                  aria-hidden="true"
                />
                <span>Cut to Lobby (Last Skin)</span>
              </button>
            </div>
          </div>

          {/* Feature #8: On-Stream Instant Replay PiP Card */}
          <div className="linear-card space-y-3 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Film className="h-4 w-4 text-ink-subtle" aria-hidden="true" />
                <div>
                  <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-ink">
                    Instant Replay PiP
                  </h2>
                  <p className="text-[11px] text-ink-subtle">
                    Bottom-left stream replay during death timer or queue
                  </p>
                </div>
              </div>
              <span className="status-badge shrink-0 whitespace-nowrap">
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 rounded-full ${
                    overlay.instant_replay ? "bg-success" : "bg-ink-tertiary"
                  }`}
                />
                {overlay.instant_replay ? "On Air" : "Standby"}
              </span>
            </div>

            <div>
              <label
                htmlFor="obs-instant-replay-clip"
                className="block text-[11px] font-medium text-ink-muted"
              >
                Replay Clip
              </label>
              <select
                id="obs-instant-replay-clip"
                value={effectiveReplayClipId}
                onChange={(e) => setReplayClipId(e.target.value)}
                className="text-input mt-1 min-h-9 text-[12px]"
              >
                {clips.length === 0 ? (
                  <option value="">Latest Highlight Clip</option>
                ) : (
                  clips.map((clip) => (
                    <option key={clip.id} value={clip.id}>
                      {formatClipHeading(clip)} ·{" "}
                      {Math.max(0, clip.trim_end_sec - clip.trim_start_sec).toFixed(1)}s
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleTriggerInstantReplay}
                disabled={isTriggeringReplay}
                className="button-primary flex-1 shrink-0 whitespace-nowrap"
              >
                {isTriggeringReplay ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Show Replay</span>
              </button>

              <button
                type="button"
                onClick={handleDismissInstantReplay}
                disabled={isTriggeringReplay || !overlay.instant_replay}
                className="button-secondary shrink-0 whitespace-nowrap disabled:opacity-45"
              >
                <X className="h-3.5 w-3.5 text-ink-subtle" aria-hidden="true" />
                <span>Hide</span>
              </button>
            </div>
          </div>

          {/* Feature #9: Auto YouTube Stream Chapters from Riot Telemetry */}
          <div className="linear-card space-y-3 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ListVideo
                  className="h-4 w-4 text-ink-subtle"
                  aria-hidden="true"
                />
                <div>
                  <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-ink">
                    YouTube Stream Chapters
                  </h2>
                  <p className="text-[11px] text-ink-subtle">
                    Auto timestamps from Riot telemetry for VOD descriptions
                  </p>
                </div>
              </div>
              <span className="status-badge tabular-nums shrink-0 whitespace-nowrap">
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 rounded-full ${
                    chaptersResult ? "bg-success" : "bg-ink-tertiary"
                  }`}
                />
                {chaptersResult
                  ? `${chaptersResult.chapters.length} chapters`
                  : "Ready"}
              </span>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <div className="sm:w-44">
                <label
                  htmlFor="obs-chapters-vod-offset"
                  className="block text-[11px] font-medium text-ink-muted"
                >
                  VOD Start Offset (sec)
                </label>
                <input
                  id="obs-chapters-vod-offset"
                  type="number"
                  min={0}
                  step={10}
                  value={vodOffsetInput}
                  onChange={(e) => setVodOffsetInput(e.target.value)}
                  placeholder="0"
                  className="text-input tabular-nums mt-1 min-h-9 py-1.5 font-mono text-[12px]"
                />
              </div>

              <div className="flex flex-1 flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleGenerateStreamChapters}
                  disabled={isGeneratingChapters}
                  className="button-primary flex-1 shrink-0 whitespace-nowrap"
                >
                  {isGeneratingChapters ? (
                    <Loader2
                      className="h-3.5 w-3.5 shrink-0 animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <ListVideo
                      className="h-3.5 w-3.5 shrink-0"
                      aria-hidden="true"
                    />
                  )}
                  <span>Generate Chapters</span>
                </button>

                <button
                  type="button"
                  onClick={handleCopyStreamChapters}
                  disabled={!chaptersResult?.youtube_text}
                  className="button-secondary shrink-0 whitespace-nowrap disabled:opacity-45"
                >
                  {copiedChapters ? (
                    <>
                      <Check
                        className="h-3.5 w-3.5 shrink-0 text-success"
                        aria-hidden="true"
                      />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy
                        className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
                        aria-hidden="true"
                      />
                      <span>Copy for YouTube</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {chaptersResult && (
              <div className="linear-well space-y-2 p-3">
                <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-ink tabular-nums">
                  {chaptersResult.youtube_text}
                </pre>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-2 text-[10px] text-ink-subtle tabular-nums">
                  <span>
                    {chaptersResult.total_matches} match ·{" "}
                    {chaptersResult.total_highlights} highlights
                  </span>
                  <span
                    className="max-w-[220px] truncate font-mono"
                    title={chaptersResult.output_path}
                  >
                    Saved {chaptersResult.output_path.split(/[/\\]/).pop()}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Collapsible Advanced OBS Options & Flight Replay */}
          <details className="linear-card group p-4 sm:p-5">
            <summary className="flex cursor-pointer list-none items-center justify-between text-[13px] font-semibold text-ink-muted hover:text-ink">
              <span>Advanced OBS &amp; Telemetry Replay</span>
              <ChevronDown
                className="h-4 w-4 text-ink-subtle transition-transform group-open:rotate-180"
                aria-hidden="true"
              />
            </summary>

            <div className="mt-4 space-y-4 border-t border-hairline pt-4">
              <div>
                <label
                  htmlFor="obs-scene-input"
                  className="block text-[12px] font-medium text-ink-muted"
                >
                  Target Scene (optional)
                </label>
                <input
                  id="obs-scene-input"
                  type="text"
                  value={targetScene}
                  onChange={(e) => setTargetScene(e.target.value)}
                  placeholder="Active scene"
                  className="text-input mt-1.5"
                />
              </div>

              <div className="linear-card-elevated space-y-3 p-3.5">
                <label className="flex cursor-pointer items-center justify-between gap-3 text-[12px] font-medium text-ink">
                  <span>Use OBS Source Record filter (clean gameplay feed)</span>
                  <input
                    type="checkbox"
                    checked={useSourceRecord}
                    onChange={(e) => setUseSourceRecord(e.target.checked)}
                    className="h-4 w-4 shrink-0 accent-primary"
                  />
                </label>

                {useSourceRecord && (
                  <div>
                    <label
                      htmlFor="source-record-filter-input"
                      className="block text-[11px] text-ink-subtle"
                    >
                      Filter Name in OBS
                    </label>
                    <input
                      id="source-record-filter-input"
                      type="text"
                      value={sourceRecordFilterName}
                      onChange={(e) => setSourceRecordFilterName(e.target.value)}
                      className="text-input mt-1.5"
                    />
                  </div>
                )}
              </div>

              <form onSubmit={handleReplayFlight} className="space-y-3 border-t border-hairline pt-3">
                <div>
                  <label
                    htmlFor="flight-jsonl-input"
                    className="block text-[12px] font-medium text-ink-muted"
                  >
                    Flight Recorder Log (.jsonl)
                  </label>
                  <input
                    id="flight-jsonl-input"
                    type="text"
                    value={flightPath}
                    onChange={(e) => setFlightPath(e.target.value)}
                    placeholder="C:\Videos\ClipperJhinLibrary\flights\match.jsonl"
                    className="text-input mt-1.5 font-mono text-[12px]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isReplaying}
                  className="button-secondary w-full shrink-0 whitespace-nowrap"
                >
                  {isReplaying ? (
                    <>
                      <Loader2
                        className="h-3.5 w-3.5 shrink-0 animate-spin"
                        aria-hidden="true"
                      />
                      <span>Replaying…</span>
                    </>
                  ) : (
                    <>
                      <History className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Replay Flight Log</span>
                    </>
                  )}
                </button>
              </form>
            </div>
          </details>
        </div>

        {/* Right: 16:9 Live OBS Browser Source Preview & Trigger Pads */}
        <div className="linear-card flex flex-col justify-between gap-4 p-4 sm:p-5 xl:col-span-7">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-2 text-[14px] font-semibold tracking-[-0.01em] text-ink">
                  <Tv className="h-4 w-4 text-ink-subtle" aria-hidden="true" />
                  <span>Live 16:9 OBS Browser Source Preview</span>
                </h2>
                <p className="tabular-nums mt-0.5 font-mono text-[11px] text-ink-subtle">
                  {dashboard.overlay_url}
                </p>
              </div>

              <button
                type="button"
                onClick={() => setIframeKey((k) => k + 1)}
                className="button-secondary min-h-9 py-1.5 text-[12px]"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Reload Frame</span>
              </button>
            </div>

            {/* Concentric 16:9 Stage Container: rounded-xl (16px) + p-2 (8px) -> inner rounded-md (8px) */}
            <div className="mt-4 rounded-xl border border-hairline bg-canvas p-2">
              <div
                ref={previewStageRef}
                className="media-frame hud-stage-grid relative aspect-video w-full overflow-hidden rounded-md"
              >
                {/* Simulated League 16:9 HUD reference cues behind transparent overlay */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 flex flex-col justify-between p-3 font-mono text-[10px] font-medium text-ink-tertiary"
                >
                  <div className="flex justify-end">
                    <span className="rounded-xs border border-hairline bg-surface-1/80 px-2 py-0.5">
                      TOP-RIGHT KDA / CS HUD
                    </span>
                  </div>
                  <div className="flex items-end justify-between">
                    <span className="rounded-xs border border-hairline bg-surface-1/80 px-2 py-0.5">
                      QWER ABILITIES
                    </span>
                    <span className="rounded-xs border border-dashed border-hairline-strong bg-surface-1/60 px-3 py-6">
                      MINIMAP ZONE
                    </span>
                  </div>
                </div>

                <iframe
                  key={iframeKey}
                  title="OBS Browser Source Overlay Preview"
                  src={dashboard.overlay_url}
                  style={{
                    width: "1280px",
                    height: "720px",
                    transform: `scale(${previewScale})`,
                    transformOrigin: "top left",
                  }}
                  className="relative z-10 border-0 bg-transparent"
                />

                {/* Preview Curtain Wipe Overlay in standalone browser mock mode */}
                {!isTauriRuntime() && activeStinger && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center bg-canvas/92 px-6 text-center backdrop-blur-sm transition-opacity"
                  >
                    <div className="border-y border-primary/70 bg-surface-1/90 px-8 py-5">
                      <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-primary">
                        {activeStinger.kind === "to_game"
                          ? "Scene Cut · Skin Stinger"
                          : "Scene Cut · Last-Skin Stinger"}{" "}
                        ·{" "}
                        {OVERLAY_SKIN_THEMES.find(
                          (t) => t.value === activeStinger.theme
                        )?.label ?? activeStinger.theme}
                      </p>
                      <p className="mt-1.5 text-[20px] font-semibold tracking-[-0.02em] text-ink">
                        {activeStinger.headline}
                      </p>
                      <p className="mt-1 text-[12px] text-ink-muted">
                        {activeStinger.subline}
                      </p>
                    </div>
                  </div>
                )}

                {!isTauriRuntime() && overlay.instant_replay && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="pointer-events-none absolute bottom-3 left-3 z-20 w-[180px] overflow-hidden rounded-md border border-primary/70 bg-canvas/95 shadow-lg"
                  >
                    <div className="flex items-center justify-between border-b border-hairline bg-surface-2 px-2 py-1 text-[9px] font-semibold uppercase tracking-[0.14em] text-primary">
                      <span>Instant Replay</span>
                      <span className="tabular-nums text-ink-muted">PiP</span>
                    </div>
                    <div className="flex aspect-video items-center justify-center bg-surface-1 px-2 text-center">
                      <span className="truncate font-mono text-[10px] text-ink">
                        {overlay.instant_replay.headline}
                      </span>
                    </div>
                    <div className="truncate px-2 py-1 text-[9px] text-ink-muted">
                      {overlay.instant_replay.subline}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Skin-Synced Overlay Theme Switcher */}
          <div className="space-y-2.5 border-t border-hairline pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Palette
                  className="h-3.5 w-3.5 text-ink-subtle"
                  aria-hidden="true"
                />
                <span className="text-[12px] font-medium text-ink">
                  Skin-Synced Overlay Theme
                </span>
                {overlay.active_champion && (
                  <span className="text-[11px] text-ink-subtle">
                    · {overlay.active_champion}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="status-badge">
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 rounded-full ${
                      overlay.active_skin_name ? "bg-success" : "bg-ink-tertiary"
                    }`}
                  />
                  <span>
                    {overlay.active_skin_name
                      ? `Auto-Synced: ${overlay.active_skin_name}`
                      : "Manual / Default"}
                  </span>
                </span>

                {overlay.last_played_skin_name && (
                  <span className="status-badge">
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 rounded-full bg-primary"
                    />
                    <span>Last Played: {overlay.last_played_skin_name}</span>
                  </span>
                )}
              </div>
            </div>

            <div
              role="group"
              aria-label="Overlay skin theme"
              className="grid grid-cols-2 gap-2 sm:grid-cols-3"
            >
              {OVERLAY_SKIN_THEMES.map((option) => {
                const active = overlay.overlay_theme === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    disabled={isSettingTheme}
                    onClick={() =>
                      handleSelectOverlayTheme(option.value, option.label)
                    }
                    className={`inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[12px] font-medium transition-colors active:scale-[0.96] disabled:opacity-50 ${
                      active
                        ? "border-hairline-strong bg-surface-2 text-ink"
                        : "border-hairline bg-canvas text-ink-subtle hover:border-hairline-strong hover:text-ink-muted"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        active ? "bg-primary" : "bg-ink-tertiary"
                      }`}
                    />
                    <span>{option.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Overlay Trigger & Mode Controls */}
          <div className="space-y-3 border-t border-hairline pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-ink-subtle">
              <span>
                Mode:{" "}
                <strong className="font-medium text-ink">
                  {overlay.in_active_match
                    ? "Active Match HUD"
                    : "Queue Shorts Reel"}
                </strong>
              </span>
              <span>
                Minimap Shield:{" "}
                <strong className="font-medium text-ink">
                  {overlay.show_minimap_cover ? "Visible" : "Hidden"}
                </strong>
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={handleTriggerFourAlert}
                className="button-primary px-3 text-[12px]"
              >
                <Flame className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>In carnage, I bloom.</span>
              </button>

              <button
                type="button"
                onClick={handleTriggerClutchAlert}
                className="button-secondary px-3 text-[12px]"
              >
                <Shield
                  className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
                  aria-hidden="true"
                />
                <span>Art requires a certain cruelty.</span>
              </button>

              <button
                type="button"
                onClick={handleToggleMatchMode}
                className="button-secondary px-3 text-[12px]"
              >
                <Tv className="h-3.5 w-3.5 text-ink-subtle" aria-hidden="true" />
                <span>
                  {overlay.in_active_match
                    ? "Switch to Queue Mode"
                    : "Switch to Match Mode"}
                </span>
              </button>

              <button
                type="button"
                onClick={handleToggleMinimapCover}
                className="button-secondary shrink-0 whitespace-nowrap px-3 text-[12px]"
              >
                {overlay.show_minimap_cover ? (
                  <>
                    <EyeOff
                      className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
                      aria-hidden="true"
                    />
                    <span>Toggle Minimap Shield</span>
                  </>
                ) : (
                  <>
                    <Eye
                      className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
                      aria-hidden="true"
                    />
                    <span>Toggle Minimap Shield</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleToggleHudPill}
                className="button-secondary shrink-0 whitespace-nowrap px-3 text-[12px]"
              >
                {overlay.show_hud_pill ?? true ? (
                  <EyeOff
                    className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
                    aria-hidden="true"
                  />
                ) : (
                  <Eye
                    className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
                    aria-hidden="true"
                  />
                )}
                <span>
                  {overlay.show_hud_pill ?? true
                    ? "Hide HUD Banner"
                    : "Show HUD Banner"}
                </span>
              </button>

              <button
                type="button"
                onClick={handleToggleQueueReel}
                className="button-secondary shrink-0 whitespace-nowrap px-3 text-[12px]"
              >
                {overlay.show_queue_reel ?? true ? (
                  <EyeOff
                    className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
                    aria-hidden="true"
                  />
                ) : (
                  <Eye
                    className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
                    aria-hidden="true"
                  />
                )}
                <span>
                  {overlay.show_queue_reel ?? true
                    ? "Hide Queue Reel"
                    : "Show Queue Reel"}
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
