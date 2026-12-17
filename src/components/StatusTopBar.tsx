import { Crosshair, Loader2, Play } from "lucide-react";
import type { DashboardState } from "../types/contracts";

interface StatusTopBarProps {
  dashboard: DashboardState;
  isSimulating: boolean;
  isPreviewMock: boolean;
  onSimulateMatch: () => void;
  tabsSlot: React.ReactNode;
}

export function StatusTopBar({
  dashboard,
  isSimulating,
  isPreviewMock,
  onSimulateMatch,
  tabsSlot,
}: StatusTopBarProps) {
  const { overlay, settings } = dashboard;
  const obsEndpoint = `ws://${settings.obs_host}:${settings.obs_port}`;

  return (
    <div className="flex flex-col gap-2.5 px-4 py-2.5 sm:px-6 xl:flex-row xl:items-center xl:justify-between xl:gap-4">
      {/* Left: Brand Identity */}
      <div className="flex shrink-0 items-center gap-3">
        <div className="h-10 w-10 shrink-0 overflow-hidden rounded-xl bg-[#08090D] shadow-md shadow-black/60">
          <img
            src="/assets/virtuoso-crest.png"
            alt="Clipper Virtuoso Crest"
            className="img-hairline h-full w-full rounded-xl object-cover"
          />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="font-serif text-base font-bold tracking-[0.12em] text-zinc-100">
              CLIPPER
            </span>
            <span className="rounded-md bg-[#D4AF37]/15 px-1.5 py-0.5 text-[11px] font-semibold text-[#D4AF37]">
              @jnrgames1
            </span>
            {isPreviewMock && (
              <span className="hidden rounded-md bg-white/8 px-1.5 py-0.5 text-[10px] font-medium text-zinc-300 2xl:inline-block">
                Preview
              </span>
            )}
          </div>
          <p className="max-w-[185px] truncate whitespace-nowrap text-[11px] text-zinc-400">
            {dashboard.ffmpeg_encoder}
          </p>
        </div>
      </div>

      {/* Center: Unified Workspace Tabs */}
      <div className="min-w-0 shrink-0 xl:flex xl:justify-center">
        {tabsSlot}
      </div>

      {/* Right: Hardware Telemetry LEDs, Session Counters & Primary CTA */}
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {/* Riot Live Client LED Pill */}
        <div
          className="virtuoso-subpanel flex min-h-10 items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs"
          title={`Riot Live Client (${settings.riot_base_url})`}
        >
          <span
            className={`h-2 w-2 rounded-full ${
              overlay.riot_connected
                ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]"
                : "bg-zinc-500"
            }`}
            aria-hidden="true"
          />
          <span className="font-semibold tracking-wide text-zinc-200">
            RIOT
          </span>
          <span className="tabular-nums text-zinc-400">:2999</span>
        </div>

        {/* OBS WebSocket LED Pill */}
        <div
          className="virtuoso-subpanel flex min-h-10 items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs"
          title={`OBS WebSocket (${obsEndpoint})`}
        >
          <span
            className={`h-2 w-2 rounded-full ${
              overlay.obs_recording
                ? "bg-[#C83E4D] shadow-[0_0_8px_rgba(200,62,77,0.85)]"
                : overlay.obs_connected
                  ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]"
                  : "bg-zinc-500"
            }`}
            aria-hidden="true"
          />
          <span className="font-semibold tracking-wide text-zinc-200">OBS</span>
          <span className="tabular-nums text-zinc-400">
            :{settings.obs_port}
          </span>
          {overlay.obs_recording && (
            <span className="rounded bg-[#C83E4D]/25 px-1.5 py-0.5 text-[10px] font-bold text-[#f3a6ae]">
              REC
            </span>
          )}
        </div>

        {/* Compact KDA / Snipes Telemetry (KDA/W-L shown on >= 2xl to keep 1340px header uncrowded) */}
        <div className="virtuoso-subpanel hidden min-h-10 items-center gap-2 rounded-xl px-2.5 py-1.5 text-xs sm:flex">
          <span className="hidden tabular-nums font-semibold text-zinc-100 2xl:inline">
            {overlay.current_kills}/{overlay.current_deaths}/
            {overlay.current_assists}
          </span>
          <span
            className="hidden h-3 w-px bg-white/10 2xl:inline-block"
            aria-hidden="true"
          />
          <span className="hidden tabular-nums text-zinc-300 2xl:inline">
            {overlay.session_wins}W-{overlay.session_losses}L
          </span>
          <span
            className="hidden h-3 w-px bg-white/10 2xl:inline-block"
            aria-hidden="true"
          />
          <span className="inline-flex items-center gap-1 font-semibold text-[#D4AF37]">
            <Crosshair
              className="h-3.5 w-3.5 text-[#C83E4D]"
              aria-hidden="true"
            />
            <span className="tabular-nums">
              {overlay.curtain_call_snipes_today}
            </span>
          </span>
        </div>

        {/* Primary CTA with optical icon-side padding */}
        <button
          type="button"
          onClick={onSimulateMatch}
          disabled={isSimulating}
          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[#C83E4D] pl-3.5 pr-4 py-2 text-xs font-semibold text-white shadow-lg shadow-[#C83E4D]/25 transition-transform hover:bg-[#d64a59] active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isSimulating ? (
            <>
              <Loader2
                className="h-3.5 w-3.5 animate-spin"
                aria-hidden="true"
              />
              <span>Simulating…</span>
            </>
          ) : (
            <>
              <Play
                className="h-3.5 w-3.5 translate-x-[1px] fill-current"
                aria-hidden="true"
              />
              <span>Simulate Match</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
}
