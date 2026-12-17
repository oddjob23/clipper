import { useEffect, useState } from "react";
import {
  Eye,
  EyeOff,
  Flame,
  History,
  Layers,
  Loader2,
  Plug,
  Radio,
  Shield,
  Tv,
} from "lucide-react";
import {
  connectObs,
  injectObsOverlay,
  replayFlightRecording,
  setOverlayPreviewMode,
  triggerTestOverlayAlert,
  updateSettings,
} from "../lib/bridge";
import type {
  AppSettings,
  DashboardState,
  ObsStatus,
} from "../types/contracts";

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
  const [iframeKey, setIframeKey] = useState(0);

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
        "Curtain Call 4th Shot Execute"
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
      onNotify(nextCover ? "Minimap cover enabled." : "Minimap cover hidden.");
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to toggle minimap cover."
      );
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
    <section className="space-y-5">
      <div className="virtuoso-panel flex flex-col gap-2 rounded-[20px] p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-100">
            OBS &amp; Live Stream Overlays
          </h1>
          <p className="mt-0.5 text-sm text-zinc-400">
            Connect OBS WebSocket, inject the transparent Browser Source, and
            preview live stream HUD triggers.
          </p>
        </div>
        <span className="tabular-nums rounded-xl bg-[#0B0D12] px-3 py-1.5 text-xs font-medium text-[#D4AF37] ring-1 ring-white/8">
          {dashboard.overlay_url}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Left: OBS Connection + Source Record + Flight Replay */}
        <div className="space-y-5 xl:col-span-5">
          <div className="virtuoso-panel rounded-[20px] p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-base font-semibold text-zinc-100">
                <Plug className="h-4 w-4 text-[#D4AF37]" aria-hidden="true" />
                <span>OBS WebSocket &amp; Source Record</span>
              </h2>
              <span
                className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                  overlay.obs_connected
                    ? "bg-[#D4AF37]/20 text-[#D4AF37]"
                    : "bg-white/8 text-zinc-300"
                }`}
              >
                {overlay.obs_connected ? "Connected" : "Disconnected"}
              </span>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label
                  htmlFor="obs-host-input"
                  className="block text-xs font-medium text-zinc-300"
                >
                  OBS Host
                </label>
                <input
                  id="obs-host-input"
                  type="text"
                  value={obsHost}
                  onChange={(e) => setObsHost(e.target.value)}
                  className="mt-1 min-h-10 w-full rounded-xl bg-[#08090D] px-3 py-2 text-xs text-zinc-100 ring-1 ring-white/12"
                />
              </div>

              <div>
                <label
                  htmlFor="obs-port-input"
                  className="block text-xs font-medium text-zinc-300"
                >
                  Port
                </label>
                <input
                  id="obs-port-input"
                  type="number"
                  value={obsPort}
                  onChange={(e) => setObsPort(Number(e.target.value))}
                  className="tabular-nums mt-1 min-h-10 w-full rounded-xl bg-[#08090D] px-3 py-2 text-xs text-zinc-100 ring-1 ring-white/12"
                />
              </div>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="obs-password-input"
                  className="block text-xs font-medium text-zinc-300"
                >
                  WebSocket Password
                </label>
                <input
                  id="obs-password-input"
                  type="password"
                  value={obsPassword}
                  onChange={(e) => setObsPassword(e.target.value)}
                  placeholder="Optional"
                  className="mt-1 min-h-10 w-full rounded-xl bg-[#08090D] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 ring-1 ring-white/12"
                />
              </div>

              <div>
                <label
                  htmlFor="obs-scene-input"
                  className="block text-xs font-medium text-zinc-300"
                >
                  Target Scene (optional)
                </label>
                <input
                  id="obs-scene-input"
                  type="text"
                  value={targetScene}
                  onChange={(e) => setTargetScene(e.target.value)}
                  placeholder="Current active scene"
                  className="mt-1 min-h-10 w-full rounded-xl bg-[#08090D] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 ring-1 ring-white/12"
                />
              </div>
            </div>

            <div className="virtuoso-subpanel mt-4 space-y-3 rounded-[14px] p-3.5">
              <label className="flex min-h-10 cursor-pointer items-center justify-between gap-3 text-xs font-medium text-zinc-200">
                <span>Use OBS Source Record Filter (clean gameplay feed)</span>
                <input
                  type="checkbox"
                  checked={useSourceRecord}
                  onChange={(e) => setUseSourceRecord(e.target.checked)}
                  className="h-4 w-4 accent-[#D4AF37]"
                />
              </label>

              {useSourceRecord && (
                <div>
                  <label
                    htmlFor="source-record-filter-input"
                    className="block text-[11px] text-zinc-400"
                  >
                    Filter Name in OBS
                  </label>
                  <input
                    id="source-record-filter-input"
                    type="text"
                    value={sourceRecordFilterName}
                    onChange={(e) => setSourceRecordFilterName(e.target.value)}
                    className="mt-1 min-h-10 w-full rounded-xl bg-[#08090D] px-3 py-2 text-xs text-zinc-100 ring-1 ring-white/12"
                  />
                </div>
              )}
            </div>

            {obsStatus && (
              <div className="mt-3 rounded-xl bg-[#08090D] p-3 text-xs text-zinc-300 ring-1 ring-white/10">
                <p className="font-medium text-[#D4AF37]">{obsStatus.message}</p>
                {obsStatus.current_scene && (
                  <p className="mt-0.5 text-[11px] text-zinc-400">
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
                className="inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-xl bg-[#161923] pl-3.5 pr-4 py-2 text-xs font-semibold text-zinc-100 ring-1 ring-white/15 transition-transform hover:bg-white/10 active:scale-[0.96] disabled:opacity-60"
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
                className="inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-xl bg-[#D4AF37] pl-3.5 pr-4 py-2 text-xs font-semibold text-[#08090D] shadow-md shadow-[#D4AF37]/20 transition-transform hover:bg-[#e1be49] active:scale-[0.96] disabled:opacity-60"
              >
                {isInjecting ? (
                  <Loader2
                    className="h-3.5 w-3.5 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>1-Click Inject Overlay</span>
              </button>
            </div>
          </div>

          {/* Flight Recorder .jsonl Replay */}
          <form
            onSubmit={handleReplayFlight}
            className="virtuoso-panel rounded-[20px] p-4 sm:p-5"
          >
            <h2 className="flex items-center gap-2 text-base font-semibold text-zinc-100">
              <History className="h-4 w-4 text-[#C83E4D]" aria-hidden="true" />
              <span>Flight Recorder Replay</span>
            </h2>
            <p className="mt-1 text-xs text-zinc-400">
              Replay a friend&apos;s captured match telemetry (.jsonl) locally to
              verify triggers and re-extract plays.
            </p>

            <div className="mt-3">
              <label
                htmlFor="flight-jsonl-input"
                className="block text-xs font-medium text-zinc-300"
              >
                Telemetry Log Path (.jsonl)
              </label>
              <input
                id="flight-jsonl-input"
                type="text"
                value={flightPath}
                onChange={(e) => setFlightPath(e.target.value)}
                placeholder="/Users/milos-dev/Movies/Clipper/flights/match.jsonl"
                className="mt-1 min-h-10 w-full rounded-xl bg-[#08090D] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 ring-1 ring-white/12"
              />
            </div>

            <button
              type="submit"
              disabled={isReplaying}
              className="mt-3 inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#C83E4D] pl-3.5 pr-4 py-2 text-xs font-semibold text-white transition-transform hover:bg-[#d64a59] active:scale-[0.96] disabled:opacity-60"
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

        {/* Right: 16:9 Live OBS Browser Source Broadcast Stage & Stream-Deck Pads */}
        <div className="virtuoso-panel flex flex-col justify-between gap-4 rounded-[20px] p-4 sm:p-5 xl:col-span-7">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-2 text-base font-semibold text-zinc-100">
                  <Tv className="h-4 w-4 text-[#D4AF37]" aria-hidden="true" />
                  <span>16:9 Live Broadcast Stage</span>
                </h2>
                <p className="tabular-nums text-xs text-zinc-400">
                  Live Browser Source at {dashboard.overlay_url}
                </p>
              </div>

              <button
                type="button"
                onClick={() => setIframeKey((k) => k + 1)}
                className="min-h-10 rounded-xl bg-[#161923] px-3.5 py-1.5 text-xs font-medium text-zinc-200 ring-1 ring-white/12 transition-transform hover:bg-white/10 active:scale-[0.96]"
              >
                Reload Stage
              </button>
            </div>

            {/* Concentric 16:9 Tactical Canvas Container */}
            <div className="mt-4 rounded-[20px] bg-[#06070A] p-2 shadow-[0_0_0_1px_rgba(255,255,255,0.08)]">
              <div className="media-frame tactical-grid-bg relative aspect-video w-full overflow-hidden rounded-[12px]">
                {/* Simulated League 16:9 HUD reference cues behind transparent overlay */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 flex flex-col justify-between p-3 text-[10px] font-medium text-white/25"
                >
                  <div className="flex justify-end">
                    <span className="rounded bg-black/35 px-2 py-0.5">
                      TOP-RIGHT KDA / CS HUD
                    </span>
                  </div>
                  <div className="flex items-end justify-between">
                    <span className="rounded bg-black/35 px-2 py-0.5">
                      JHIN QWER ABILITIES
                    </span>
                    <span className="rounded border border-dashed border-white/15 px-3 py-6">
                      MINIMAP ZONE
                    </span>
                  </div>
                </div>

                <iframe
                  key={iframeKey}
                  title="OBS Browser Source Overlay Preview"
                  src={dashboard.overlay_url}
                  className="relative z-10 h-full w-full border-0 bg-transparent"
                />
              </div>
            </div>
          </div>

          {/* Stream-Deck Style Tactile Trigger Pads */}
          <div className="space-y-3 border-t border-white/8 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
              <span>
                Mode:{" "}
                <strong className="text-zinc-100">
                  {overlay.in_active_match
                    ? "Active Match HUD"
                    : "Queue / Lobby Shorts Reel"}
                </strong>
              </span>
              <span>
                Minimap Shield:{" "}
                <strong className="text-zinc-100">
                  {overlay.show_minimap_cover ? "Visible" : "Hidden"}
                </strong>
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              <button
                type="button"
                onClick={handleTriggerFourAlert}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#C83E4D] px-3 py-2 text-xs font-semibold text-white shadow-md shadow-[#C83E4D]/25 transition-transform hover:bg-[#d64a59] active:scale-[0.96]"
              >
                <Flame className="h-4 w-4" aria-hidden="true" />
                <span>&ldquo;IV — FOUR!&rdquo;</span>
              </button>

              <button
                type="button"
                onClick={handleTriggerClutchAlert}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#D4AF37]/15 px-3 py-2 text-xs font-semibold text-[#D4AF37] ring-1 ring-[#D4AF37]/35 transition-transform hover:bg-[#D4AF37]/25 active:scale-[0.96]"
              >
                <Shield className="h-4 w-4" aria-hidden="true" />
                <span>Clutch &lt;20%</span>
              </button>

              <button
                type="button"
                onClick={handleToggleMatchMode}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#161923] px-3 py-2 text-xs font-semibold text-zinc-100 ring-1 ring-white/12 transition-transform hover:bg-white/10 active:scale-[0.96]"
              >
                <Shield className="h-4 w-4 text-[#D4AF37]" aria-hidden="true" />
                <span>
                  {overlay.in_active_match ? "Queue Reel" : "Active HUD"}
                </span>
              </button>

              <button
                type="button"
                onClick={handleToggleMinimapCover}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#161923] px-3 py-2 text-xs font-semibold text-zinc-100 ring-1 ring-white/12 transition-transform hover:bg-white/10 active:scale-[0.96]"
              >
                {overlay.show_minimap_cover ? (
                  <>
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                    <span>Hide Minimap</span>
                  </>
                ) : (
                  <>
                    <Eye className="h-4 w-4" aria-hidden="true" />
                    <span>Show Minimap</span>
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
