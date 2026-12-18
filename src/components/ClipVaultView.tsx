import { useEffect, useMemo, useRef, useState } from "react";
import {
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Eye,
  Film,
  FolderOpen,
  ImagePlus,
  Link2,
  Loader2,
  MessageSquare,
  Minus,
  Music,
  Plus,
  Radio,
  Save,
  Scissors,
  Search,
  Share2,
  Sparkles,
  ThumbsUp,
  Trash2,
  X,
} from "lucide-react";
import {
  EDIT_TEMPLATE_OPTIONS,
  applyClipTemplate,
  deleteClip,
  exportClipCover,
  formatClipHeading,
  importEditedShorts,
  importRawClips,
  importYoutubeShort,
  openPathInExplorer,
  pickMediaFiles,
  runDemoRecoverEditedMontage,
  setClipThumbnail,
  triggerInstantReplay,
  updateClipMetadata,
} from "../lib/bridge";
import { copyToClipboard, formatSeconds, formatTagLabel } from "../lib/format";
import type {
  ClipFilter,
  ClipRecord,
  CoverExportResult,
  EditTemplate,
  MusicTrack,
  PlayTag,
  RecoveredShortImportResult,
} from "../types/contracts";

interface ClipVaultViewProps {
  clips: ClipRecord[];
  musicTracks: MusicTrack[];
  filter: ClipFilter;
  chamberClipIds: string[];
  importPanelOpen: boolean;
  onSetImportPanelOpen: (open: boolean) => void;
  onFilterChange: (next: ClipFilter) => void;
  onClipsUpdated: () => Promise<void>;
  onAddToChamber: (clip: ClipRecord) => void;
  onOpenInEditor: (clip: ClipRecord) => void;
  onNotify: (message: string) => void;
}

const TAG_FILTERS: { value: PlayTag | null; label: string }[] = [
  { value: null, label: "All" },
  { value: "curtain_call", label: "Ult / Sniper" },
  { value: "solo1v1", label: "1v1" },
  { value: "clutch_low_hp", label: "Clutch" },
  { value: "multikill", label: "Multikill" },
  { value: "recovered", label: "Recovered" },
];

const EDITABLE_METADATA_TAGS: { value: PlayTag; label: string }[] = [
  { value: "curtain_call", label: "Ult / Sniper" },
  { value: "solo1v1", label: "1v1 Solo" },
  { value: "clutch_low_hp", label: "Low-HP Clutch" },
  { value: "multikill", label: "Multikill" },
  { value: "objective_steal", label: "Objective Steal" },
];

function displayTagLabel(tag: PlayTag): string {
  if (tag === "curtain_call") return "Ult / Sniper";
  if (tag === "clutch_low_hp") return "Clutch";
  return formatTagLabel(tag);
}

export function ClipVaultView({
  clips,
  musicTracks,
  filter,
  chamberClipIds,
  importPanelOpen,
  onSetImportPanelOpen,
  onFilterChange,
  onClipsUpdated,
  onAddToChamber,
  onOpenInEditor,
  onNotify,
}: ClipVaultViewProps) {
  const [selectedClipId, setSelectedClipId] = useState<string | null>(
    clips[0]?.id ?? null
  );
  const [previewMode, setPreviewMode] = useState<"rendered" | "raw">(
    "rendered"
  );
  const [showYtSafeZone, setShowYtSafeZone] = useState(true);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(10);
  const [selectedTemplate, setSelectedTemplate] =
    useState<EditTemplate>("jnr_signature");
  const [selectedMusicTrackId, setSelectedMusicTrackId] = useState<string>(
    musicTracks[0]?.id ?? ""
  );
  const [musicOffsetSec, setMusicOffsetSec] = useState(0);
  const [previewCurrentSec, setPreviewCurrentSec] = useState(0);
  const [isRenderingShort, setIsRenderingShort] = useState(false);
  const [isExportingCover, setIsExportingCover] = useState(false);
  const [lastCoverExport, setLastCoverExport] =
    useState<CoverExportResult | null>(null);
  const [isUpdatingThumb, setIsUpdatingThumb] = useState(false);
  const [isDeletingClip, setIsDeletingClip] = useState(false);
  const [isSendingReplay, setIsSendingReplay] = useState(false);

  const [metaEnemyChampion, setMetaEnemyChampion] = useState("");
  const [metaTags, setMetaTags] = useState<PlayTag[]>([]);
  const [metaTitle, setMetaTitle] = useState("");
  const [isSavingMetadata, setIsSavingMetadata] = useState(false);
  const [copiedClipId, setCopiedClipId] = useState<string | null>(null);

  // Inline Import & Recovery panel state
  const [importMode, setImportMode] = useState<"raw" | "url" | "paths">("raw");
  const [rawPathsText, setRawPathsText] = useState("");
  const [ytUrl, setYtUrl] = useState("");
  const [pathsText, setPathsText] = useState("");
  const [splitMontageCuts, setSplitMontageCuts] = useState(true);
  const [isRecovering, setIsRecovering] = useState(false);
  const [recoveryResults, setRecoveryResults] = useState<
    RecoveredShortImportResult[]
  >([]);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);

  const urlInputRef = useRef<HTMLInputElement>(null);
  const hasSeededTrackRef = useRef(musicTracks.length > 0);

  useEffect(() => {
    if (importPanelOpen && importMode === "url") {
      urlInputRef.current?.focus();
    }
  }, [importPanelOpen, importMode]);

  const selectedClip = useMemo(() => {
    if (clips.length === 0) return null;
    return clips.find((c) => c.id === selectedClipId) ?? clips[0];
  }, [clips, selectedClipId]);

  useEffect(() => {
    if (selectedClip) {
      setTrimStart(selectedClip.trim_start_sec);
      setTrimEnd(selectedClip.trim_end_sec);
      setMusicOffsetSec(0);
      setPreviewCurrentSec(0);
      setLastCoverExport(null);
      setSelectedTemplate(selectedClip.edit_template ?? "jnr_signature");
      setSelectedMusicTrackId(
        selectedClip.preserve_original_audio ? "" : musicTracks[0]?.id ?? ""
      );
      setMetaEnemyChampion(selectedClip.enemy_champion ?? "");
      setMetaTags(selectedClip.tags);
      setMetaTitle(selectedClip.suggested_title);
    }
    // Only reset editor state when switching to a different clip ID
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedClip?.id]);

  useEffect(() => {
    if (selectedClip) {
      setTrimStart(selectedClip.trim_start_sec);
      setTrimEnd(selectedClip.trim_end_sec);
    }
  }, [selectedClip?.duration_sec, selectedClip?.trim_start_sec, selectedClip?.trim_end_sec]);

  useEffect(() => {
    if (!hasSeededTrackRef.current && musicTracks.length > 0) {
      hasSeededTrackRef.current = true;
      if (selectedClip && !selectedClip.preserve_original_audio) {
        setSelectedMusicTrackId(musicTracks[0].id);
      }
    } else if (
      selectedMusicTrackId &&
      !musicTracks.some((t) => t.id === selectedMusicTrackId)
    ) {
      setSelectedMusicTrackId("");
    }
  }, [musicTracks, selectedMusicTrackId, selectedClip]);

  const activeMediaUrl = useMemo(() => {
    if (!selectedClip) return null;
    return previewMode === "rendered"
      ? selectedClip.rendered_media_url ?? selectedClip.raw_media_url
      : selectedClip.raw_media_url ?? selectedClip.rendered_media_url;
  }, [previewMode, selectedClip]);

  const handleRenderShort = async () => {
    if (!selectedClip) return;
    setIsRenderingShort(true);
    try {
      const updated = await applyClipTemplate(
        selectedClip.id,
        selectedTemplate,
        selectedMusicTrackId,
        trimStart,
        trimEnd,
        musicOffsetSec > 0 ? musicOffsetSec : null
      );
      setSelectedClipId(updated.id);
      await onClipsUpdated();
      const trackLabel =
        musicTracks.find((t) => t.id === selectedMusicTrackId)?.name ??
        "Original Audio";
      onNotify(
        `Rendered 9:16 Short (${formatSeconds(trimStart)} – ${formatSeconds(trimEnd)}) with ${trackLabel}.`
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to render 9:16 Short."
      );
    } finally {
      setIsRenderingShort(false);
    }
  };

  const handleSnapBeatDrop = () => {
    if (!selectedClip) return;
    const track = musicTracks.find((t) => t.id === selectedMusicTrackId);
    if (!track) {
      onNotify("Pick a music track before snapping a beat drop.");
      return;
    }
    const trimLen = Math.max(0.5, trimEnd - trimStart);
    const targetInShortSec =
      previewCurrentSec > 0.2
        ? previewMode === "raw"
          ? Math.max(0.2, Math.min(trimLen, previewCurrentSec - trimStart))
          : Math.min(trimLen, previewCurrentSec)
        : Number((trimLen * 0.65).toFixed(1));
    const maxOffset = Math.max(0, track.duration_sec - 2);
    const nextOffset = Math.max(
      0,
      Math.min(
        maxOffset,
        Number((track.beat_drop_offset_sec - targetInShortSec).toFixed(1))
      )
    );
    setMusicOffsetSec(nextOffset);
    onNotify(
      `Snapped ${track.name} drop (${formatSeconds(
        track.beat_drop_offset_sec
      )}) to ${formatSeconds(targetInShortSec)} inside Short.`
    );
  };

  const handleExportCover = async () => {
    if (!selectedClip) return;
    setIsExportingCover(true);
    try {
      const trimLen = Math.max(0.5, trimEnd - trimStart);
      const captureSec =
        previewCurrentSec > 0.1
          ? previewMode === "raw"
            ? previewCurrentSec
            : Math.min(selectedClip.duration_sec, trimStart + previewCurrentSec)
          : Number((trimStart + trimLen * 0.65).toFixed(2));
      const aspect = previewMode === "raw" ? "stream_16x9" : "short_9x16";
      const res = await exportClipCover(selectedClip.id, captureSec, aspect);
      setLastCoverExport(res);
      onNotify(
        `Saved ${res.width}×${res.height} cover PNG at ${formatSeconds(
          res.time_sec
        )} → ${res.output_path.split(/[/\\]/).pop() ?? res.output_path}`
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to save cover PNG."
      );
    } finally {
      setIsExportingCover(false);
    }
  };

  const handleUseCoverAsThumbnail = async () => {
    if (!selectedClip || !lastCoverExport) return;
    setIsUpdatingThumb(true);
    try {
      await setClipThumbnail(selectedClip.id, lastCoverExport.output_path);
      await onClipsUpdated();
      onNotify("Updated clip card thumbnail from exported cover.");
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed updating thumbnail."
      );
    } finally {
      setIsUpdatingThumb(false);
    }
  };

  const handlePickThumbnail = async () => {
    if (!selectedClip) return;
    try {
      const picked = await pickMediaFiles({
        title: "Choose Clip Thumbnail",
        multiple: false,
        extensions: ["png", "jpg", "jpeg", "webp"],
        filterName: "Image Files",
      });
      if (!picked[0]) {
        onNotify("Choose a PNG/JPG image inside the desktop app or use Save Cover.");
        return;
      }
      setIsUpdatingThumb(true);
      await setClipThumbnail(selectedClip.id, picked[0]);
      await onClipsUpdated();
      onNotify("Updated clip thumbnail.");
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed setting custom thumbnail."
      );
    } finally {
      setIsUpdatingThumb(false);
    }
  };

  const handleDeleteSelectedClip = async () => {
    if (!selectedClip) return;
    setIsDeletingClip(true);
    try {
      await deleteClip(selectedClip.id);
      setLastCoverExport(null);
      setSelectedClipId(null);
      await onClipsUpdated();
      onNotify("Deleted clip from library.");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed deleting clip.");
    } finally {
      setIsDeletingClip(false);
    }
  };

  const handleReplayOnStream = async () => {
    if (!selectedClip) return;
    setIsSendingReplay(true);
    try {
      const updated = await triggerInstantReplay(selectedClip.id);
      onNotify(
        updated.instant_replay
          ? `Instant Replay queued on OBS overlay: ${updated.instant_replay.headline}`
          : "Instant Replay queued on OBS overlay."
      );
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : "Failed to trigger Instant Replay on stream."
      );
    } finally {
      setIsSendingReplay(false);
    }
  };

  const handleToggleMetaTag = (tag: PlayTag) => {
    setMetaTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const handleSaveMetadata = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedClip) return;
    setIsSavingMetadata(true);
    try {
      const nextEnemy = metaEnemyChampion.trim() || null;
      const nextTitle = metaTitle.trim() || selectedClip.suggested_title;
      const updated = await updateClipMetadata(
        selectedClip.id,
        nextEnemy,
        metaTags,
        nextTitle
      );
      setSelectedClipId(updated.id);
      await onClipsUpdated();
      onNotify(`Saved details for ${formatClipHeading(updated)}.`);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to save clip details."
      );
    } finally {
      setIsSavingMetadata(false);
    }
  };

  const handleCopyMetadata = async (clip: ClipRecord) => {
    const activeTitle = metaTitle.trim() || clip.suggested_title;
    const ok = await copyToClipboard(
      `${activeTitle}\n\n${clip.suggested_hashtags}`
    );
    if (ok) {
      setCopiedClipId(clip.id);
      onNotify("Copied Shorts title & hashtags.");
      window.setTimeout(() => {
        setCopiedClipId((curr) => (curr === clip.id ? null : curr));
      }, 1800);
    }
  };

  const handleImportUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = ytUrl.trim();
    if (!trimmed) {
      setRecoveryError("Enter a YouTube Short URL to import.");
      return;
    }
    setIsRecovering(true);
    setRecoveryError(null);
    try {
      const results = await importYoutubeShort(trimmed, splitMontageCuts);
      setRecoveryResults(results);
      await onClipsUpdated();
      const totalImported = results.reduce(
        (acc, r) => acc + r.imported_clips.length,
        0
      );
      if (results[0]?.imported_clips[0]) {
        setSelectedClipId(results[0].imported_clips[0].id);
      }
      setYtUrl("");
      onNotify(
        `Imported ${totalImported} clip${totalImported === 1 ? "" : "s"} from YouTube Short.`
      );
    } catch (err) {
      setRecoveryError(
        err instanceof Error ? err.message : "YouTube Short import failed."
      );
    } finally {
      setIsRecovering(false);
    }
  };

  const handleImportRawClips = async (e: React.FormEvent) => {
    e.preventDefault();
    const paths = rawPathsText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (paths.length === 0) {
      setRecoveryError("Select or paste at least one raw gameplay MP4 file path.");
      return;
    }
    setIsRecovering(true);
    setRecoveryError(null);
    try {
      const imported = await importRawClips(paths);
      await onClipsUpdated();
      if (imported[0]) {
        setSelectedClipId(imported[0].id);
      }
      setRawPathsText("");
      onNotify(
        `Imported ${imported.length} raw gameplay clip${imported.length === 1 ? "" : "s"}.`
      );
    } catch (err) {
      setRecoveryError(
        err instanceof Error ? err.message : "Raw gameplay import failed."
      );
    } finally {
      setIsRecovering(false);
    }
  };

  const handleBrowseRawFiles = async () => {
    const files = await pickMediaFiles({
      title: "Select Raw Gameplay Video(s)",
      multiple: true,
      extensions: ["mp4", "mov", "mkv", "webm"],
      filterName: "Video Files",
    });
    if (files.length > 0) {
      setRawPathsText((prev) =>
        [prev.trim(), ...files].filter(Boolean).join("\n")
      );
    }
  };

  const handleBrowseEditedShortFiles = async () => {
    const files = await pickMediaFiles({
      title: "Select Edited Short MP4(s)",
      multiple: true,
      extensions: ["mp4", "mov", "mkv", "webm"],
      filterName: "Video Files",
    });
    if (files.length > 0) {
      setPathsText((prev) =>
        [prev.trim(), ...files].filter(Boolean).join("\n")
      );
    }
  };

  const handleImportShorts = async (e: React.FormEvent) => {
    e.preventDefault();
    const paths = pathsText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (paths.length === 0) {
      setRecoveryError("Enter at least one local edited Short file path.");
      return;
    }
    setIsRecovering(true);
    setRecoveryError(null);
    try {
      const results = await importEditedShorts(paths, splitMontageCuts);
      setRecoveryResults(results);
      await onClipsUpdated();
      const totalImported = results.reduce(
        (acc, r) => acc + r.imported_clips.length,
        0
      );
      if (results[0]?.imported_clips[0]) {
        setSelectedClipId(results[0].imported_clips[0].id);
      }
      onNotify(
        `Recovered ${totalImported} clip${totalImported === 1 ? "" : "s"} from local Shorts.`
      );
    } catch (err) {
      setRecoveryError(
        err instanceof Error ? err.message : "Short recovery failed."
      );
    } finally {
      setIsRecovering(false);
    }
  };

  const handleDemoRecovery = async () => {
    setIsRecovering(true);
    setRecoveryError(null);
    try {
      const results = await runDemoRecoverEditedMontage();
      setRecoveryResults(results);
      await onClipsUpdated();
      const totalImported = results.reduce(
        (acc, r) => acc + r.imported_clips.length,
        0
      );
      if (results[0]?.imported_clips[0]) {
        setSelectedClipId(results[0].imported_clips[0].id);
      }
      onNotify(
        `Sample recovery extracted ${totalImported} gameplay segments.`
      );
    } catch (err) {
      setRecoveryError(
        err instanceof Error ? err.message : "Sample recovery failed."
      );
    } finally {
      setIsRecovering(false);
    }
  };

  const chamberSlotIndex = selectedClip
    ? chamberClipIds.indexOf(selectedClip.id)
    : -1;

  return (
    <section className="space-y-4">
      {/* Collapsible Import & Recover Short Drawer */}
      {importPanelOpen && (
        <div className="linear-card space-y-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline pb-3">
            <div>
              <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-ink">
                Import &amp; Recover Short
              </h2>
              <p className="mt-0.5 text-[12px] text-ink-subtle">
                Ingest a YouTube Short URL or split local 9:16 exports back into
                reusable clips.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <div
                role="tablist"
                aria-label="Import source mode"
                className="inline-flex rounded-md border border-hairline bg-canvas p-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={importMode === "raw"}
                  onClick={() => {
                    setImportMode("raw");
                    setRecoveryError(null);
                  }}
                  className={`min-h-8 shrink-0 whitespace-nowrap rounded-sm px-3 py-1 text-[12px] font-medium transition-colors ${
                    importMode === "raw"
                      ? "bg-surface-2 text-ink"
                      : "text-ink-subtle hover:text-ink-muted"
                  }`}
                >
                  Raw Gameplay MP4
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={importMode === "url"}
                  onClick={() => {
                    setImportMode("url");
                    setRecoveryError(null);
                  }}
                  className={`min-h-8 shrink-0 whitespace-nowrap rounded-sm px-3 py-1 text-[12px] font-medium transition-colors ${
                    importMode === "url"
                      ? "bg-surface-2 text-ink"
                      : "text-ink-subtle hover:text-ink-muted"
                  }`}
                >
                  YouTube URL
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={importMode === "paths"}
                  onClick={() => {
                    setImportMode("paths");
                    setRecoveryError(null);
                  }}
                  className={`min-h-8 shrink-0 whitespace-nowrap rounded-sm px-3 py-1 text-[12px] font-medium transition-colors ${
                    importMode === "paths"
                      ? "bg-surface-2 text-ink"
                      : "text-ink-subtle hover:text-ink-muted"
                  }`}
                >
                  Edited Shorts
                </button>
              </div>

              <button
                type="button"
                onClick={() => onSetImportPanelOpen(false)}
                aria-label="Collapse import panel"
                className="button-tertiary min-h-8 shrink-0 whitespace-nowrap px-2.5 text-[12px]"
              >
                <ChevronUp className="h-4 w-4" aria-hidden="true" />
                <span>Hide</span>
              </button>
            </div>
          </div>

          {importMode === "raw" ? (
            <form onSubmit={handleImportRawClips} className="space-y-3">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="raw-paths-input"
                    className="block text-[12px] font-medium text-ink-muted"
                  >
                    Raw 16:9 Gameplay MP4 / MOV Path(s) — preserves original audio &amp; framing
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleBrowseRawFiles()}
                    className="button-secondary min-h-7 shrink-0 whitespace-nowrap px-2.5 py-1 text-[11px]"
                  >
                    <FolderOpen
                      className="h-3 w-3 shrink-0 text-ink-subtle"
                      aria-hidden="true"
                    />
                    <span>Browse…</span>
                  </button>
                </div>
                <textarea
                  id="raw-paths-input"
                  rows={2}
                  value={rawPathsText}
                  onChange={(e) => setRawPathsText(e.target.value)}
                  placeholder="C:\Videos\jhin_match_highlight.mp4"
                  className="text-input mt-1.5 min-h-[68px] font-mono text-[12px]"
                />
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={isRecovering}
                  className="button-primary shrink-0 whitespace-nowrap"
                >
                  {isRecovering ? (
                    <>
                      <Loader2
                        className="h-3.5 w-3.5 shrink-0 animate-spin"
                        aria-hidden="true"
                      />
                      <span>Importing…</span>
                    </>
                  ) : (
                    <>
                      <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Import Gameplay</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          ) : importMode === "url" ? (
            <form onSubmit={handleImportUrl} className="space-y-3">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="flex-1">
                  <label
                    htmlFor="yt-short-url-input"
                    className="block text-[12px] font-medium text-ink-muted"
                  >
                    YouTube Short URL
                  </label>
                  <div className="relative mt-1.5">
                    <Link2
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-tertiary"
                      aria-hidden="true"
                    />
                    <input
                      ref={urlInputRef}
                      id="yt-short-url-input"
                      type="url"
                      value={ytUrl}
                      onChange={(e) => setYtUrl(e.target.value)}
                      placeholder="https://youtube.com/shorts/..."
                      className="text-input pl-10"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isRecovering}
                  className="button-primary shrink-0 whitespace-nowrap"
                >
                  {isRecovering ? (
                    <>
                      <Loader2
                        className="h-3.5 w-3.5 animate-spin"
                        aria-hidden="true"
                      />
                      <span>Importing…</span>
                    </>
                  ) : (
                    <>
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Import URL</span>
                    </>
                  )}
                </button>
              </div>

              <label className="inline-flex min-h-8 cursor-pointer items-center gap-2.5 text-[12px] text-ink-muted">
                <input
                  type="checkbox"
                  checked={splitMontageCuts}
                  onChange={(e) => setSplitMontageCuts(e.target.checked)}
                  className="h-4 w-4 accent-primary"
                />
                <span>Split montage cuts automatically</span>
              </label>
            </form>
          ) : (
            <form onSubmit={handleImportShorts} className="space-y-3">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="recover-paths-input"
                    className="block text-[12px] font-medium text-ink-muted"
                  >
                    Local Edited MP4 Path(s) — one per line
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleBrowseEditedShortFiles()}
                    className="button-secondary min-h-7 shrink-0 whitespace-nowrap px-2.5 py-1 text-[11px]"
                  >
                    <FolderOpen
                      className="h-3 w-3 shrink-0 text-ink-subtle"
                      aria-hidden="true"
                    />
                    <span>Browse…</span>
                  </button>
                </div>
                <textarea
                  id="recover-paths-input"
                  rows={2}
                  value={pathsText}
                  onChange={(e) => setPathsText(e.target.value)}
                  placeholder="C:\Videos\montage_part12.mp4"
                  className="text-input mt-1.5 min-h-[68px] font-mono text-[12px]"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex min-h-8 cursor-pointer items-center gap-2.5 text-[12px] text-ink-muted">
                  <input
                    type="checkbox"
                    checked={splitMontageCuts}
                    onChange={(e) => setSplitMontageCuts(e.target.checked)}
                    className="h-4 w-4 accent-primary"
                  />
                  <span>Split montage cuts automatically</span>
                </label>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDemoRecovery}
                    disabled={isRecovering}
                    className="button-secondary shrink-0 whitespace-nowrap"
                  >
                    <Sparkles
                      className="h-3.5 w-3.5 text-ink-subtle"
                      aria-hidden="true"
                    />
                    <span>Run Sample Recovery</span>
                  </button>

                  <button
                    type="submit"
                    disabled={isRecovering}
                    className="button-primary shrink-0 whitespace-nowrap"
                  >
                    {isRecovering ? (
                      <>
                        <Loader2
                          className="h-3.5 w-3.5 animate-spin"
                          aria-hidden="true"
                        />
                        <span>Importing…</span>
                      </>
                    ) : (
                      <span>Import Paths</span>
                    )}
                  </button>
                </div>
              </div>
            </form>
          )}

          {recoveryError && (
            <p
              role="alert"
              className="rounded-md border border-hairline-strong bg-surface-2 px-3 py-2 text-[12px] text-ink-muted"
            >
              {recoveryError}
            </p>
          )}

          {recoveryResults.length > 0 && (
            <div className="space-y-1 rounded-md border border-hairline bg-surface-2 p-3 text-[12px] text-ink-muted">
              {recoveryResults.map((res, idx) => (
                <div
                  key={`${res.source_path}-${idx}`}
                  className="flex flex-wrap items-center gap-2 tabular-nums"
                >
                  <span
                    className="h-2 w-2 rounded-full bg-success"
                    aria-hidden="true"
                  />
                  <span className="font-medium text-ink">
                    {res.imported_clips.length} segment
                    {res.imported_clips.length === 1 ? "" : "s"}
                  </span>
                  <span>recovered</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Clean Filter Bar */}
      <div className="linear-card flex flex-col gap-3 p-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          {TAG_FILTERS.map((item) => {
            const active = (filter.tag ?? null) === item.value;
            return (
              <button
                key={item.label}
                type="button"
                aria-pressed={active}
                onClick={() => onFilterChange({ ...filter, tag: item.value })}
                className={`min-h-8 shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-[12px] font-medium transition-colors active:scale-[0.96] ${
                  active
                    ? "border border-hairline-strong bg-surface-2 text-ink"
                    : "border border-transparent bg-canvas text-ink-subtle hover:text-ink-muted"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 sm:w-44 sm:flex-none">
            <label htmlFor="clip-enemy-search" className="sr-only">
              Filter by enemy champion
            </label>
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-tertiary"
              aria-hidden="true"
            />
            <input
              id="clip-enemy-search"
              type="search"
              value={filter.enemy_champion ?? ""}
              onChange={(e) =>
                onFilterChange({
                  ...filter,
                  enemy_champion: e.target.value || null,
                })
              }
              placeholder="Search champion…"
              className="text-input min-h-8 py-1 pl-9 text-[12px]"
            />
          </div>

          <button
            type="button"
            aria-pressed={filter.unused_only}
            onClick={() =>
              onFilterChange({ ...filter, unused_only: !filter.unused_only })
            }
            className={`inline-flex min-h-8 shrink-0 whitespace-nowrap items-center gap-2 rounded-md border px-3 py-1 text-[12px] font-medium transition-colors active:scale-[0.96] ${
              filter.unused_only
                ? "border-hairline-strong bg-surface-2 text-ink"
                : "border-hairline bg-canvas text-ink-subtle hover:text-ink-muted"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                filter.unused_only ? "bg-primary" : "bg-ink-tertiary"
              }`}
              aria-hidden="true"
            />
            <span>Unused only</span>
          </button>

          <button
            type="button"
            onClick={() => onSetImportPanelOpen(!importPanelOpen)}
            aria-expanded={importPanelOpen}
            className="button-secondary min-h-8 shrink-0 whitespace-nowrap py-1 text-[12px]"
          >
            <Download
              className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
              aria-hidden="true"
            />
            <span>Import</span>
            {importPanelOpen ? (
              <ChevronUp className="h-3.5 w-3.5 shrink-0 text-ink-subtle" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ink-subtle" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* 3-Pane Workspace */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Pane 1 (4/12): Clean Clip List */}
        <div className="linear-card flex flex-col p-3.5 xl:col-span-4">
          <div className="flex items-center justify-between gap-2 pb-3">
            <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-ink">
              Clip Library
            </h2>
            <span className="status-badge tabular-nums shrink-0">
              {clips.length} clip{clips.length === 1 ? "" : "s"}
            </span>
          </div>

          {clips.length === 0 ? (
            <div className="linear-well flex flex-col items-center justify-center p-8 text-center">
              <Film className="h-6 w-6 text-ink-tertiary" aria-hidden="true" />
              <p className="mt-2.5 text-[13px] font-medium text-ink">
                No clips match this filter
              </p>
              <p className="mt-1 text-[12px] text-ink-subtle">
                Click Simulate Match or Import a Short to get started.
              </p>
            </div>
          ) : (
            <ul className="max-h-[780px] space-y-2 overflow-y-auto pr-1">
              {clips.map((clip) => {
                const isSelected = selectedClip?.id === clip.id;
                const trimLen = Math.max(
                  0,
                  clip.trim_end_sec - clip.trim_start_sec
                );
                const slotPos = chamberClipIds.indexOf(clip.id);
                const isClutchHp = clip.min_hp_pct > 0 && clip.min_hp_pct < 35;

                return (
                  <li key={clip.id}>
                    <div
                      className={`relative rounded-lg border p-2.5 transition-colors ${
                        isSelected
                          ? "border-hairline-strong bg-surface-2"
                          : "border-hairline bg-surface-1 hover:bg-surface-2/60"
                      }`}
                    >
                      {isSelected && (
                        <span
                          aria-hidden="true"
                          className="absolute inset-y-2 left-0 w-0.5 rounded-r bg-primary"
                        />
                      )}

                      <button
                        type="button"
                        onClick={() => setSelectedClipId(clip.id)}
                        className="flex w-full items-start gap-3 text-left transition-transform active:scale-[0.99]"
                      >
                        <div className="relative aspect-video w-24 shrink-0 overflow-hidden rounded-sm bg-canvas">
                          {clip.thumbnail_url ? (
                            <img
                              src={clip.thumbnail_url}
                              alt={formatClipHeading(clip)}
                              className="img-hairline h-full w-full rounded-sm object-cover"
                            />
                          ) : (
                            <div className="img-hairline flex h-full w-full items-center justify-center rounded-sm bg-canvas px-1.5 text-center">
                              <span className="max-w-full truncate font-mono text-[10px] font-medium text-ink-muted">
                                {clip.enemy_champion?.trim() || "Jhin"}
                              </span>
                            </div>
                          )}
                          <span className="tabular-nums absolute bottom-1 right-1 rounded-xs bg-canvas/90 px-1 py-0.5 font-mono text-[10px] font-medium text-ink">
                            {formatSeconds(trimLen)}
                          </span>
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[12px] font-semibold text-ink">
                              {formatClipHeading(clip)}
                            </span>
                            {isClutchHp && (
                              <span className="tabular-nums rounded-xs border border-hairline bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink">
                                {Math.round(clip.min_hp_pct)}% HP
                              </span>
                            )}
                            {slotPos >= 0 && (
                              <span className="tabular-nums rounded-xs border border-hairline-strong bg-surface-3 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                                Slot {slotPos + 1}
                              </span>
                            )}
                          </div>

                          <p className="mt-1 truncate text-[12px] text-ink-muted">
                            {clip.suggested_title}
                          </p>

                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {clip.tags.slice(0, 2).map((tag) => (
                              <span
                                key={tag}
                                className="rounded-xs border border-hairline bg-canvas px-1.5 py-0.5 text-[10px] text-ink-subtle"
                              >
                                {displayTagLabel(tag)}
                              </span>
                            ))}
                            {clip.used_in_short && (
                              <span className="rounded-xs bg-surface-3 px-1.5 py-0.5 text-[10px] text-ink-subtle">
                                Used
                              </span>
                            )}
                          </div>
                        </div>
                      </button>

                      <div className="mt-2 flex items-center justify-end border-t border-hairline pt-2">
                        <button
                          type="button"
                          onClick={() => onAddToChamber(clip)}
                          className="inline-flex min-h-7 shrink-0 whitespace-nowrap items-center gap-1 rounded-md border border-hairline bg-surface-1 px-2.5 py-1 text-[11px] font-medium text-ink-muted transition-colors hover:border-hairline-strong hover:text-ink active:scale-[0.96]"
                        >
                          <Plus
                            className="h-3 w-3 shrink-0"
                            aria-hidden="true"
                          />
                          <span>
                            {slotPos >= 0 ? `Slot ${slotPos + 1}` : "Add to Montage"}
                          </span>
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Pane 2 (4/12): 9:16 Stage & Unified Quick Render */}
        <div className="linear-card flex flex-col justify-between gap-4 p-4 xl:col-span-4">
          <div className="flex items-center justify-between gap-2">
            <div
              className="inline-flex rounded-md border border-hairline bg-canvas p-0.5"
              role="group"
              aria-label="Preview source mode"
            >
              <button
                type="button"
                aria-pressed={previewMode === "rendered"}
                onClick={() => setPreviewMode("rendered")}
                className={`min-h-8 shrink-0 whitespace-nowrap rounded-sm px-2.5 py-1 text-[12px] font-medium transition-colors ${
                  previewMode === "rendered"
                    ? "bg-surface-2 text-ink"
                    : "text-ink-subtle hover:text-ink-muted"
                }`}
              >
                Short
              </button>
              <button
                type="button"
                aria-pressed={previewMode === "raw"}
                onClick={() => setPreviewMode("raw")}
                className={`min-h-8 shrink-0 whitespace-nowrap rounded-sm px-2.5 py-1 text-[12px] font-medium transition-colors ${
                  previewMode === "raw"
                    ? "bg-surface-2 text-ink"
                    : "text-ink-subtle hover:text-ink-muted"
                }`}
              >
                Raw
              </button>
            </div>

            <button
              type="button"
              aria-pressed={showYtSafeZone}
              onClick={() => setShowYtSafeZone((prev) => !prev)}
              className={`inline-flex min-h-8 shrink-0 whitespace-nowrap items-center gap-1.5 rounded-md border px-2.5 py-1 text-[12px] font-medium transition-colors active:scale-[0.96] ${
                showYtSafeZone
                  ? "border-hairline-strong bg-surface-2 text-ink"
                  : "border-hairline bg-canvas text-ink-subtle hover:text-ink-muted"
              }`}
            >
              <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>YouTube UI</span>
            </button>
          </div>

          {/* Centered 9:16 Phone Preview */}
          <div className="flex flex-col items-center">
            <div className="mb-1.5 flex w-full max-w-[236px] items-center justify-between text-[11px] text-ink-subtle">
              <span className="font-mono">
                {previewMode === "rendered" ? "9:16 Short" : "16:9 Raw"}
              </span>
              <span className="tabular-nums font-mono text-ink-muted">
                {selectedClip
                  ? `${formatSeconds(trimStart)} – ${formatSeconds(trimEnd)}`
                  : "1080×1920"}
              </span>
            </div>

            <div className="rounded-xl border border-hairline bg-canvas p-2">
              <div className="media-frame relative aspect-[9/16] w-[224px] overflow-hidden rounded-md bg-surface-1 sm:w-[236px]">
                {!selectedClip ? (
                  <div className="flex h-full w-full items-center justify-center p-6 text-center text-[12px] text-ink-subtle">
                    Select a clip from the library.
                  </div>
                ) : activeMediaUrl ? (
                  <video
                    key={`${selectedClip.id}-${previewMode}-${activeMediaUrl}`}
                    src={activeMediaUrl}
                    controls
                    playsInline
                    onTimeUpdate={(e) =>
                      setPreviewCurrentSec(e.currentTarget.currentTime)
                    }
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full flex-col justify-between p-4 text-center">
                    <div className="border-b border-hairline pb-2 font-mono text-[10px] text-ink-subtle">
                      1080×1920 @ 60fps
                    </div>
                    <div className="space-y-1.5">
                      <Film
                        className="mx-auto h-7 w-7 text-ink-tertiary"
                        aria-hidden="true"
                      />
                      <p className="text-[13px] font-medium text-ink">
                        {formatClipHeading(selectedClip)}
                      </p>
                      <p className="tabular-nums font-mono text-[11px] text-ink-subtle">
                        {formatSeconds(trimStart)} → {formatSeconds(trimEnd)}
                      </p>
                    </div>
                    <div className="h-12 shrink-0" aria-hidden="true" />
                  </div>
                )}

                {selectedClip && showYtSafeZone && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col justify-end bg-gradient-to-t from-canvas/85 via-canvas/30 to-transparent p-3 pt-10"
                  >
                    <div className="mb-7 flex items-end justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="text-[11px] font-semibold text-ink/90">
                          @jnrgames1
                        </p>
                        <p className="line-clamp-2 text-[10px] leading-snug text-ink-muted/85">
                          {metaTitle || selectedClip.suggested_title}
                        </p>
                      </div>

                      <div className="flex flex-col items-center gap-2 text-ink/85">
                        <ThumbsUp className="h-3.5 w-3.5" />
                        <MessageSquare className="h-3.5 w-3.5" />
                        <Share2 className="h-3.5 w-3.5" />
                        <div className="h-4 w-4 rounded-xs border border-ink/40 bg-surface-2/80" />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {selectedClip && (
              <div className="mt-2.5 w-full space-y-2">
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={handleExportCover}
                    disabled={isExportingCover}
                    className="button-secondary min-h-7 shrink-0 whitespace-nowrap px-2.5 py-1 text-[11px]"
                  >
                    {isExportingCover ? (
                      <Loader2
                        className="h-3 w-3 shrink-0 animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <Camera
                        className="h-3 w-3 shrink-0 text-ink-subtle"
                        aria-hidden="true"
                      />
                    )}
                    <span>
                      Save {previewMode === "raw" ? "16:9" : "9:16"} Cover
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handlePickThumbnail()}
                    disabled={isUpdatingThumb}
                    className="button-secondary min-h-7 shrink-0 whitespace-nowrap px-2.5 py-1 text-[11px]"
                  >
                    {isUpdatingThumb ? (
                      <Loader2
                        className="h-3 w-3 shrink-0 animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <ImagePlus
                        className="h-3 w-3 shrink-0 text-ink-subtle"
                        aria-hidden="true"
                      />
                    )}
                    <span>Set Thumbnail…</span>
                  </button>
                </div>

                {lastCoverExport && (
                  <div className="linear-card-elevated flex items-center gap-2.5 p-2">
                    {lastCoverExport.media_url ? (
                      <img
                        src={lastCoverExport.media_url}
                        alt="Exported cover preview"
                        className="img-hairline h-14 w-9 shrink-0 rounded-xs object-cover"
                      />
                    ) : (
                      <div className="img-hairline flex h-14 w-9 shrink-0 items-center justify-center rounded-xs bg-canvas font-mono text-[9px] text-ink-subtle">
                        PNG
                      </div>
                    )}
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="truncate font-mono text-[10px] text-ink-muted">
                        {lastCoverExport.width}×{lastCoverExport.height} ·{" "}
                        {lastCoverExport.output_path.split(/[/\\]/).pop()}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            void openPathInExplorer(
                              lastCoverExport.output_path
                            ).catch((err) =>
                              onNotify(
                                err instanceof Error
                                  ? err.message
                                  : "Could not open cover file."
                              )
                            )
                          }
                          className="button-secondary min-h-6 shrink-0 whitespace-nowrap px-2 py-0.5 text-[10px]"
                        >
                          <FolderOpen
                            className="h-3 w-3 shrink-0 text-ink-subtle"
                            aria-hidden="true"
                          />
                          <span>Show in Folder</span>
                        </button>
                        <button
                          type="button"
                          disabled={isUpdatingThumb}
                          onClick={() => void handleUseCoverAsThumbnail()}
                          className="button-primary min-h-6 shrink-0 whitespace-nowrap px-2 py-0.5 text-[10px]"
                        >
                          <span>Use as Thumbnail</span>
                        </button>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setLastCoverExport(null)}
                      aria-label="Dismiss cover preview"
                      className="button-tertiary min-h-6 w-6 shrink-0 p-0"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Unified Quick Render Controls */}
          {selectedClip ? (
            <div className="space-y-3 border-t border-hairline pt-3">
              <div className="grid grid-cols-2 gap-3">
                {/* Start */}
                <div>
                  <div className="flex items-center justify-between text-[11px]">
                    <label
                      htmlFor="trim-start-slider"
                      className="font-medium text-ink-muted"
                    >
                      Start
                    </label>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          setTrimStart((v) =>
                            Math.max(0, Number((v - 0.5).toFixed(1)))
                          )
                        }
                        aria-label="Nudge start earlier"
                        className="inline-flex h-6 w-6 items-center justify-center rounded-xs border border-hairline bg-surface-2 text-ink-muted hover:text-ink"
                      >
                        <Minus className="h-3 w-3" aria-hidden="true" />
                      </button>
                      <span className="tabular-nums w-10 text-center font-mono text-[11px] text-ink">
                        {formatSeconds(trimStart)}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setTrimStart((v) =>
                            Math.min(
                              trimEnd - 0.5,
                              Number((v + 0.5).toFixed(1))
                            )
                          )
                        }
                        aria-label="Nudge start later"
                        className="inline-flex h-6 w-6 items-center justify-center rounded-xs border border-hairline bg-surface-2 text-ink-muted hover:text-ink"
                      >
                        <Plus className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                  <input
                    id="trim-start-slider"
                    type="range"
                    min={0}
                    max={Math.max(0.5, selectedClip.duration_sec - 0.5)}
                    step={0.1}
                    value={trimStart}
                    aria-valuetext={formatSeconds(trimStart)}
                    onChange={(e) => {
                      const next = parseFloat(e.target.value);
                      setTrimStart(
                        Math.min(next, Math.max(0, trimEnd - 0.5))
                      );
                    }}
                    className="linear-range mt-1"
                  />
                </div>

                {/* End */}
                <div>
                  <div className="flex items-center justify-between text-[11px]">
                    <label
                      htmlFor="trim-end-slider"
                      className="font-medium text-ink-muted"
                    >
                      End
                    </label>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          setTrimEnd((v) =>
                            Math.max(
                              trimStart + 0.5,
                              Number((v - 0.5).toFixed(1))
                            )
                          )
                        }
                        aria-label="Nudge end earlier"
                        className="inline-flex h-6 w-6 items-center justify-center rounded-xs border border-hairline bg-surface-2 text-ink-muted hover:text-ink"
                      >
                        <Minus className="h-3 w-3" aria-hidden="true" />
                      </button>
                      <span className="tabular-nums w-10 text-center font-mono text-[11px] text-ink">
                        {formatSeconds(trimEnd)}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setTrimEnd((v) =>
                            Math.min(
                              selectedClip.duration_sec,
                              Number((v + 0.5).toFixed(1))
                            )
                          )
                        }
                        aria-label="Nudge end later"
                        className="inline-flex h-6 w-6 items-center justify-center rounded-xs border border-hairline bg-surface-2 text-ink-muted hover:text-ink"
                      >
                        <Plus className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                  <input
                    id="trim-end-slider"
                    type="range"
                    min={0.5}
                    max={selectedClip.duration_sec}
                    step={0.1}
                    value={trimEnd}
                    aria-valuetext={formatSeconds(trimEnd)}
                    onChange={(e) => {
                      const next = parseFloat(e.target.value);
                      setTrimEnd(
                        Math.max(
                          next,
                          Math.min(selectedClip.duration_sec, trimStart + 0.5)
                        )
                      );
                    }}
                    className="linear-range mt-1"
                  />
                </div>
              </div>

              {/* Style Pills */}
              <div
                role="radiogroup"
                aria-label="Editing style"
                className="grid grid-cols-2 gap-1.5"
              >
                {EDIT_TEMPLATE_OPTIONS.map((tpl) => {
                  const active = selectedTemplate === tpl.value;
                  return (
                    <button
                      key={tpl.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setSelectedTemplate(tpl.value)}
                      className={`flex min-h-8 items-center justify-between gap-2 rounded-md border px-2.5 py-1 text-left text-[11px] font-medium transition-colors ${
                        active
                          ? "border-hairline-strong bg-surface-2 text-ink"
                          : "border-hairline bg-canvas text-ink-subtle hover:text-ink-muted"
                      }`}
                    >
                      <span className="truncate">{tpl.label}</span>
                      <span
                        aria-hidden="true"
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          active ? "bg-primary" : "bg-hairline-strong"
                        }`}
                      />
                    </button>
                  );
                })}
              </div>

              {/* Audio Track Picker */}
              <div>
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="clip-audio-select"
                    className="block text-[11px] font-medium text-ink-muted"
                  >
                    Audio Track
                  </label>
                  <div className="flex items-center gap-2">
                    {musicOffsetSec > 0 && (
                      <span className="tabular-nums font-mono text-[11px] text-ink-subtle">
                        +{formatSeconds(musicOffsetSec)}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={handleSnapBeatDrop}
                      disabled={!selectedMusicTrackId}
                      className="inline-flex min-h-7 shrink-0 whitespace-nowrap items-center gap-1 rounded-md border border-hairline bg-surface-1 px-2 py-0.5 text-[11px] font-medium text-ink-muted transition-colors hover:border-hairline-strong hover:text-ink disabled:opacity-40"
                    >
                      <Sparkles
                        className="h-3 w-3 shrink-0 text-primary"
                        aria-hidden="true"
                      />
                      <span>Snap Drop</span>
                    </button>
                  </div>
                </div>
                <div className="relative mt-1">
                  <Music
                    className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-tertiary"
                    aria-hidden="true"
                  />
                  <select
                    id="clip-audio-select"
                    value={selectedMusicTrackId}
                    onChange={(e) => {
                      hasSeededTrackRef.current = true;
                      setSelectedMusicTrackId(e.target.value);
                    }}
                    className="text-input min-h-9 truncate py-1.5 pl-9 text-[12px]"
                  >
                    <option value="">Keep Original Audio</option>
                    {musicTracks.map((track) => (
                      <option key={track.id} value={track.id}>
                        {track.name} ({formatSeconds(track.duration_sec)})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <button
                type="button"
                onClick={handleRenderShort}
                disabled={isRenderingShort}
                className="button-primary w-full shrink-0 whitespace-nowrap"
              >
                {isRenderingShort ? (
                  <>
                    <Loader2
                      className="h-3.5 w-3.5 shrink-0 animate-spin"
                      aria-hidden="true"
                    />
                    <span>Rendering Short…</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Render Short</span>
                  </>
                )}
              </button>
            </div>
          ) : (
            <p className="text-center text-[12px] text-ink-subtle">
              Select a clip to preview and render.
            </p>
          )}
        </div>

        {/* Pane 3 (4/12): Clean Clip Details & Publish Packaging */}
        <div className="linear-card flex flex-col justify-between gap-4 p-4 xl:col-span-4">
          {!selectedClip ? (
            <div className="flex h-full min-h-[360px] items-center justify-center text-[13px] text-ink-subtle">
              Select a clip to edit publish details.
            </div>
          ) : (
            <>
              <div className="space-y-4">
                {/* Clean single-line header */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-ink">
                    Clip Details
                  </h2>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        void openPathInExplorer(
                          selectedClip.rendered_short_path ??
                            selectedClip.raw_clip_path
                        ).catch((err) =>
                          onNotify(
                            err instanceof Error
                              ? err.message
                              : "Could not open clip folder."
                          )
                        )
                      }
                      className="button-secondary min-h-8 shrink-0 whitespace-nowrap px-2.5 py-1 text-[12px]"
                    >
                      <FolderOpen
                        className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
                        aria-hidden="true"
                      />
                      <span>Show in Folder</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenInEditor(selectedClip)}
                      className="button-secondary min-h-8 shrink-0 whitespace-nowrap px-2.5 py-1 text-[12px]"
                    >
                      <Scissors
                        className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
                        aria-hidden="true"
                      />
                      <span>Editor</span>
                    </button>
                    <button
                      type="button"
                      disabled={isDeletingClip}
                      onClick={() => void handleDeleteSelectedClip()}
                      aria-label="Delete selected clip"
                      className="button-tertiary min-h-8 shrink-0 whitespace-nowrap px-2.5 py-1 text-[12px]"
                    >
                      {isDeletingClip ? (
                        <Loader2
                          className="h-3.5 w-3.5 shrink-0 animate-spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <Trash2
                          className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
                          aria-hidden="true"
                        />
                      )}
                      <span>Delete</span>
                    </button>
                  </div>
                </div>

                {/* Single unified Publish Details form */}
                <form
                  onSubmit={handleSaveMetadata}
                  className="linear-card-elevated space-y-3.5 p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium uppercase tracking-[0.04em] text-ink-tertiary">
                      Publish Details
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopyMetadata(selectedClip)}
                      className="inline-flex min-h-7 shrink-0 whitespace-nowrap items-center gap-1.5 rounded-md border border-hairline bg-surface-1 px-2.5 py-1 text-[11px] font-medium text-ink-muted transition-colors hover:border-hairline-strong hover:text-ink active:scale-[0.96]"
                    >
                      {copiedClipId === selectedClip.id ? (
                        <>
                          <Check
                            className="h-3 w-3 shrink-0 text-success"
                            aria-hidden="true"
                          />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy
                            className="h-3 w-3 shrink-0"
                            aria-hidden="true"
                          />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>

                  <div>
                    <label
                      htmlFor="meta-clip-title"
                      className="block text-[11px] font-medium text-ink-muted"
                    >
                      Shorts Title
                    </label>
                    <input
                      id="meta-clip-title"
                      type="text"
                      value={metaTitle}
                      onChange={(e) => setMetaTitle(e.target.value)}
                      placeholder="Enter Shorts title…"
                      className="text-input mt-1 min-h-9 py-1.5 text-[12px]"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="meta-enemy-champion"
                      className="block text-[11px] font-medium text-ink-muted"
                    >
                      Opponent Champion
                    </label>
                    <input
                      id="meta-enemy-champion"
                      type="text"
                      value={metaEnemyChampion}
                      onChange={(e) => setMetaEnemyChampion(e.target.value)}
                      placeholder="e.g. Caitlyn, Ezreal"
                      className="text-input mt-1 min-h-9 py-1.5 text-[12px]"
                    />
                  </div>

                  <div>
                    <span className="block text-[11px] font-medium text-ink-muted">
                      Play Tags
                    </span>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {EDITABLE_METADATA_TAGS.map((tagOpt) => {
                        const active = metaTags.includes(tagOpt.value);
                        return (
                          <button
                            key={tagOpt.value}
                            type="button"
                            aria-pressed={active}
                            onClick={() => handleToggleMetaTag(tagOpt.value)}
                            className={`inline-flex min-h-7 shrink-0 whitespace-nowrap items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors active:scale-[0.96] ${
                              active
                                ? "border-hairline-strong bg-surface-3 text-ink"
                                : "border-hairline bg-canvas text-ink-subtle hover:border-hairline-strong hover:text-ink-muted"
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className={`h-1.5 w-1.5 rounded-full ${
                                active ? "bg-primary" : "bg-ink-tertiary"
                              }`}
                            />
                            <span>{tagOpt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <p
                    className="truncate font-mono text-[11px] text-ink-subtle"
                    title={selectedClip.suggested_hashtags}
                  >
                    {selectedClip.suggested_hashtags}
                  </p>

                  <button
                    type="submit"
                    disabled={isSavingMetadata}
                    className="button-secondary w-full shrink-0 whitespace-nowrap min-h-9 py-1.5 text-[12px]"
                  >
                    {isSavingMetadata ? (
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
                        <span>Save Changes</span>
                      </>
                    )}
                  </button>
                </form>

                {/* Collapsible Technical Telemetry */}
                <details className="linear-card-elevated group p-3">
                  <summary className="flex cursor-pointer list-none items-center justify-between text-[11px] font-medium text-ink-muted hover:text-ink">
                    <span>Technical Details</span>
                    <ChevronDown
                      className="h-3.5 w-3.5 text-ink-subtle transition-transform group-open:rotate-180"
                      aria-hidden="true"
                    />
                  </summary>

                  <dl className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-hairline pt-2.5 text-[11px]">
                    <div>
                      <dt className="text-ink-subtle">Min HP %</dt>
                      <dd className="mt-0.5 tabular-nums font-mono text-ink">
                        {selectedClip.min_hp_pct}%
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-subtle">Kill Streak</dt>
                      <dd className="mt-0.5 tabular-nums font-mono text-ink">
                        {selectedClip.kill_streak ?? 1}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-subtle">Source</dt>
                      <dd className="mt-0.5 font-medium text-ink">
                        {selectedClip.is_recovered_from_short
                          ? "Recovered Short"
                          : "Live Capture"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-subtle">Match ID</dt>
                      <dd className="mt-0.5 truncate font-mono text-ink-muted">
                        {selectedClip.match_id}
                      </dd>
                    </div>
                  </dl>
                </details>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={handleReplayOnStream}
                  disabled={isSendingReplay}
                  className="button-secondary shrink-0 whitespace-nowrap"
                >
                  {isSendingReplay ? (
                    <Loader2
                      className="h-3.5 w-3.5 shrink-0 animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <Radio
                      className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
                      aria-hidden="true"
                    />
                  )}
                  <span>Replay on Stream</span>
                </button>

                <button
                  type="button"
                  onClick={() => onAddToChamber(selectedClip)}
                  className="button-primary shrink-0 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {chamberSlotIndex >= 0
                      ? `In Montage Slot ${chamberSlotIndex + 1}`
                      : "Add to Montage"}
                  </span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
