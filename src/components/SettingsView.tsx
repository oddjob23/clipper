import { useEffect, useState } from "react";
import {
  ChevronDown,
  Download,
  FolderOpen,
  Loader2,
  RefreshCw,
  Save,
  Sliders,
  Volume2,
} from "lucide-react";
import { openPathInExplorer, updateSettings } from "../lib/bridge";
import type { AppSettings } from "../types/contracts";

interface SettingsViewProps {
  settings: AppSettings;
  ffmpegEncoder: string;
  appVersion: string;
  availableUpdateVersion: string | null;
  isCheckingUpdate: boolean;
  isInstallingUpdate: boolean;
  updateProgressPct: number | null;
  onCheckForUpdates: () => Promise<void>;
  onInstallUpdate: () => Promise<void>;
  onSettingsUpdated: () => Promise<void>;
  onNotify: (message: string) => void;
}

export function SettingsView({
  settings,
  ffmpegEncoder,
  appVersion,
  availableUpdateVersion,
  isCheckingUpdate,
  isInstallingUpdate,
  updateProgressPct,
  onCheckForUpdates,
  onInstallUpdate,
  onSettingsUpdated,
  onNotify,
}: SettingsViewProps) {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      await updateSettings({
        ...draft,
        overlay_port: Math.max(1024, Math.round(draft.overlay_port) || 3844),
        next_sniper_part_number: Math.max(
          1,
          Math.round(draft.next_sniper_part_number) || 1
        ),
      });
      await onSettingsUpdated();
      onNotify("Settings saved.");
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to save settings."
      );
    } finally {
      setIsSaving(false);
    }
  };

  const gamePct = Math.round(draft.game_audio_volume * 100);
  const musicPct = Math.round(draft.music_audio_volume * 100);

  return (
    <section className="mx-auto max-w-3xl">
      <form
        onSubmit={handleSaveSettings}
        className="linear-card space-y-5 p-4 sm:p-6"
      >
        <div>
          <h2 className="flex items-center gap-2 text-[14px] font-semibold tracking-[-0.01em] text-ink">
            <Sliders
              className="h-4 w-4 shrink-0 text-ink-subtle"
              aria-hidden="true"
            />
            <span>Studio Mix &amp; Export Defaults</span>
          </h2>
          <p className="mt-0.5 text-[12px] text-ink-subtle">
            Default balance applied to Shorts, montages, and Editor exports.
          </p>
        </div>

        {/* Audio Balance */}
        <div className="linear-card-elevated space-y-4 p-4">
          <div className="flex items-center gap-2 text-[12px] font-semibold text-ink">
            <Volume2
              className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
              aria-hidden="true"
            />
            <span>Default Audio Balance</span>
          </div>

          <div>
            <div className="flex items-center justify-between text-[12px]">
              <label
                htmlFor="game-audio-volume-slider"
                className="font-medium text-ink-muted"
              >
                Game Sound Effects
              </label>
              <span className="tabular-nums font-mono font-medium text-ink">
                {gamePct}%
              </span>
            </div>
            <input
              id="game-audio-volume-slider"
              type="range"
              min={0}
              max={100}
              step={1}
              value={gamePct}
              aria-valuetext={`${gamePct} percent`}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  game_audio_volume: Number(e.target.value) / 100,
                }))
              }
              className="linear-range mt-1"
            />
          </div>

          <div>
            <div className="flex items-center justify-between text-[12px]">
              <label
                htmlFor="music-audio-volume-slider"
                className="font-medium text-ink-muted"
              >
                Background Music
              </label>
              <span className="tabular-nums font-mono font-medium text-ink">
                {musicPct}%
              </span>
            </div>
            <input
              id="music-audio-volume-slider"
              type="range"
              min={0}
              max={100}
              step={1}
              value={musicPct}
              aria-valuetext={`${musicPct} percent`}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  music_audio_volume: Number(e.target.value) / 100,
                }))
              }
              className="linear-range mt-1"
            />
          </div>

          <div className="border-t border-hairline pt-3">
            <label
              htmlFor="obs-audio-track-select"
              className="block text-[12px] font-medium text-ink-muted"
            >
              OBS Game Audio Track
            </label>
            <select
              id="obs-audio-track-select"
              value={draft.game_audio_track_index ?? ""}
              onChange={(e) => {
                const raw = e.target.value;
                setDraft((prev) => ({
                  ...prev,
                  game_audio_track_index: raw === "" ? null : Number(raw),
                }));
              }}
              className="text-input mt-1.5 text-[12px]"
            >
              <option value="">Track 1 — Default / All Audio</option>
              <option value="1">
                Track 2 — Clean Game Audio Only (Zero Discord / Music Bleed)
              </option>
              <option value="2">Track 3 — Aux Audio</option>
              <option value="3">Track 4 — Extra Audio</option>
            </select>
            <p className="mt-1 text-[11px] text-ink-subtle">
              Matches multi-track OBS recordings so Shorts pull pure League SFX
              with zero Discord or Spotify bleed.
            </p>
          </div>
        </div>

        {/* Watermark Toggle */}
        <div className="linear-card-elevated p-4">
          <label className="flex cursor-pointer items-center justify-between gap-3 text-[12px] font-medium text-ink">
            <div>
              <p>Show @jnrgames1 Watermark</p>
              <p className="text-[11px] font-normal text-ink-subtle">
                Places your handle pill in the top band of 9:16 exports.
              </p>
            </div>
            <input
              type="checkbox"
              checked={draft.watermark_enabled}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  watermark_enabled: e.target.checked,
                }))
              }
              className="h-4 w-4 shrink-0 accent-primary"
            />
          </label>
        </div>

        {/* App Updates */}
        <div className="linear-card-elevated flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[12px] font-semibold text-ink">
                App Updates
              </span>
              <span className="status-badge tabular-nums font-mono">
                v{appVersion}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-ink-subtle">
              {availableUpdateVersion
                ? `Update v${availableUpdateVersion} is ready to install.`
                : "Checks signed GitHub Releases automatically on launch."}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {availableUpdateVersion ? (
              <button
                type="button"
                onClick={() => void onInstallUpdate()}
                disabled={isInstallingUpdate}
                className="button-primary min-h-8 shrink-0 whitespace-nowrap px-3 py-1 text-[12px]"
              >
                {isInstallingUpdate ? (
                  <Loader2
                    className="h-3.5 w-3.5 shrink-0 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <Download
                    className="h-3.5 w-3.5 shrink-0"
                    aria-hidden="true"
                  />
                )}
                <span>
                  {isInstallingUpdate
                    ? updateProgressPct !== null
                      ? `Installing ${updateProgressPct}%`
                      : "Installing…"
                    : `Install v${availableUpdateVersion}`}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void onCheckForUpdates()}
                disabled={isCheckingUpdate}
                className="button-secondary min-h-8 shrink-0 whitespace-nowrap px-3 py-1 text-[12px]"
              >
                {isCheckingUpdate ? (
                  <Loader2
                    className="h-3.5 w-3.5 shrink-0 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <RefreshCw
                    className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
                    aria-hidden="true"
                  />
                )}
                <span>Check for Updates</span>
              </button>
            )}
          </div>
        </div>

        {/* Advanced & Paths (Collapsed by Default) */}
        <details className="linear-card-elevated group p-4">
          <summary className="flex cursor-pointer list-none items-center justify-between text-[12px] font-semibold text-ink-muted hover:text-ink">
            <span>Advanced Paths &amp; Technical Settings</span>
            <ChevronDown
              className="h-4 w-4 text-ink-subtle transition-transform group-open:rotate-180"
              aria-hidden="true"
            />
          </summary>

          <div className="mt-4 space-y-4 border-t border-hairline pt-4">
            <div className="flex items-center justify-between text-[12px]">
              <span className="text-ink-subtle">Active Hardware Encoder</span>
              <span className="font-mono text-[12px] text-ink">
                {ffmpegEncoder}
              </span>
            </div>

            <label className="flex cursor-pointer items-center justify-between gap-3 text-[12px] font-medium text-ink">
              <div>
                <p>Flight Recorder Telemetry (.jsonl)</p>
                <p className="text-[11px] font-normal text-ink-subtle">
                  Save lightweight match logs for offline replay.
                </p>
              </div>
              <input
                type="checkbox"
                checked={draft.flight_recorder_enabled}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    flight_recorder_enabled: e.target.checked,
                  }))
                }
                className="h-4 w-4 shrink-0 accent-primary"
              />
            </label>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label
                  htmlFor="next-part-number-input"
                  className="block text-[12px] font-medium text-ink-muted"
                >
                  Next Part #
                </label>
                <input
                  id="next-part-number-input"
                  type="number"
                  min={1}
                  value={draft.next_sniper_part_number}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      next_sniper_part_number: Number(e.target.value),
                    }))
                  }
                  className="text-input tabular-nums mt-1.5 font-mono text-[12px]"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="library-dir-input"
                  className="block text-[12px] font-medium text-ink-muted"
                >
                  Library Folder
                </label>
                <div className="mt-1.5 flex items-center gap-2">
                  <input
                    id="library-dir-input"
                    type="text"
                    readOnly
                    value={draft.library_dir}
                    className="text-input flex-1 cursor-default font-mono text-[12px] text-ink-muted"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      void openPathInExplorer(draft.library_dir).catch((err) =>
                        onNotify(
                          err instanceof Error
                            ? err.message
                            : "Could not open Library folder."
                        )
                      )
                    }
                    className="button-secondary min-h-9 shrink-0 whitespace-nowrap px-3 text-[12px]"
                  >
                    <FolderOpen
                      className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
                      aria-hidden="true"
                    />
                    <span>Open Folder</span>
                  </button>
                </div>
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="riot-api-url-input"
                  className="block text-[12px] font-medium text-ink-muted"
                >
                  League Live Client URL
                </label>
                <input
                  id="riot-api-url-input"
                  type="text"
                  value={draft.riot_base_url}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      riot_base_url: e.target.value,
                    }))
                  }
                  className="text-input mt-1.5 font-mono text-[12px]"
                />
              </div>

              <div>
                <label
                  htmlFor="overlay-port-input"
                  className="block text-[12px] font-medium text-ink-muted"
                >
                  Overlay Port
                </label>
                <input
                  id="overlay-port-input"
                  type="number"
                  min={1024}
                  max={65535}
                  value={draft.overlay_port}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      overlay_port: Number(e.target.value),
                    }))
                  }
                  className="text-input tabular-nums mt-1.5 font-mono text-[12px]"
                />
              </div>
            </div>
          </div>
        </details>

        <button
          type="submit"
          disabled={isSaving}
          className="button-primary w-full shrink-0 whitespace-nowrap"
        >
          {isSaving ? (
            <>
              <Loader2
                className="h-3.5 w-3.5 shrink-0 animate-spin"
                aria-hidden="true"
              />
              <span>Saving Settings…</span>
            </>
          ) : (
            <>
              <Save className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Save Settings</span>
            </>
          )}
        </button>
      </form>
    </section>
  );
}
