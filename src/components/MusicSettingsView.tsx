import { useEffect, useState } from "react";
import {
  Disc3,
  Loader2,
  Music,
  Plus,
  Save,
  Sliders,
  Volume2,
} from "lucide-react";
import { addMusicTrack, updateSettings } from "../lib/bridge";
import { formatClockDuration, formatSeconds } from "../lib/format";
import type { AppSettings, MusicTrack } from "../types/contracts";

interface MusicSettingsViewProps {
  settings: AppSettings;
  musicTracks: MusicTrack[];
  onTracksUpdated: () => Promise<void>;
  onSettingsUpdated: () => Promise<void>;
  onNotify: (message: string) => void;
}

export function MusicSettingsView({
  settings,
  musicTracks,
  onTracksUpdated,
  onSettingsUpdated,
  onNotify,
}: MusicSettingsViewProps) {
  const [trackName, setTrackName] = useState("");
  const [trackPath, setTrackPath] = useState("");
  const [trackCategory, setTrackCategory] = useState("High Tempo");
  const [isAddingTrack, setIsAddingTrack] = useState(false);

  const [draft, setDraft] = useState<AppSettings>(settings);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const handleAddTrack = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trackName.trim() || !trackPath.trim()) {
      onNotify("Provide both a track name and local audio file path.");
      return;
    }
    setIsAddingTrack(true);
    try {
      const added = await addMusicTrack(
        trackName.trim(),
        trackPath.trim(),
        trackCategory.trim() || "High Tempo"
      );
      setTrackName("");
      setTrackPath("");
      await onTracksUpdated();
      onNotify(`Added "${added.name}" to Soundtrack Locker.`);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to add music track."
      );
    } finally {
      setIsAddingTrack(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      await updateSettings({
        ...draft,
        overlay_port: Math.max(1024, Math.round(draft.overlay_port) || 17444),
        next_sniper_part_number: Math.max(
          1,
          Math.round(draft.next_sniper_part_number) || 1
        ),
      });
      await onSettingsUpdated();
      onNotify("Audio mix and studio capture settings saved.");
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
    <section className="space-y-4">
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Left: Soundtrack Locker + Add Track */}
        <div className="space-y-4 xl:col-span-6">
          <div className="linear-card p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-2 text-[14px] font-semibold tracking-[-0.01em] text-ink">
                  <Disc3
                    className="h-4 w-4 text-ink-subtle"
                    aria-hidden="true"
                  />
                  <span>Soundtrack Locker</span>
                </h2>
                <p className="mt-0.5 text-[12px] text-ink-subtle">
                  Local music beds available for 9:16 montages
                </p>
              </div>
              <span className="status-badge tabular-nums">
                {musicTracks.length} track
                {musicTracks.length === 1 ? "" : "s"}
              </span>
            </div>

            {musicTracks.length === 0 ? (
              <div className="linear-well mt-4 p-6 text-center text-[12px] text-ink-subtle">
                No tracks in Soundtrack Locker yet. Add a local MP3/WAV below.
              </div>
            ) : (
              <ul className="mt-4 space-y-2.5">
                {musicTracks.map((track) => (
                  <li key={track.id} className="linear-card-elevated p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-[13px] font-semibold text-ink">
                          {track.name}
                        </p>
                        <p className="mt-0.5 text-[12px] text-ink-subtle">
                          {track.category} ·{" "}
                          <span className="tabular-nums font-mono">
                            {formatClockDuration(track.duration_sec)}
                          </span>{" "}
                          · Beat drop at{" "}
                          <span className="tabular-nums font-mono text-ink-muted">
                            {formatSeconds(track.beat_drop_offset_sec)}
                          </span>
                        </p>
                      </div>
                      <span className="rounded-xs border border-hairline bg-surface-1 px-2 py-0.5 text-[11px] font-medium text-ink-muted">
                        {track.category}
                      </span>
                    </div>

                    <div className="mt-2.5">
                      {track.media_url ? (
                        <audio
                          controls
                          preload="metadata"
                          src={track.media_url}
                          className="h-10 w-full"
                        />
                      ) : (
                        <div className="linear-well flex min-h-9 items-center justify-between gap-2 px-3 py-1.5 text-[11px] text-ink-subtle">
                          <span className="flex min-w-0 items-center gap-2">
                            <Music
                              className="h-3.5 w-3.5 shrink-0 text-ink-tertiary"
                              aria-hidden="true"
                            />
                            <span className="truncate font-mono">
                              {track.file_path}
                            </span>
                          </span>
                          <span className="shrink-0 text-ink-tertiary">
                            Local ready
                          </span>
                        </div>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <form
              onSubmit={handleAddTrack}
              className="mt-5 space-y-3 border-t border-hairline pt-4"
            >
              <h3 className="text-[12px] font-semibold uppercase tracking-[0.04em] text-ink-subtle">
                Add Track
              </h3>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="track-name-input"
                    className="block text-[12px] font-medium text-ink-muted"
                  >
                    Track Name
                  </label>
                  <input
                    id="track-name-input"
                    type="text"
                    value={trackName}
                    onChange={(e) => setTrackName(e.target.value)}
                    placeholder="e.g. Midnight Drift"
                    className="text-input mt-1.5"
                  />
                </div>

                <div>
                  <label
                    htmlFor="track-category-input"
                    className="block text-[12px] font-medium text-ink-muted"
                  >
                    Category
                  </label>
                  <input
                    id="track-category-input"
                    type="text"
                    value={trackCategory}
                    onChange={(e) => setTrackCategory(e.target.value)}
                    placeholder="High Tempo"
                    className="text-input mt-1.5"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="track-path-input"
                  className="block text-[12px] font-medium text-ink-muted"
                >
                  Local Audio File Path (.mp3 / .wav)
                </label>
                <input
                  id="track-path-input"
                  type="text"
                  value={trackPath}
                  onChange={(e) => setTrackPath(e.target.value)}
                  placeholder="/Users/milos-dev/Music/highlight_beat.mp3"
                  className="text-input mt-1.5 font-mono text-[12px]"
                />
              </div>

              <button
                type="submit"
                disabled={isAddingTrack}
                className="button-secondary"
              >
                {isAddingTrack ? (
                  <Loader2
                    className="h-3.5 w-3.5 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Add Track to Locker</span>
              </button>
            </form>
          </div>
        </div>

        {/* Right: Audio Mix + Capture & Recovery Settings */}
        <form
          onSubmit={handleSaveSettings}
          className="linear-card flex flex-col justify-between gap-5 p-4 sm:p-5 xl:col-span-6"
        >
          <div className="space-y-5">
            <div>
              <h2 className="flex items-center gap-2 text-[14px] font-semibold tracking-[-0.01em] text-ink">
                <Sliders
                  className="h-4 w-4 text-ink-subtle"
                  aria-hidden="true"
                />
                <span>Audio Mix &amp; Capture Settings</span>
              </h2>
              <p className="mt-0.5 text-[12px] text-ink-subtle">
                Applied automatically to exported 9:16 single plays and
                montages.
              </p>
            </div>

            {/* Audio Mix Card */}
            <div className="linear-card-elevated space-y-4 p-4">
              <div className="flex items-center gap-2 text-[12px] font-semibold text-ink">
                <Volume2
                  className="h-3.5 w-3.5 text-ink-subtle"
                  aria-hidden="true"
                />
                <span>Audio Mix</span>
              </div>

              <div>
                <div className="flex items-center justify-between text-[12px]">
                  <label
                    htmlFor="game-audio-volume-slider"
                    className="font-medium text-ink-muted"
                  >
                    Game Audio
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
            </div>

            {/* Capture & Recovery Toggles */}
            <div className="linear-card-elevated space-y-3 p-4">
              <label className="flex min-h-10 cursor-pointer items-center justify-between gap-3 text-[12px] font-medium text-ink">
                <div>
                  <p>Top-Band @jnrgames1 Watermark</p>
                  <p className="text-[11px] font-normal text-ink-subtle">
                    Places a subtle handle badge in the upper band of 9:16
                    exports.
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

              <label className="flex min-h-10 cursor-pointer items-center justify-between gap-3 border-t border-hairline pt-3 text-[12px] font-medium text-ink">
                <div>
                  <p>Flight Recorder Telemetry (.jsonl)</p>
                  <p className="text-[11px] font-normal text-ink-subtle">
                    Saves lightweight match event logs for deterministic replay.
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
            </div>

            {/* Paths & Endpoints */}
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
                  Library Directory
                </label>
                <input
                  id="library-dir-input"
                  type="text"
                  value={draft.library_dir}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      library_dir: e.target.value,
                    }))
                  }
                  className="text-input mt-1.5 font-mono text-[12px]"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="riot-api-url-input"
                  className="block text-[12px] font-medium text-ink-muted"
                >
                  Riot Live Client URL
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

          <button
            type="submit"
            disabled={isSaving}
            className="button-primary w-full"
          >
            {isSaving ? (
              <>
                <Loader2
                  className="h-3.5 w-3.5 animate-spin"
                  aria-hidden="true"
                />
                <span>Saving Settings…</span>
              </>
            ) : (
              <>
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Save Settings</span>
              </>
            )}
          </button>
        </form>
      </div>
    </section>
  );
}
