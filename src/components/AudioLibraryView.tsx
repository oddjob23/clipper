import { useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Disc3,
  FolderOpen,
  Link2,
  Loader2,
  Music,
  Plus,
  Scissors,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  addMusicTrack,
  deleteMusicTrack,
  extractAudioFromSource,
  pickMediaFiles,
} from "../lib/bridge";
import { formatClockDuration, formatSeconds } from "../lib/format";
import type { MusicTrack } from "../types/contracts";

interface AudioLibraryViewProps {
  musicTracks: MusicTrack[];
  onTracksUpdated: () => Promise<void>;
  onUseInEditor: (track: MusicTrack) => void;
  onNotify: (message: string) => void;
}

export function AudioLibraryView({
  musicTracks,
  onTracksUpdated,
  onUseInEditor,
  onNotify,
}: AudioLibraryViewProps) {
  const [addPanelOpen, setAddPanelOpen] = useState(false);
  const [addMode, setAddMode] = useState<"extract" | "file">("extract");

  // Extract from URL or montage MP4
  const [extractSource, setExtractSource] = useState("");
  const [extractName, setExtractName] = useState("");
  const [extractCategory, setExtractCategory] = useState("Sniper Montage");
  const [isExtracting, setIsExtracting] = useState(false);

  // Import existing local .mp3 / .wav
  const [trackName, setTrackName] = useState("");
  const [trackPath, setTrackPath] = useState("");
  const [trackCategory, setTrackCategory] = useState("High Tempo");
  const [isAddingFile, setIsAddingFile] = useState(false);

  const [deletingId, setDeletingId] = useState<string | null>(null);

  const handleExtractAudio = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!extractSource.trim()) {
      onNotify("Paste a YouTube Short URL or local video path to extract audio.");
      return;
    }
    setIsExtracting(true);
    try {
      const added = await extractAudioFromSource(
        extractSource.trim(),
        extractName.trim(),
        extractCategory.trim() || "Extracted"
      );
      setExtractSource("");
      setExtractName("");
      await onTracksUpdated();
      setAddPanelOpen(false);
      onNotify(`Extracted "${added.name}" into Audio Library.`);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed extracting audio."
      );
    } finally {
      setIsExtracting(false);
    }
  };

  const handleAddAudioFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trackName.trim() || !trackPath.trim()) {
      onNotify("Provide both a track name and local audio file path.");
      return;
    }
    setIsAddingFile(true);
    try {
      const added = await addMusicTrack(
        trackName.trim(),
        trackPath.trim(),
        trackCategory.trim() || "High Tempo"
      );
      setTrackName("");
      setTrackPath("");
      await onTracksUpdated();
      setAddPanelOpen(false);
      onNotify(`Added "${added.name}" to Audio Library.`);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to import audio file."
      );
    } finally {
      setIsAddingFile(false);
    }
  };

  const handleDeleteTrack = async (track: MusicTrack) => {
    setDeletingId(track.id);
    try {
      await deleteMusicTrack(track.id);
      await onTracksUpdated();
      onNotify(`Removed "${track.name}" from Audio Library.`);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed deleting audio track."
      );
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <section className="space-y-4">
      {/* Header Bar */}
      <div className="linear-card flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-hairline bg-surface-2 text-primary">
            <Disc3 className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-ink">
                Audio Library
              </h2>
              <span className="status-badge tabular-nums">
                {musicTracks.length} track
                {musicTracks.length === 1 ? "" : "s"}
              </span>
            </div>
            <p className="mt-0.5 text-[12px] text-ink-subtle">
              Shared across Clips (Quick Render), Editor (A1 track), and
              Montages.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setAddPanelOpen((prev) => !prev)}
          aria-expanded={addPanelOpen}
          className="button-primary shrink-0 whitespace-nowrap"
        >
          <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Add Audio</span>
          {addPanelOpen ? (
            <ChevronUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* Collapsible Extract / Import Drawer */}
      {addPanelOpen && (
        <div className="linear-card space-y-4 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline pb-3">
            <div>
              <h3 className="text-[13px] font-semibold text-ink">
                Pull Music From a Short or Import Local Audio
              </h3>
              <p className="mt-0.5 text-[12px] text-ink-subtle">
                Extracts loudness-normalized MP3 audio with automatic beat-drop
                detection.
              </p>
            </div>

            <div
              role="tablist"
              aria-label="Audio import mode"
              className="inline-flex rounded-md border border-hairline bg-canvas p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={addMode === "extract"}
                onClick={() => setAddMode("extract")}
                className={`min-h-8 shrink-0 whitespace-nowrap rounded-sm px-3 py-1 text-[12px] font-medium transition-colors ${
                  addMode === "extract"
                    ? "bg-surface-2 text-ink"
                    : "text-ink-subtle hover:text-ink-muted"
                }`}
              >
                Extract from Short / URL
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={addMode === "file"}
                onClick={() => setAddMode("file")}
                className={`min-h-8 shrink-0 whitespace-nowrap rounded-sm px-3 py-1 text-[12px] font-medium transition-colors ${
                  addMode === "file"
                    ? "bg-surface-2 text-ink"
                    : "text-ink-subtle hover:text-ink-muted"
                }`}
              >
                Import Audio File
              </button>
            </div>
          </div>

          {addMode === "extract" ? (
            <form onSubmit={handleExtractAudio} className="space-y-3">
              <div>
                <label
                  htmlFor="extract-audio-source"
                  className="block text-[12px] font-medium text-ink-muted"
                >
                  YouTube Short URL or Local Montage (.mp4) Path
                </label>
                <div className="mt-1.5 flex items-center gap-2">
                  <div className="relative flex-1">
                    <Link2
                      className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-tertiary"
                      aria-hidden="true"
                    />
                    <input
                      id="extract-audio-source"
                      type="text"
                      value={extractSource}
                      onChange={(e) => setExtractSource(e.target.value)}
                      placeholder="https://www.youtube.com/shorts/... or /path/to/montage.mp4"
                      className="text-input pl-9 text-[12px]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      void pickMediaFiles({
                        title: "Choose Video or Audio Source",
                        multiple: false,
                        extensions: ["mp4", "mov", "mkv", "webm", "mp3", "wav"],
                        filterName: "Media Files",
                      }).then((files) => {
                        if (files[0]) setExtractSource(files[0]);
                      });
                    }}
                    className="button-secondary min-h-9 shrink-0 whitespace-nowrap px-3 text-[12px]"
                  >
                    <FolderOpen
                      className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
                      aria-hidden="true"
                    />
                    <span>Browse…</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="extract-audio-name"
                    className="block text-[12px] font-medium text-ink-muted"
                  >
                    Track Title (optional)
                  </label>
                  <input
                    id="extract-audio-name"
                    type="text"
                    value={extractName}
                    onChange={(e) => setExtractName(e.target.value)}
                    placeholder="Auto-fills from video title"
                    className="text-input mt-1.5 text-[12px]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="extract-audio-category"
                    className="block text-[12px] font-medium text-ink-muted"
                  >
                    Vibe / Category
                  </label>
                  <input
                    id="extract-audio-category"
                    type="text"
                    value={extractCategory}
                    onChange={(e) => setExtractCategory(e.target.value)}
                    placeholder="Sniper Montage"
                    className="text-input mt-1.5 text-[12px]"
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={isExtracting}
                  className="button-primary shrink-0 whitespace-nowrap"
                >
                  {isExtracting ? (
                    <>
                      <Loader2
                        className="h-3.5 w-3.5 shrink-0 animate-spin"
                        aria-hidden="true"
                      />
                      <span>Extracting Audio…</span>
                    </>
                  ) : (
                    <>
                      <Sparkles
                        className="h-3.5 w-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span>Extract Track</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleAddAudioFile} className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="import-audio-name"
                    className="block text-[12px] font-medium text-ink-muted"
                  >
                    Track Title
                  </label>
                  <input
                    id="import-audio-name"
                    type="text"
                    value={trackName}
                    onChange={(e) => setTrackName(e.target.value)}
                    placeholder="e.g. Dark Cosmic Phonk"
                    className="text-input mt-1.5 text-[12px]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="import-audio-category"
                    className="block text-[12px] font-medium text-ink-muted"
                  >
                    Vibe / Category
                  </label>
                  <input
                    id="import-audio-category"
                    type="text"
                    value={trackCategory}
                    onChange={(e) => setTrackCategory(e.target.value)}
                    placeholder="High Tempo"
                    className="text-input mt-1.5 text-[12px]"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="import-audio-path"
                  className="block text-[12px] font-medium text-ink-muted"
                >
                  Local Audio File Path (.mp3 / .wav)
                </label>
                <div className="mt-1.5 flex items-center gap-2">
                  <input
                    id="import-audio-path"
                    type="text"
                    value={trackPath}
                    onChange={(e) => setTrackPath(e.target.value)}
                    placeholder="C:\Music\sniper_theme.mp3"
                    className="text-input flex-1 font-mono text-[12px]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      void pickMediaFiles({
                        title: "Choose Audio File",
                        multiple: false,
                        extensions: ["mp3", "wav", "m4a", "flac", "ogg"],
                        filterName: "Audio Files",
                      }).then((files) => {
                        if (files[0]) {
                          setTrackPath(files[0]);
                          if (!trackName.trim()) {
                            const stem =
                              files[0]
                                .split(/[/\\]/)
                                .pop()
                                ?.replace(/\.[^/.]+$/, "") ?? "";
                            if (stem) setTrackName(stem);
                          }
                        }
                      });
                    }}
                    className="button-secondary min-h-9 shrink-0 whitespace-nowrap px-3 text-[12px]"
                  >
                    <FolderOpen
                      className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
                      aria-hidden="true"
                    />
                    <span>Browse…</span>
                  </button>
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={isAddingFile}
                  className="button-primary shrink-0 whitespace-nowrap"
                >
                  {isAddingFile ? (
                    <>
                      <Loader2
                        className="h-3.5 w-3.5 shrink-0 animate-spin"
                        aria-hidden="true"
                      />
                      <span>Adding Track…</span>
                    </>
                  ) : (
                    <>
                      <Plus
                        className="h-3.5 w-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span>Save Audio File</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* Audio Track Grid */}
      {musicTracks.length === 0 ? (
        <div className="linear-card p-10 text-center">
          <Music
            className="mx-auto h-7 w-7 text-ink-tertiary"
            aria-hidden="true"
          />
          <p className="mt-3 text-[13px] font-medium text-ink">
            No audio tracks yet
          </p>
          <p className="mt-1 text-[12px] text-ink-subtle">
            Click Add Audio to pull music directly from a past Short or import an
            MP3/WAV file.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {musicTracks.map((track) => {
            const isDeleting = deletingId === track.id;
            return (
              <div
                key={track.id}
                className="linear-card flex flex-col justify-between gap-3 p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-[13px] font-semibold text-ink">
                        {track.name}
                      </p>
                      <span className="shrink-0 rounded-xs border border-hairline bg-surface-2 px-2 py-0.5 text-[10px] font-medium text-ink-muted">
                        {track.category}
                      </span>
                    </div>
                    <p className="mt-1 text-[12px] text-ink-subtle tabular-nums font-mono">
                      {formatClockDuration(track.duration_sec)} · Beat drop at{" "}
                      {formatSeconds(track.beat_drop_offset_sec)}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onUseInEditor(track)}
                      className="button-secondary min-h-8 shrink-0 whitespace-nowrap px-2.5 py-1 text-[12px]"
                    >
                      <Scissors
                        className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
                        aria-hidden="true"
                      />
                      <span>Use in Editor</span>
                    </button>

                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={() => void handleDeleteTrack(track)}
                      aria-label={`Remove ${track.name}`}
                      title={`Remove ${track.name}`}
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-hairline bg-surface-1 text-ink-subtle transition-colors hover:border-hairline-strong hover:text-ink disabled:opacity-50"
                    >
                      {isDeleting ? (
                        <Loader2
                          className="h-3.5 w-3.5 animate-spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                {track.media_url ? (
                  <audio
                    controls
                    preload="metadata"
                    src={track.media_url}
                    className="h-9 w-full"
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
                    <span className="shrink-0 text-ink-tertiary">Ready</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
