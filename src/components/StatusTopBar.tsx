import { Crosshair, Loader2, Play, Radio, Wifi, WifiOff } from "lucide-react";
import type { DashboardState } from "../types/contracts";

interface StatusTopBarProps {
  dashboard: DashboardState;
  isSimulating: boolean;
  isPreviewMock: boolean;
  onSimulateMatch: () => void;
}

export function StatusTopBar({
  dashboard,
  isSimulating,
  isPreviewMock,
  onSimulateMatch,
}: StatusTopBarProps) {
  const { overlay, settings } = dashboard;
  const obsEndpoint = `ws://${settings.obs_host}:${settings.obs_port}`;

  return (
    <div className="flex flex-col gap-3 px-4 py-3 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
      {/* Brand identity */}
      <div className="flex items-center gap-3.5">
        <div
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#C83E4D]/20 text-[#D4AF37] ring-1 ring-[#D4AF37]/40"
          aria-hidden="true"
        >
          <span className="font-serif text-lg font-bold tracking-wider">IV</span>
        </div>
        <div>
          <div className="flex items-center gap-2">
            <span className="text-base font-semibold tracking-tight text-zinc-100">
              Clipper Studio
            </span>
            <span className="rounded-md bg-[#D4AF37]/15 px-2 py-0.5 text-xs font-medium text-[#D4AF37]">
              @jnrgames1
            </span>
            {isPreviewMock && (
              <span className="rounded-md bg-zinc-800 px-2 py-0.5 text-xs font-medium text-zinc-300">
                Browser Preview
              </span>
            )}
          </div>
          <p className="text-xs text-zinc-400">
            Virtuoso Capture · {dashboard.ffmpeg_encoder}
          </p>
        </div>
      </div>

      {/* Live telemetry pills & primary simulate CTA */}
      <div className="flex flex-wrap items-center gap-2.5">
        {/* Riot Live Client pill */}
        <div
          className="virtuoso-subpanel flex min-h-10 items-center gap-2 rounded-xl px-3 py-1.5 text-xs"
          title={`Riot Live Client (${settings.riot_base_url})`}
        >
          {overlay.riot_connected ? (
            <Radio className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
          ) : (
            <WifiOff className="h-3.5 w-3.5 text-zinc-500" aria-hidden="true" />
          )}
          <span className="font-medium text-zinc-200">Riot</span>
          <span className="tabular-nums text-zinc-400">127.0.0.1:2999</span>
          <span
            className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${
              overlay.riot_connected
                ? "bg-emerald-500/15 text-emerald-300"
                : "bg-zinc-700/60 text-zinc-300"
            }`}
          >
            {overlay.riot_connected ? "Live" : "Idle"}
          </span>
        </div>

        {/* OBS WebSocket pill */}
        <div
          className="virtuoso-subpanel flex min-h-10 items-center gap-2 rounded-xl px-3 py-1.5 text-xs"
          title={`OBS WebSocket (${obsEndpoint})`}
        >
          {overlay.obs_connected ? (
            <Wifi className="h-3.5 w-3.5 text-[#D4AF37]" aria-hidden="true" />
          ) : (
            <WifiOff className="h-3.5 w-3.5 text-zinc-500" aria-hidden="true" />
          )}
          <span className="font-medium text-zinc-200">OBS</span>
          <span className="tabular-nums text-zinc-400">{obsEndpoint}</span>
          <span
            className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${
              overlay.obs_connected
                ? "bg-[#D4AF37]/20 text-[#D4AF37]"
                : "bg-zinc-700/60 text-zinc-300"
            }`}
          >
            {overlay.obs_connected
              ? overlay.obs_recording
                ? "REC"
                : "Ready"
              : "Offline"}
          </span>
        </div>

        {/* Live Session KDA & Snipes counter */}
        <div className="virtuoso-subpanel flex min-h-10 items-center gap-3 rounded-xl px-3.5 py-1.5 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="text-zinc-400">KDA</span>
            <span className="tabular-nums font-semibold text-zinc-100">
              {overlay.current_kills}/{overlay.current_deaths}/
              {overlay.current_assists}
            </span>
          </div>
          <span className="h-3.5 w-px bg-white/10" aria-hidden="true" />
          <div className="flex items-center gap-1.5">
            <span className="text-zinc-400">W/L</span>
            <span className="tabular-nums font-semibold text-zinc-100">
              {overlay.session_wins}-{overlay.session_losses}
            </span>
          </div>
          <span className="h-3.5 w-px bg-white/10" aria-hidden="true" />
          <div className="flex items-center gap-1.5">
            <Crosshair
              className="h-3.5 w-3.5 text-[#C83E4D]"
              aria-hidden="true"
            />
            <span className="text-zinc-400">Snipes</span>
            <span className="tabular-nums font-bold text-[#D4AF37]">
              {overlay.curtain_call_snipes_today}
            </span>
          </div>
        </div>

        {/* Primary Demo Match Simulation button */}
        <button
          type="button"
          onClick={onSimulateMatch}
          disabled={isSimulating}
          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[#C83E4D] px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-[#C83E4D]/25 transition-transform hover:bg-[#d64a59] active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isSimulating ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              <span>Simulating Jhin Match…</span>
            </>
          ) : (
            <>
              <Play
                className="h-3.5 w-3.5 translate-x-[0.5px] fill-current"
                aria-hidden="true"
              />
              <span>Simulate Jhin Match</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
}
