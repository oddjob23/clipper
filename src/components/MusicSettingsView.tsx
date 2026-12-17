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
  // Add Track form state
  const [trackName, setTrackName] = useState("");
  const [trackPath, setTrackPath] = useState("");
  const [trackCategory, setTrackCategory] = useState("Sniper Hype");
  const [isAddingTrack, setIsAddingTrack] = useState(false);

  // Settings form state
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
        trackCategory.trim() || "Sniper Hype"
      );
      setTrackName("");
      setTrackPath("");
      await onTracksUpdated();
      onNotify(`Added "${added.name}" to Music Locker.`);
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
        next_sniper_part_number: Math.max(
          1,
          Math.round(draft.next_sniper_part_number) || 1
        ),
      });
      await onSettingsUpdated();
      onNotify("Studio audio mix and export settings saved.");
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
    <section className="space-y-5">
      <div className="virtuoso-panel rounded-[20px] p-4 sm:p-5">
        <h1 className="text-xl font-semibold tracking-tight text-zinc-100">
          Music Locker &amp; Studio Settings
        </h1>
        <p className="mt-0.5 text-sm text-zinc-400">
          Curate royalty-free montage tracks, balance League gameplay vs. music
          levels, and manage `@jnrgames1` watermark &amp; Sniper Part numbering.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Left: Music Locker + Add Track */}
        <div className="space-y-5 xl:col-span-6">
          <div className="virtuoso-panel rounded-[20px] p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-base font-semibold text-zinc-100">
                <Disc3 className="h-4 w-4 text-[#D4AF37]" aria-hidden="true" />
                <span>Music Locker</span>
              </h2>
              <span className="tabular-nums text-xs text-zinc-400">
                {musicTracks.length} track{musicTracks.length === 1 ? "" : "s"}
              </span>
            </div>

            {musicTracks.length === 0 ? (
              <div className="virtuoso-subpanel mt-4 rounded-[14px] p-6 text-center text-xs text-zinc-400">
                No tracks in Music Locker yet. Add a local MP3/WAV below.
              </div>
            ) : (
              <ul className="mt-4 space-y-3">
                {musicTracks.map((track) => (
                  <li
                    key={track.id}
                    className="virtuoso-subpanel rounded-[14px] p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-zinc-100">
                          {track.name}
                        </p>
                        <p className="mt-0.5 text-xs text-zinc-400">
                          {track.category} ·{" "}
                          <span className="tabular-nums">
                            {formatClockDuration(track.duration_sec)}
                          </span>{" "}
                          · Beat drop at{" "}
                          <span className="tabular-nums text-[#D4AF37]">
                            {formatSeconds(track.beat_drop_offset_sec)}
                          </span>
                        </p>
                      </div>
                      <span className="rounded-md bg-[#D4AF37]/15 px-2 py-0.5 text-[11px] font-medium text-[#D4AF37]">
                        {track.category}
                      </span>
                    </div>

                    <div className="mt-3">
                      {track.media_url ? (
                        <audio
                          controls
                          preload="metadata"
                          src={track.media_url}
                          className="h-10 w-full"
                        />
                      ) : (
                        <div className="flex min-h-10 items-center justify-between gap-2 rounded-xl bg-black/30 px-3 py-2 text-[11px] text-zinc-400">
                          <span className="flex items-center gap-1.5 truncate">
                            <Music
                              className="h-3.5 w-3.5 shrink-0 text-[#D4AF37]"
                              aria-hidden="true"
                            />
                            <span className="truncate">{track.file_path}</span>
                          </span>
                          <span className="shrink-0 text-zinc-500">
                            Local audio ready
                          </span>
                        </div>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {/* Add Local Track Form */}
            <form
              onSubmit={handleAddTrack}
              className="mt-5 space-y-3 border-t border-white/8 pt-4"
            >
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Add Local Track
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="track-name-input"
                    className="block text-xs font-medium text-zinc-300"
                  >
                    Track Name
                  </label>
                  <input
                    id="track-name-input"
                    type="text"
                    value={trackName}
                    onChange={(e) => setTrackName(e.target.value)}
                    placeholder="e.g. Virtuoso Finale"
                    className="mt-1 min-h-10 w-full rounded-xl bg-[#0B0C10] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 ring-1 ring-white/12"
                  />
                </div>
                <div>
                  <label
                    htmlFor="track-category-input"
                    className="block text-xs font-medium text-zinc-300"
                  >
                    Category
                  </label>
                  <input
                    id="track-category-input"
                    type="text"
                    value={trackCategory}
                    onChange={(e) => setTrackCategory(e.target.value)}
                    placeholder="Sniper Hype"
                    className="mt-1 min-h-10 w-full rounded-xl bg-[#0B0C10] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 ring-1 ring-white/12"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="track-path-input"
                  className="block text-xs font-medium text-zinc-300"
                >
                  Local Audio File Path (.mp3 / .wav)
                </label>
                <input
                  id="track-path-input"
                  type="text"
                  value={trackPath}
                  onChange={(e) => setTrackPath(e.target.value)}
                  placeholder="/Users/milos-dev/Music/sniper_beat.mp3"
                  className="mt-1 min-h-10 w-full rounded-xl bg-[#0B0C10] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 ring-1 ring-white/12"
                />
              </div>

              <button
                type="submit"
                disabled={isAddingTrack}
                className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[#D4AF37] px-4 py-2 text-xs font-semibold text-[#0B0C10] transition-transform hover:bg-[#e1be49] active:scale-[0.96] disabled:opacity-60"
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

        {/* Right: Audio Mix, Watermark, Counter & Paths */}
        <form
          onSubmit={handleSaveSettings}
          className="virtuoso-panel flex flex-col justify-between rounded-[20px] p-4 sm:p-5 xl:col-span-6"
        >
          <div className="space-y-5">
            <div>
              <h2 className="flex items-center gap-2 text-base font-semibold text-zinc-100">
                <Sliders
                  className="h-4 w-4 text-[#D4AF37]"
                  aria-hidden="true"
                />
                <span>Audio Mix &amp; Export Branding</span>
              </h2>
              <p className="mt-0.5 text-xs text-zinc-400">
                Applied to rendered 9:16 single plays and Sniper Montages.
              </p>
            </div>

            {/* Game Audio vs Music Mix Sliders */}
            <div className="virtuoso-subpanel space-y-4 rounded-[16px] p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
                <Volume2
                  className="h-3.5 w-3.5 text-[#D4AF37]"
                  aria-hidden="true"
                />
                <span>Game Audio vs. Music Balance</span>
              </div>

              <div>
                <div className="flex items-center justify-between text-xs">
                  <label
                    htmlFor="game-audio-volume-slider"
                    className="font-medium text-zinc-300"
                  >
                    League Game Audio Volume
                  </label>
                  <span className="tabular-nums font-semibold text-zinc-100">
                    {gamePct}%
                  </span>
                </div>
                <input
                  id="game-audio-volume-slider"
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={draft.game_audio_volume}
                  aria-valuetext={`${gamePct}%`}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      game_audio_volume: parseFloat(e.target.value),
                    }))
                  }
                  className="virtuoso-range mt-1"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-xs">
                  <label
                    htmlFor="music-audio-volume-slider"
                    className="font-medium text-zinc-300"
                  >
                    Montage Music Volume
                  </label>
                  <span className="tabular-nums font-semibold text-[#D4AF37]">
                    {musicPct}%
                  </span>
                </div>
                <input
                  id="music-audio-volume-slider"
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={draft.music_audio_volume}
                  aria-valuetext={`${musicPct}%`}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      music_audio_volume: parseFloat(e.target.value),
                    }))
                  }
                  className="virtuoso-range range-crimson mt-1"
                />
              </div>
            </div>

            {/* Watermark + Next Sniper Part Number */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="virtuoso-subpanel flex min-h-10 cursor-pointer items-center justify-between gap-3 rounded-[14px] px-4 py-3 text-xs font-medium text-zinc-200">
                <div>
                  <span className="block font-semibold text-zinc-100">
                    Subtle Top-Band @jnrgames1 Watermark
                  </span>
                  <span className="mt-0.5 block text-[11px] text-zinc-400">
                    Keep gameplay center clean
                  </span>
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
                  className="h-4 w-4 shrink-0 accent-[#D4AF37]"
                />
              </label>

              <div className="virtuoso-subpanel rounded-[14px] px-4 py-3">
                <label
                  htmlFor="next-sniper-part-input"
                  className="block text-xs font-semibold text-zinc-100"
                >
                  Next Sniper Part Number
                </label>
                <input
                  id="next-sniper-part-input"
                  type="number"
                  min={1}
                  value={draft.next_sniper_part_number}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      next_sniper_part_number: Math.max(
                        1,
                        parseInt(e.target.value, 10) || 1
                      ),
                    }))
                  }
                  className="tabular-nums mt-1.5 min-h-10 w-full rounded-xl bg-[#0B0C10] px-3 py-2 text-xs font-semibold text-[#D4AF37] ring-1 ring-white/12"
                />
              </div>
            </div>

            {/* Flight Recorder & Paths */}
            <div className="virtuoso-subpanel space-y-3 rounded-[14px] p-4">
              <label className="flex min-h-10 cursor-pointer items-center justify-between gap-3 text-xs font-medium text-zinc-200">
                <span>Enable Flight Recorder (.jsonl match telemetry)</span>
                <input
                  type="checkbox"
                  checked={draft.flight_recorder_enabled}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      flight_recorder_enabled: e.target.checked,
                    }))
                  }
                  className="h-4 w-4 accent-[#D4AF37]"
                />
              </label>

              <div>
                <label
                  htmlFor="library-dir-input"
                  className="block text-xs font-medium text-zinc-300"
                >
                  Clip Library Directory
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
                  className="mt-1 min-h-10 w-full rounded-xl bg-[#0B0C10] px-3 py-2 text-xs text-zinc-100 ring-1 ring-white/12"
                />
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={isSaving}
            className="mt-5 inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#C83E4D] px-4 py-2.5 text-xs font-semibold text-white shadow-lg shadow-[#C83E4D]/25 transition-transform hover:bg-[#d64a59] active:scale-[0.96] disabled:opacity-60"
          >
            {isSaving ? (
              <>
                <Loader2
                  className="h-4 w-4 animate-spin"
                  aria-hidden="true"
                />
                <span>Saving Settings…</span>
              </>
            ) : (
              <>
                <Save className="h-4 w-4" aria-hidden="true" />
                <span>Save Studio Settings</span>
              </>
            )}
          </button>
        </form>
      </div>
    </section>
  );
}
