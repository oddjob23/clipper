import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Eye,
  Film,
  Link2,
  Loader2,
  MessageSquare,
  Minus,
  Plus,
  Save,
  Scissors,
  Search,
  Share2,
  Sparkles,
  ThumbsUp,
  Wand2,
} from "lucide-react";
import {
  EDIT_TEMPLATE_OPTIONS,
  applyClipTemplate,
  formatClipHeading,
  formatEditTemplateLabel,
  importEditedShorts,
  importYoutubeShort,
  retrimClip,
  runDemoRecoverEditedMontage,
  updateClipMetadata,
} from "../lib/bridge";
import { copyToClipboard, formatSeconds, formatTagLabel } from "../lib/format";
import type {
  ClipFilter,
  ClipRecord,
  EditTemplate,
  PlayTag,
  RecoveredShortImportResult,
} from "../types/contracts";

interface ClipVaultViewProps {
  clips: ClipRecord[];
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
  { value: "solo1v1", label: "1v1 Solo" },
  { value: "clutch_low_hp", label: "Low-HP Clutch" },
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
  if (tag === "clutch_low_hp") return "Low-HP Clutch";
  return formatTagLabel(tag);
}

export function ClipVaultView({
  clips,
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
  const [isRetrimming, setIsRetrimming] = useState(false);
  const [selectedTemplate, setSelectedTemplate] =
    useState<EditTemplate>("jnr_signature");
  const [isApplyingTemplate, setIsApplyingTemplate] = useState(false);
  const [metaEnemyChampion, setMetaEnemyChampion] = useState("");
  const [metaTags, setMetaTags] = useState<PlayTag[]>([]);
  const [metaTitle, setMetaTitle] = useState("");
  const [isSavingMetadata, setIsSavingMetadata] = useState(false);
  const [copiedClipId, setCopiedClipId] = useState<string | null>(null);

  // Inline Import & Recovery panel state
  const [importMode, setImportMode] = useState<"url" | "paths">("url");
  const [ytUrl, setYtUrl] = useState("");
  const [pathsText, setPathsText] = useState("");
  const [splitMontageCuts, setSplitMontageCuts] = useState(true);
  const [isRecovering, setIsRecovering] = useState(false);
  const [recoveryResults, setRecoveryResults] = useState<
    RecoveredShortImportResult[]
  >([]);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);

  const urlInputRef = useRef<HTMLInputElement>(null);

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
      setSelectedTemplate(selectedClip.edit_template ?? "jnr_signature");
      setMetaEnemyChampion(selectedClip.enemy_champion ?? "");
      setMetaTags(selectedClip.tags);
      setMetaTitle(selectedClip.suggested_title);
    }
  }, [selectedClip]);

  const activeMediaUrl = useMemo(() => {
    if (!selectedClip) return null;
    return previewMode === "rendered"
      ? selectedClip.rendered_media_url ?? selectedClip.raw_media_url
      : selectedClip.raw_media_url ?? selectedClip.rendered_media_url;
  }, [previewMode, selectedClip]);

  const panCurvePath = useMemo(() => {
    if (!selectedClip) return "";
    const kfs =
      selectedClip.pan_keyframes.length >= 2
        ? selectedClip.pan_keyframes
        : [
            { time_sec: 0, center_x_norm: 0.5 },
            {
              time_sec: Math.max(1, selectedClip.duration_sec),
              center_x_norm: 0.5,
            },
          ];
    const maxT = Math.max(
      selectedClip.duration_sec,
      kfs[kfs.length - 1]?.time_sec ?? 1,
      0.1
    );
    const pts = kfs.map((kf) => {
      const x = ((kf.time_sec / maxT) * 280).toFixed(1);
      const y = (
        (1 - Math.min(1, Math.max(0, kf.center_x_norm))) * 40 +
        8
      ).toFixed(1);
      return `${x},${y}`;
    });
    return `M ${pts.join(" L ")}`;
  }, [selectedClip]);

  const handleRetrim = async () => {
    if (!selectedClip) return;
    setIsRetrimming(true);
    try {
      const updated = await retrimClip(selectedClip.id, trimStart, trimEnd);
      setSelectedClipId(updated.id);
      await onClipsUpdated();
      onNotify(
        `Re-rendered 9:16 Short (${formatSeconds(trimStart)} – ${formatSeconds(trimEnd)}).`
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to re-render trim."
      );
    } finally {
      setIsRetrimming(false);
    }
  };

  const handleApplyTemplate = async () => {
    if (!selectedClip) return;
    setIsApplyingTemplate(true);
    try {
      const updated = await applyClipTemplate(
        selectedClip.id,
        selectedTemplate
      );
      setSelectedClipId(updated.id);
      await onClipsUpdated();
      onNotify(
        `Applied ${formatEditTemplateLabel(updated.edit_template)} and re-rendered 9:16 Short.`
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to apply editing template."
      );
    } finally {
      setIsApplyingTemplate(false);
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
      onNotify(`Saved metadata for ${formatClipHeading(updated)}.`);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to save clip metadata."
      );
    } finally {
      setIsSavingMetadata(false);
    }
  };

  const handleCopyMetadata = async (clip: ClipRecord) => {
    const ok = await copyToClipboard(
      `${clip.suggested_title}\n\n${clip.suggested_hashtags}`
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

  const trimTotal = Math.max(0.5, selectedClip?.duration_sec ?? 10);
  const trimLeftPct = Math.min(100, Math.max(0, (trimStart / trimTotal) * 100));
  const trimWidthPct = Math.min(
    100 - trimLeftPct,
    Math.max(4, ((trimEnd - trimStart) / trimTotal) * 100)
  );

  return (
    <section className="space-y-4">
      {/* Collapsible Inline Import & Recover Short Panel */}
      {importPanelOpen && (
        <div className="linear-card p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline pb-3">
            <div>
              <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-ink">
                Import &amp; Recover Short
              </h2>
              <p className="mt-0.5 text-[12px] text-ink-subtle">
                Ingest a YouTube Short URL or recover clean 16:9 segments from
                local edited 9:16 exports.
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
                  aria-selected={importMode === "url"}
                  onClick={() => {
                    setImportMode("url");
                    setRecoveryError(null);
                  }}
                  className={`min-h-8 rounded-sm px-3 py-1 text-[12px] font-medium transition-colors ${
                    importMode === "url"
                      ? "bg-surface-2 text-ink"
                      : "text-ink-subtle hover:text-ink-muted"
                  }`}
                >
                  YouTube Short URL
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={importMode === "paths"}
                  onClick={() => {
                    setImportMode("paths");
                    setRecoveryError(null);
                  }}
                  className={`min-h-8 rounded-sm px-3 py-1 text-[12px] font-medium transition-colors ${
                    importMode === "paths"
                      ? "bg-surface-2 text-ink"
                      : "text-ink-subtle hover:text-ink-muted"
                  }`}
                >
                  Local MP4 Paths
                </button>
              </div>

              <button
                type="button"
                onClick={() => onSetImportPanelOpen(false)}
                aria-label="Collapse import panel"
                className="button-tertiary min-h-9 px-2.5 text-[12px]"
              >
                <ChevronUp className="h-4 w-4" aria-hidden="true" />
                <span>Hide</span>
              </button>
            </div>
          </div>

          {importMode === "url" ? (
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
                  className="button-primary shrink-0"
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

              <label className="inline-flex min-h-10 cursor-pointer items-center gap-2.5 text-[12px] text-ink-muted">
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
                <label
                  htmlFor="recover-paths-input"
                  className="block text-[12px] font-medium text-ink-muted"
                >
                  Local Edited MP4 Path(s) — one per line
                </label>
                <textarea
                  id="recover-paths-input"
                  rows={2}
                  value={pathsText}
                  onChange={(e) => setPathsText(e.target.value)}
                  placeholder="/Users/milos-dev/Movies/Clipper/exports/montage_part12.mp4"
                  className="text-input mt-1.5 min-h-[68px] font-mono text-[12px]"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex min-h-10 cursor-pointer items-center gap-2.5 text-[12px] text-ink-muted">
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
                    className="button-secondary"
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
                    className="button-primary"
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
            <div className="rounded-md border border-hairline bg-surface-2 p-3 text-[12px] text-ink-muted space-y-1">
              {recoveryResults.map((res, idx) => (
                <div
                  key={`${res.source_path}-${idx}`}
                  className="flex flex-wrap items-center gap-2 tabular-nums"
                >
                  <span className="h-2 w-2 rounded-full bg-success" aria-hidden="true" />
                  <span className="font-medium text-ink">
                    {res.imported_clips.length} segment
                    {res.imported_clips.length === 1 ? "" : "s"}
                  </span>
                  <span>recovered from</span>
                  <span className="font-mono text-[11px] text-ink-muted truncate max-w-md">
                    {res.source_path}
                  </span>
                  <span className="text-ink-subtle">
                    (crop y={res.detected_crop_y}, h={res.detected_crop_h})
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Filter Bar */}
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
                className={`min-h-9 rounded-full px-3.5 py-1.5 text-[12px] font-medium transition-colors active:scale-[0.96] ${
                  active
                    ? "bg-surface-2 text-ink border border-hairline-strong"
                    : "bg-canvas text-ink-subtle border border-transparent hover:text-ink-muted"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 sm:w-48 sm:flex-none">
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
              placeholder="Enemy champion…"
              className="text-input min-h-9 py-1.5 pl-9 text-[12px]"
            />
          </div>

          <button
            type="button"
            aria-pressed={filter.unused_only}
            onClick={() =>
              onFilterChange({ ...filter, unused_only: !filter.unused_only })
            }
            className={`inline-flex min-h-9 items-center gap-2 rounded-md border px-3 py-1.5 text-[12px] font-medium transition-colors active:scale-[0.96] ${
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
            className="button-secondary min-h-9 py-1.5 text-[12px]"
          >
            <Download className="h-3.5 w-3.5 text-ink-subtle" aria-hidden="true" />
            <span>Import / Recover</span>
            {importPanelOpen ? (
              <ChevronUp className="h-3.5 w-3.5 text-ink-subtle" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-ink-subtle" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* 3-Pane NLE Workspace */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Pane 1 (4/12): Scannable Clip List */}
        <div className="linear-card flex flex-col p-3 xl:col-span-4">
          <div className="flex items-center justify-between px-1 pb-3">
            <div>
              <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-ink">
                Clip Library
              </h2>
              <p className="text-[11px] text-ink-subtle">
                Tagged plays &amp; recovered segments
              </p>
            </div>
            <span className="status-badge tabular-nums">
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
                Run Simulate Match or import a YouTube Short to populate the
                vault.
              </p>
            </div>
          ) : (
            <ul className="max-h-[820px] space-y-2 overflow-y-auto pr-1">
              {clips.map((clip) => {
                const isSelected = selectedClip?.id === clip.id;
                const trimLen = Math.max(
                  0,
                  clip.trim_end_sec - clip.trim_start_sec
                );
                const slotPos = chamberClipIds.indexOf(clip.id);

                return (
                  <li key={clip.id}>
                    <div
                      className={`relative rounded-lg border p-2.5 transition-colors ${
                        isSelected
                          ? "bg-surface-2 border-hairline-strong"
                          : "bg-surface-1 border-hairline hover:bg-surface-2/60"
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
                        {/* 16:9 Thumbnail Frame (concentric 6px inside 12px card) */}
                        <div className="relative aspect-video w-26 shrink-0 overflow-hidden rounded-sm bg-canvas">
                          {clip.thumbnail_url ? (
                            <img
                              src={clip.thumbnail_url}
                              alt={formatClipHeading(clip)}
                              className="img-hairline h-full w-full rounded-sm object-cover"
                            />
                          ) : (
                            <div className="img-hairline flex h-full w-full flex-col items-center justify-center rounded-sm bg-canvas px-1.5 text-center">
                              <span className="truncate max-w-full font-mono text-[10px] font-medium text-ink-muted">
                                {clip.enemy_champion?.trim() ||
                                  formatClipHeading(clip)}
                              </span>
                              <span className="font-mono text-[9px] text-ink-tertiary">
                                9:16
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
                            <span className="rounded-xs border border-hairline bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-ink-muted">
                              {formatEditTemplateLabel(clip.edit_template)}
                            </span>
                            {clip.is_recovered_from_short && (
                              <span className="rounded-xs border border-hairline bg-surface-3 px-1.5 py-0.5 text-[10px] font-medium text-ink-muted">
                                Recovered
                              </span>
                            )}
                            {clip.used_in_short && (
                              <span className="rounded-xs bg-surface-3 px-1.5 py-0.5 text-[10px] text-ink-subtle">
                                Used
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

                          <div className="mt-2 flex flex-wrap gap-1">
                            {clip.tags.slice(0, 3).map((tag) => (
                              <span
                                key={tag}
                                className="rounded-xs border border-hairline bg-canvas px-1.5 py-0.5 text-[10px] text-ink-subtle"
                              >
                                {displayTagLabel(tag)}
                              </span>
                            ))}
                          </div>
                        </div>
                      </button>

                      <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-hairline pt-2">
                        <div className="flex flex-1 items-center gap-2">
                          <span className="tabular-nums font-mono text-[11px] text-ink-subtle">
                            HP {clip.min_hp_pct}%
                          </span>
                          <div className="h-1 flex-1 overflow-hidden rounded-full bg-canvas">
                            <div
                              className="h-full rounded-full bg-ink-muted"
                              style={{
                                width: `${Math.min(100, Math.max(6, clip.min_hp_pct))}%`,
                              }}
                            />
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => onAddToChamber(clip)}
                          className="inline-flex min-h-8 items-center gap-1 rounded-md border border-hairline bg-surface-1 px-2.5 py-1 text-[11px] font-medium text-ink-muted transition-colors hover:border-hairline-strong hover:text-ink active:scale-[0.96]"
                        >
                          <Plus className="h-3 w-3" aria-hidden="true" />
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

        {/* Pane 2 (4/12): 9:16 Vertical Stage & Dual Range Trim */}
        <div className="linear-card flex flex-col justify-between gap-4 p-4 xl:col-span-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              className="inline-flex rounded-md border border-hairline bg-canvas p-0.5"
              role="group"
              aria-label="Preview source mode"
            >
              <button
                type="button"
                aria-pressed={previewMode === "rendered"}
                onClick={() => setPreviewMode("rendered")}
                className={`min-h-8 rounded-sm px-2.5 py-1 text-[12px] font-medium transition-colors ${
                  previewMode === "rendered"
                    ? "bg-surface-2 text-ink"
                    : "text-ink-subtle hover:text-ink-muted"
                }`}
              >
                9:16 Short
              </button>
              <button
                type="button"
                aria-pressed={previewMode === "raw"}
                onClick={() => setPreviewMode("raw")}
                className={`min-h-8 rounded-sm px-2.5 py-1 text-[12px] font-medium transition-colors ${
                  previewMode === "raw"
                    ? "bg-surface-2 text-ink"
                    : "text-ink-subtle hover:text-ink-muted"
                }`}
              >
                Raw Crop
              </button>
            </div>

            <button
              type="button"
              aria-pressed={showYtSafeZone}
              onClick={() => setShowYtSafeZone((prev) => !prev)}
              className={`inline-flex min-h-8 items-center gap-1.5 rounded-md border px-2.5 py-1 text-[12px] font-medium transition-colors active:scale-[0.96] ${
                showYtSafeZone
                  ? "border-hairline-strong bg-surface-2 text-ink"
                  : "border-hairline bg-canvas text-ink-subtle hover:text-ink-muted"
              }`}
            >
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              <span>YT Safe Zone</span>
            </button>
          </div>

          {/* Dedicated non-overlapping stage status line above bezel */}
          <div className="flex flex-col items-center">
            <div className="mb-2 flex w-full max-w-[248px] items-center justify-between text-[11px] text-ink-subtle">
              <span className="font-mono">
                @jnrgames1 · {previewMode === "rendered" ? "9:16" : "RAW"}
              </span>
              <span className="tabular-nums font-mono text-ink-muted">
                {selectedClip
                  ? `${formatSeconds(trimStart)} – ${formatSeconds(trimEnd)}`
                  : "1080×1920"}
              </span>
            </div>

            {/* Concentric Phone Stage Bezel: rounded-xl (16px) + p-2 (8px) -> inner rounded-md (8px) */}
            <div className="rounded-xl border border-hairline bg-canvas p-2">
              <div className="media-frame relative aspect-[9/16] w-[232px] overflow-hidden rounded-md bg-surface-1 sm:w-[244px]">
                {!selectedClip ? (
                  <div className="flex h-full w-full items-center justify-center p-6 text-center text-[12px] text-ink-subtle">
                    Select a clip from the library to preview in 9:16.
                  </div>
                ) : activeMediaUrl ? (
                  <video
                    key={`${selectedClip.id}-${previewMode}-${activeMediaUrl}`}
                    src={activeMediaUrl}
                    controls
                    playsInline
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full flex-col justify-between p-4 text-center">
                    <div className="border-b border-hairline pb-2 text-[11px] font-mono text-ink-subtle">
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
                    {!showYtSafeZone ? (
                      <p className="truncate rounded-xs bg-surface-2 px-2 py-1 font-mono text-[10px] text-ink-subtle">
                        {previewMode === "rendered"
                          ? selectedClip.rendered_short_path ??
                            "Pending 9:16 render"
                          : selectedClip.raw_clip_path}
                      </p>
                    ) : (
                      <div className="h-14 shrink-0" aria-hidden="true" />
                    )}
                  </div>
                )}

                {/* Non-blocking YouTube Shorts Safe-Zone HUD guide (bottom area only) */}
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
                          {selectedClip.suggested_title}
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
          </div>

          {/* Dual Range Trim Controls */}
          {selectedClip ? (
            <div className="space-y-3 border-t border-hairline pt-3">
              {/* Camera Pan Sparkline & Trim Band */}
              <div className="linear-well p-2.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-medium text-ink-muted">
                    Trim &amp; Camera Pan
                  </span>
                  <span className="tabular-nums font-mono text-ink">
                    {formatSeconds(Math.max(0.5, trimEnd - trimStart))} /{" "}
                    {formatSeconds(selectedClip.duration_sec)}
                  </span>
                </div>

                <svg
                  viewBox="0 0 280 56"
                  className="mt-1.5 h-11 w-full"
                  role="img"
                  aria-label="Camera pan trajectory across clip duration"
                >
                  <line
                    x1="0"
                    y1="28"
                    x2="280"
                    y2="28"
                    stroke="var(--color-hairline-strong)"
                    strokeDasharray="3 3"
                  />
                  <path
                    d={panCurvePath}
                    fill="none"
                    stroke="var(--color-primary)"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>

                <div className="relative mt-1 h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
                  <div
                    className="absolute inset-y-0 rounded-full bg-primary"
                    style={{
                      left: `${trimLeftPct}%`,
                      width: `${trimWidthPct}%`,
                    }}
                  />
                </div>

                <div className="mt-2.5 flex justify-end">
                  <button
                    type="button"
                    onClick={() => onOpenInEditor(selectedClip)}
                    className="button-secondary min-h-8 px-2.5 py-1 text-[11px]"
                  >
                    <Scissors className="h-3 w-3 text-ink-subtle" aria-hidden="true" />
                    <span>Open in Editor</span>
                  </button>
                </div>
              </div>

              {/* Start Trim Slider */}
              <div>
                <div className="flex items-center justify-between text-[12px]">
                  <label
                    htmlFor="trim-start-slider"
                    className="font-medium text-ink-muted"
                  >
                    Start Time
                  </label>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        setTrimStart((v) =>
                          Math.max(0, Number((v - 0.5).toFixed(1)))
                        )
                      }
                      aria-label="Nudge start earlier by 0.5 seconds"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-xs border border-hairline bg-surface-2 text-ink-muted hover:text-ink"
                    >
                      <Minus className="h-3 w-3" aria-hidden="true" />
                    </button>
                    <span className="tabular-nums w-12 text-center font-mono text-[12px] text-ink">
                      {formatSeconds(trimStart)}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setTrimStart((v) =>
                          Math.min(trimEnd - 0.5, Number((v + 0.5).toFixed(1)))
                        )
                      }
                      aria-label="Nudge start later by 0.5 seconds"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-xs border border-hairline bg-surface-2 text-ink-muted hover:text-ink"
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
                    setTrimStart(Math.min(next, Math.max(0, trimEnd - 0.5)));
                  }}
                  className="linear-range"
                />
              </div>

              {/* End Trim Slider */}
              <div>
                <div className="flex items-center justify-between text-[12px]">
                  <label
                    htmlFor="trim-end-slider"
                    className="font-medium text-ink-muted"
                  >
                    End Time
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
                      aria-label="Nudge end earlier by 0.5 seconds"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-xs border border-hairline bg-surface-2 text-ink-muted hover:text-ink"
                    >
                      <Minus className="h-3 w-3" aria-hidden="true" />
                    </button>
                    <span className="tabular-nums w-12 text-center font-mono text-[12px] text-ink">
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
                      aria-label="Nudge end later by 0.5 seconds"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-xs border border-hairline bg-surface-2 text-ink-muted hover:text-ink"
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
                  className="linear-range"
                />
              </div>

              <button
                type="button"
                onClick={handleRetrim}
                disabled={isRetrimming}
                className="button-primary w-full"
              >
                {isRetrimming ? (
                  <>
                    <Loader2
                      className="h-3.5 w-3.5 animate-spin"
                      aria-hidden="true"
                    />
                    <span>Re-rendering Trim…</span>
                  </>
                ) : (
                  <>
                    <Scissors className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Re-render Trim</span>
                  </>
                )}
              </button>

              {/* Editing Template Picker */}
              <div className="space-y-2.5 border-t border-hairline pt-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-[12px] font-medium text-ink">
                    <Wand2
                      className="h-3.5 w-3.5 text-ink-subtle"
                      aria-hidden="true"
                    />
                    <span>Editing Template</span>
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenInEditor(selectedClip)}
                      className="button-secondary min-h-8 px-2.5 py-1 text-[11px]"
                    >
                      <Scissors className="h-3 w-3 text-ink-subtle" aria-hidden="true" />
                      <span>Open in Editor</span>
                    </button>
                    <span className="rounded-xs border border-hairline bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-ink-muted">
                      {formatEditTemplateLabel(selectedClip.edit_template)}
                    </span>
                  </div>
                </div>

                <div
                  role="radiogroup"
                  aria-label="Editing template"
                  className="grid grid-cols-1 gap-2 sm:grid-cols-2"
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
                        className={`flex flex-col items-start gap-1 rounded-md border p-2.5 text-left transition-colors active:scale-[0.98] ${
                          active
                            ? "border-hairline-strong bg-surface-2"
                            : "border-hairline bg-canvas hover:border-hairline-strong hover:bg-surface-2/60"
                        }`}
                      >
                        <div className="flex w-full items-center justify-between gap-2">
                          <span className="text-[12px] font-medium text-ink">
                            {tpl.label}
                          </span>
                          <span
                            aria-hidden="true"
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              active ? "bg-primary" : "bg-hairline-strong"
                            }`}
                          />
                        </div>
                        <span className="text-[11px] leading-snug text-ink-subtle">
                          {tpl.description}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={handleApplyTemplate}
                  disabled={isApplyingTemplate}
                  className="button-primary w-full"
                >
                  {isApplyingTemplate ? (
                    <>
                      <Loader2
                        className="h-3.5 w-3.5 animate-spin"
                        aria-hidden="true"
                      />
                      <span>Applying Template…</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Apply Template &amp; Re-render</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          ) : (
            <p className="text-center text-[12px] text-ink-subtle">
              Select a clip to edit trim bounds.
            </p>
          )}
        </div>

        {/* Pane 3 (4/12): Metadata Inspector */}
        <div className="linear-card flex flex-col justify-between gap-4 p-4 xl:col-span-4">
          {!selectedClip ? (
            <div className="flex h-full min-h-[360px] items-center justify-center text-[13px] text-ink-subtle">
              Select a clip to inspect telemetry and Shorts metadata.
            </div>
          ) : (
            <>
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-ink">
                      Metadata Inspector
                    </h2>
                    <p className="mt-0.5 text-[12px] text-ink-subtle">
                      Shorts packaging &amp; capture telemetry
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenInEditor(selectedClip)}
                      className="button-secondary min-h-8 px-2.5 py-1 text-[11px]"
                    >
                      <Scissors className="h-3 w-3 text-ink-subtle" aria-hidden="true" />
                      <span>Open in Editor</span>
                    </button>
                    <span className="rounded-xs border border-hairline bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-ink-muted">
                      {formatEditTemplateLabel(selectedClip.edit_template)}
                    </span>
                  </div>
                </div>

                {/* Copyable Title + Hashtags */}
                <div className="linear-card-elevated space-y-2.5 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium uppercase tracking-[0.04em] text-ink-tertiary">
                      YouTube Shorts Title &amp; Tags
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopyMetadata(selectedClip)}
                      className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-hairline bg-surface-1 px-2.5 py-1 text-[11px] font-medium text-ink-muted hover:border-hairline-strong hover:text-ink active:scale-[0.96] transition-transform"
                    >
                      {copiedClipId === selectedClip.id ? (
                        <>
                          <Check
                            className="h-3.5 w-3.5 text-success"
                            aria-hidden="true"
                          />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>

                  <p className="text-[14px] font-medium leading-snug text-ink">
                    {selectedClip.suggested_title}
                  </p>
                  <p className="font-mono text-[12px] text-ink-subtle break-words">
                    {selectedClip.suggested_hashtags}
                  </p>
                </div>

                {/* Quick Clip Metadata Editor */}
                <form
                  onSubmit={handleSaveMetadata}
                  className="linear-card-elevated space-y-3 p-3.5"
                >
                  <span className="block text-[11px] font-medium uppercase tracking-[0.04em] text-ink-tertiary">
                    Quick Clip Metadata Editor
                  </span>

                  <div>
                    <label
                      htmlFor="meta-enemy-champion"
                      className="block text-[11px] font-medium text-ink-muted"
                    >
                      Enemy Champion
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
                            className={`inline-flex min-h-7 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors active:scale-[0.96] ${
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

                  <div>
                    <label
                      htmlFor="meta-clip-title"
                      className="block text-[11px] font-medium text-ink-muted"
                    >
                      Title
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

                  <button
                    type="submit"
                    disabled={isSavingMetadata}
                    className="button-secondary w-full min-h-9 py-1.5 text-[12px]"
                  >
                    {isSavingMetadata ? (
                      <>
                        <Loader2
                          className="h-3.5 w-3.5 animate-spin"
                          aria-hidden="true"
                        />
                        <span>Saving Metadata…</span>
                      </>
                    ) : (
                      <>
                        <Save className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Save Metadata</span>
                      </>
                    )}
                  </button>
                </form>

                {/* Telemetry Readout Grid */}
                <div className="linear-card-elevated p-3.5 space-y-2.5">
                  <span className="block text-[11px] font-medium uppercase tracking-[0.04em] text-ink-tertiary">
                    Telemetry Readout
                  </span>

                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-[12px]">
                    <div>
                      <dt className="text-ink-subtle">Enemy Champion</dt>
                      <dd className="mt-0.5 font-medium text-ink">
                        {selectedClip.enemy_champion?.trim() || "Unassigned"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-subtle">Min HP %</dt>
                      <dd className="mt-0.5 tabular-nums font-mono font-medium text-ink">
                        {selectedClip.min_hp_pct}%
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-subtle">Kill Streak</dt>
                      <dd className="mt-0.5 tabular-nums font-mono font-medium text-ink">
                        {selectedClip.kill_streak ?? 1}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-subtle">Recovered</dt>
                      <dd className="mt-0.5 font-medium text-ink">
                        {selectedClip.is_recovered_from_short ? "Yes" : "No"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-subtle">Pan Keyframes</dt>
                      <dd className="mt-0.5 tabular-nums font-mono text-ink-muted">
                        {selectedClip.pan_keyframes.length}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-subtle">Match ID</dt>
                      <dd className="mt-0.5 truncate font-mono text-[11px] text-ink-muted">
                        {selectedClip.match_id}
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>

              {/* Inspector Actions */}
              <div className="flex flex-col gap-2 sm:flex-row">
                <button
                  type="button"
                  onClick={() => handleCopyMetadata(selectedClip)}
                  className="button-secondary flex-1"
                >
                  {copiedClipId === selectedClip.id ? (
                    <>
                      <Check
                        className="h-3.5 w-3.5 text-success"
                        aria-hidden="true"
                      />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Copy Title &amp; Tags</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => onAddToChamber(selectedClip)}
                  className="button-primary flex-1"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {chamberSlotIndex >= 0
                      ? `In Slot ${chamberSlotIndex + 1}`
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
