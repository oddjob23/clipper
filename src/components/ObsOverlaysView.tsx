import { useEffect, useRef, useState } from "react";
import {
  Eye,
  EyeOff,
  Flame,
  History,
  Layers,
  Loader2,
  Palette,
  Plug,
  Radio,
  RefreshCw,
  Shield,
  Tv,
} from "lucide-react";
import {
  connectObs,
  injectObsOverlay,
  replayFlightRecording,
  setOverlayPreviewMode,
  setOverlayTheme,
  triggerTestOverlayAlert,
  updateSettings,
} from "../lib/bridge";
import type {
  AppSettings,
  DashboardState,
  ObsStatus,
  OverlaySkinTheme,
} from "../types/contracts";

const OVERLAY_THEME_OPTIONS: { value: OverlaySkinTheme; label: string }[] = [
  { value: "default", label: "Obsidian Prism" },
  { value: "high_noon", label: "High Noon" },
  { value: "dark_cosmic", label: "Dark Cosmic" },
  { value: "blood_moon", label: "Blood Moon" },
  { value: "project", label: "PROJECT" },
];

interface ObsOverlaysViewProps {
  dashboard: DashboardState;
  onRefreshDashboard: () => Promise<void>;
  onNotify: (message: string) => void;
}

export function ObsOverlaysView({
  dashboard,
  onRefreshDashboard,
  onNotify,
}: ObsOverlaysViewProps) {
  const { settings, overlay } = dashboard;

  const [obsHost, setObsHost] = useState(settings.obs_host);
  const [obsPort, setObsPort] = useState(settings.obs_port);
  const [obsPassword, setObsPassword] = useState(settings.obs_password ?? "");
  const [useSourceRecord, setUseSourceRecord] = useState(
    settings.use_source_record
  );
  const [sourceRecordFilterName, setSourceRecordFilterName] = useState(
    settings.source_record_filter_name ?? "Source Record"
  );
  const [targetScene, setTargetScene] = useState("");
  const [flightPath, setFlightPath] = useState(
    dashboard.last_flight_log_path ?? ""
  );

  const [obsStatus, setObsStatus] = useState<ObsStatus | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isInjecting, setIsInjecting] = useState(false);
  const [isReplaying, setIsReplaying] = useState(false);
  const [isSettingTheme, setIsSettingTheme] = useState(false);
  const [iframeKey, setIframeKey] = useState(0);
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
  }, [settings]);

  useEffect(() => {
    if (dashboard.last_flight_log_path && !flightPath) {
      setFlightPath(dashboard.last_flight_log_path);
    }
  }, [dashboard.last_flight_log_path, flightPath]);

  const persistObsSettings = async (): Promise<AppSettings> => {
    const next: AppSettings = {
      ...settings,
      obs_host: obsHost.trim() || "127.0.0.1",
      obs_port: Number(obsPort) || 4455,
      obs_password: obsPassword.trim() ? obsPassword : null,
      use_source_record: useSourceRecord,
      source_record_filter_name: sourceRecordFilterName.trim() || null,
    };
    await updateSettings(next);
    return next;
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
        "IV — FOUR!",
        "Long-Range Quadra Execute"
      );
      await onRefreshDashboard();
      onNotify('Triggered "IV — FOUR!" overlay alert.');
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
        "CLUTCH SURVIVAL",
        "14% HP 1v1 Outplay"
      );
      await onRefreshDashboard();
      onNotify("Triggered Clutch <20% HP overlay alert.");
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to trigger clutch alert."
      );
    }
  };

  const handleToggleMatchMode = async () => {
    try {
      const nextActive = !overlay.in_active_match;
      await setOverlayPreviewMode(nextActive, overlay.show_minimap_cover);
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
      await setOverlayPreviewMode(overlay.in_active_match, nextCover);
      await onRefreshDashboard();
      onNotify(nextCover ? "Minimap shield enabled." : "Minimap shield hidden.");
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to toggle minimap shield."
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
      onNotify(`Replayed flight recording: ${path.split("/").pop() ?? path}`);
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

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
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

            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="obs-password-input"
                  className="block text-[12px] font-medium text-ink-muted"
                >
                  WebSocket Password
                </label>
                <input
                  id="obs-password-input"
                  type="password"
                  value={obsPassword}
                  onChange={(e) => setObsPassword(e.target.value)}
                  placeholder="Optional"
                  className="text-input mt-1.5"
                />
              </div>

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
            </div>

            <div className="linear-card-elevated mt-4 space-y-3 p-3.5">
              <label className="flex min-h-10 cursor-pointer items-center justify-between gap-3 text-[12px] font-medium text-ink">
                <span>Use OBS Source Record filter (clean gameplay feed)</span>
                <input
                  type="checkbox"
                  checked={useSourceRecord}
                  onChange={(e) => setUseSourceRecord(e.target.checked)}
                  className="h-4 w-4 accent-primary"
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
                className="button-secondary flex-1"
              >
                {isConnecting ? (
                  <Loader2
                    className="h-3.5 w-3.5 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Connect OBS</span>
              </button>

              <button
                type="button"
                onClick={handleInjectOverlay}
                disabled={isInjecting}
                className="button-primary flex-1"
              >
                {isInjecting ? (
                  <Loader2
                    className="h-3.5 w-3.5 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Inject Browser Source</span>
              </button>
            </div>
          </div>

          {/* Flight Recorder .jsonl Replay */}
          <form onSubmit={handleReplayFlight} className="linear-card p-4 sm:p-5">
            <h2 className="flex items-center gap-2 text-[14px] font-semibold tracking-[-0.01em] text-ink">
              <History
                className="h-4 w-4 text-ink-subtle"
                aria-hidden="true"
              />
              <span>Flight Recorder Replay</span>
            </h2>
            <p className="mt-1 text-[12px] text-ink-subtle">
              Replay a captured match telemetry log (.jsonl) locally to verify
              triggers and re-extract highlights.
            </p>

            <div className="mt-3">
              <label
                htmlFor="flight-jsonl-input"
                className="block text-[12px] font-medium text-ink-muted"
              >
                Telemetry Log Path (.jsonl)
              </label>
              <input
                id="flight-jsonl-input"
                type="text"
                value={flightPath}
                onChange={(e) => setFlightPath(e.target.value)}
                placeholder="/Users/milos-dev/Movies/Clipper/flights/match.jsonl"
                className="text-input mt-1.5 font-mono text-[12px]"
              />
            </div>

            <button
              type="submit"
              disabled={isReplaying}
              className="button-secondary mt-3 w-full"
            >
              {isReplaying ? (
                <>
                  <Loader2
                    className="h-3.5 w-3.5 animate-spin"
                    aria-hidden="true"
                  />
                  <span>Replaying Telemetry…</span>
                </>
              ) : (
                <>
                  <History className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Replay Flight Recording</span>
                </>
              )}
            </button>
          </form>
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
            </div>

            <div
              role="group"
              aria-label="Overlay skin theme"
              className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5"
            >
              {OVERLAY_THEME_OPTIONS.map((option) => {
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
                    <span className="truncate">{option.label}</span>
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

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              <button
                type="button"
                onClick={handleTriggerFourAlert}
                className="button-primary px-3 text-[12px]"
              >
                <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Trigger IV — FOUR!</span>
              </button>

              <button
                type="button"
                onClick={handleTriggerClutchAlert}
                className="button-secondary px-3 text-[12px]"
              >
                <Shield className="h-3.5 w-3.5 text-ink-subtle" aria-hidden="true" />
                <span>Trigger Clutch &lt;20% HP</span>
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
                className="button-secondary px-3 text-[12px]"
              >
                {overlay.show_minimap_cover ? (
                  <>
                    <EyeOff
                      className="h-3.5 w-3.5 text-ink-subtle"
                      aria-hidden="true"
                    />
                    <span>Toggle Minimap Shield</span>
                  </>
                ) : (
                  <>
                    <Eye
                      className="h-3.5 w-3.5 text-ink-subtle"
                      aria-hidden="true"
                    />
                    <span>Toggle Minimap Shield</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
