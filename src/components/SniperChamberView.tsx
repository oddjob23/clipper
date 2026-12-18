import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  Film,
  FolderOpen,
  Layers,
  Loader2,
  Music,
  Plus,
  Sparkles,
  Trash2,
  Wand2,
} from "lucide-react";
import {
  buildSniperMontage,
  deleteMontage,
  formatClipHeading,
  formatEditTemplateLabel,
  openPathInExplorer,
} from "../lib/bridge";
import { copyToClipboard, formatSeconds, formatTagLabel } from "../lib/format";
import type {
  ClipRecord,
  MontageRecord,
  MusicTrack,
  PlayTag,
} from "../types/contracts";

interface SniperChamberViewProps {
  chamberClips: ClipRecord[];
  availableClips: ClipRecord[];
  nextPartNumber: number;
  musicTracks: MusicTrack[];
  montages: MontageRecord[];
  onReorderChamber: (fromIdx: number, toIdx: number) => void;
  onRemoveFromChamber: (clipId: string) => void;
  onAddToChamber: (clip: ClipRecord) => void;
  onAutoLoadChamber: () => void;
  onClearChamber: () => void;
  onMontageBuilt: () => Promise<void>;
  onGoToVault: () => void;
  onNotify: (message: string) => void;
}

const TIMELINE_SLOTS = [
  { index: 0, label: "Slot 1", role: "Hook Opener" },
  { index: 1, label: "Slot 2", role: "Momentum Cut" },
  { index: 2, label: "Slot 3", role: "Setup / Outplay" },
  { index: 3, label: "Slot 4", role: "Climax Finisher" },
];

function defaultPartTitle(partNumber: number): string {
  return `Best Plays in League! Part ${partNumber}`;
}

function displayTagLabel(tag: PlayTag): string {
  if (tag === "curtain_call") return "Ult / Sniper";
  if (tag === "clutch_low_hp") return "Low-HP Clutch";
  return formatTagLabel(tag);
}

export function SniperChamberView({
  chamberClips,
  availableClips,
  nextPartNumber,
  musicTracks,
  montages,
  onReorderChamber,
  onRemoveFromChamber,
  onAddToChamber,
  onAutoLoadChamber,
  onClearChamber,
  onMontageBuilt,
  onGoToVault,
  onNotify,
}: SniperChamberViewProps) {
  const [partNumber, setPartNumber] = useState<number>(nextPartNumber);
  const [customTitle, setCustomTitle] = useState<string>(() =>
    defaultPartTitle(nextPartNumber)
  );
  const [hasEditedTitle, setHasEditedTitle] = useState(false);
  const [selectedTrackId, setSelectedTrackId] = useState<string>(
    musicTracks[0]?.id ?? ""
  );
  const hasSeededTrackRef = useRef(musicTracks.length > 0);
  const [isBuilding, setIsBuilding] = useState(false);
  const [copiedMontageId, setCopiedMontageId] = useState<string | null>(null);
  const [deletingMontageId, setDeletingMontageId] = useState<string | null>(null);

  useEffect(() => {
    setPartNumber(nextPartNumber);
    if (!hasEditedTitle) {
      setCustomTitle(defaultPartTitle(nextPartNumber));
    }
  }, [nextPartNumber, hasEditedTitle]);

  useEffect(() => {
    if (!hasSeededTrackRef.current && musicTracks.length > 0) {
      hasSeededTrackRef.current = true;
      setSelectedTrackId(musicTracks[0].id);
    } else if (
      selectedTrackId &&
      !musicTracks.some((t) => t.id === selectedTrackId)
    ) {
      setSelectedTrackId("");
    }
  }, [musicTracks, selectedTrackId]);

  const handleSelectTrack = (value: string) => {
    hasSeededTrackRef.current = true;
    setSelectedTrackId(value);
  };

  const handleDeleteMontage = async (montage: MontageRecord) => {
    setDeletingMontageId(montage.id);
    try {
      await deleteMontage(montage.id);
      await onMontageBuilt();
      onNotify(`Deleted montage Part ${montage.part_number}.`);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to delete montage."
      );
    } finally {
      setDeletingMontageId(null);
    }
  };

  const totalEstimatedSec = chamberClips.reduce(
    (sum, clip) => sum + Math.max(0.5, clip.trim_end_sec - clip.trim_start_sec),
    0
  );

  const handlePartNumberChange = (rawValue: string) => {
    const parsed = Math.max(1, Math.round(Number(rawValue) || 1));
    setPartNumber(parsed);
    if (!hasEditedTitle) {
      setCustomTitle(defaultPartTitle(parsed));
    }
  };

  const handleRenderMontage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (chamberClips.length === 0) {
      onNotify("Load at least one clip into the timeline first.");
      return;
    }

    setIsBuilding(true);
    try {
      const built = await buildSniperMontage({
        part_number: partNumber,
        clip_ids: chamberClips.map((c) => c.id),
        music_track_id: selectedTrackId || null,
        custom_title: customTitle.trim() || null,
      });
      setHasEditedTitle(false);
      onClearChamber();
      await onMontageBuilt();
      onNotify(
        `Rendered "${built.title}" (${formatSeconds(built.duration_sec)}).`
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to render montage."
      );
    } finally {
      setIsBuilding(false);
    }
  };

  const handleCopyMontageMeta = async (montage: MontageRecord) => {
    const ok = await copyToClipboard(`${montage.title}\n\n${montage.hashtags}`);
    if (ok) {
      setCopiedMontageId(montage.id);
      onNotify("Copied montage title & hashtags.");
      window.setTimeout(() => {
        setCopiedMontageId((curr) => (curr === montage.id ? null : curr));
      }, 1800);
    }
  };

  const unslottedClips = availableClips.filter(
    (c) => !chamberClips.some((s) => s.id === c.id)
  );
  const unusedQuickAddClips = unslottedClips.filter((c) => !c.used_in_short);
  const quickAddList =
    unusedQuickAddClips.length > 0 ? unusedQuickAddClips : unslottedClips;

  return (
    <section className="space-y-4">
      {/* Montage Builder Configuration & Storyboard */}
      <div className="linear-card p-4 sm:p-5 space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-[16px] font-semibold tracking-[-0.02em] text-ink">
              Montage Builder
            </h2>
            <p className="mt-0.5 text-[12px] text-ink-subtle">
              Sequence up to 4 clips into a rapid-cut 9:16 YouTube Short with
              synced music.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="status-badge tabular-nums font-mono">
              {chamberClips.length}/4 slots · {formatSeconds(totalEstimatedSec)}
            </span>

            {unslottedClips.length > 0 && chamberClips.length < 4 && (
              <button
                type="button"
                onClick={onAutoLoadChamber}
                className="button-secondary min-h-9 py-1.5 text-[12px]"
              >
                <Wand2 className="h-3.5 w-3.5 text-ink-subtle" aria-hidden="true" />
                <span>Auto-Fill 4 Clips</span>
              </button>
            )}
          </div>
        </div>

        {/* Render Configuration Bar */}
        <form
          onSubmit={handleRenderMontage}
          className="grid grid-cols-1 gap-3 border-t border-hairline pt-4 lg:grid-cols-12 lg:items-end"
        >
          <div className="lg:col-span-2">
            <label
              htmlFor="montage-part-input"
              className="block text-[12px] font-medium text-ink-muted"
            >
              Part #
            </label>
            <input
              id="montage-part-input"
              type="number"
              min={1}
              value={partNumber}
              onChange={(e) => handlePartNumberChange(e.target.value)}
              className="text-input tabular-nums mt-1.5 font-mono"
            />
          </div>

          <div className="lg:col-span-4">
            <label
              htmlFor="montage-title-input"
              className="block text-[12px] font-medium text-ink-muted"
            >
              Custom Title
            </label>
            <input
              id="montage-title-input"
              type="text"
              value={customTitle}
              onChange={(e) => {
                setHasEditedTitle(true);
                setCustomTitle(e.target.value);
              }}
              className="text-input mt-1.5"
            />
          </div>

          <div className="lg:col-span-3">
            <label
              htmlFor="montage-music-select"
              className="block text-[12px] font-medium text-ink-muted"
            >
              Music Track
            </label>
            <div className="relative mt-1.5">
              <Music
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-tertiary"
                aria-hidden="true"
              />
              <select
                id="montage-music-select"
                value={selectedTrackId}
                onChange={(e) => handleSelectTrack(e.target.value)}
                className="text-input truncate pl-9"
              >
                <option value="">No Music (Game Audio Only)</option>
                {musicTracks.map((track) => (
                  <option key={track.id} value={track.id}>
                    {track.name} ({track.beat_drop_offset_sec.toFixed(1)}s drop)
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="lg:col-span-3">
            <button
              type="submit"
              disabled={isBuilding || chamberClips.length === 0}
              className="button-primary w-full"
            >
              {isBuilding ? (
                <>
                  <Loader2
                    className="h-3.5 w-3.5 animate-spin"
                    aria-hidden="true"
                  />
                  <span className="tabular-nums">
                    Rendering Part {partNumber}…
                  </span>
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Render Montage</span>
                </>
              )}
            </button>
          </div>
        </form>

        {/* 4-Slot Rapid-Cut Timeline Storyboard Strip */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
          {TIMELINE_SLOTS.map((slot) => {
            const clip = chamberClips[slot.index] ?? null;

            return (
              <div
                key={slot.label}
                className={`flex flex-col justify-between rounded-lg border p-3 transition-colors ${
                  clip
                    ? "bg-surface-2 border-hairline-strong"
                    : "bg-canvas border-hairline"
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="tabular-nums inline-flex h-6 w-6 items-center justify-center rounded-xs border border-hairline bg-surface-1 font-mono text-[11px] font-medium text-ink">
                        {slot.index + 1}
                      </span>
                      <div>
                        <p className="text-[12px] font-semibold text-ink">
                          {slot.label}
                        </p>
                        <p className="text-[11px] text-ink-subtle">
                          {slot.role}
                        </p>
                      </div>
                    </div>

                    {clip && (
                      <span className="tabular-nums rounded-xs bg-surface-1 border border-hairline px-1.5 py-0.5 font-mono text-[11px] text-ink-muted">
                        {formatSeconds(
                          Math.max(
                            0.5,
                            clip.trim_end_sec - clip.trim_start_sec
                          )
                        )}
                      </span>
                    )}
                  </div>

                  {clip ? (
                    <div className="mt-3 space-y-2 rounded-md border border-hairline bg-surface-1 p-2.5">
                      {clip.thumbnail_url && (
                        <div className="aspect-video w-full overflow-hidden rounded-xs bg-canvas">
                          <img
                            src={clip.thumbnail_url}
                            alt={`Slot ${slot.index + 1}`}
                            className="img-hairline h-full w-full rounded-xs object-cover"
                          />
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[12px] font-medium text-ink truncate">
                          {formatClipHeading(clip)}
                        </p>
                        <span className="shrink-0 rounded-xs border border-hairline bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-ink-muted">
                          {formatEditTemplateLabel(clip.edit_template)}
                        </span>
                      </div>
                      <p className="line-clamp-2 text-[11px] text-ink-muted">
                        {clip.suggested_title}
                      </p>
                      <div className="flex flex-wrap gap-1">
                        {clip.tags.slice(0, 2).map((tag) => (
                          <span
                            key={tag}
                            className="rounded-xs border border-hairline bg-canvas px-1.5 py-0.5 text-[10px] text-ink-subtle"
                          >
                            {displayTagLabel(tag)}
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="mt-3 flex min-h-[116px] flex-col items-center justify-center rounded-md border border-dashed border-hairline p-3 text-center">
                      <Layers
                        className="h-4 w-4 text-ink-tertiary"
                        aria-hidden="true"
                      />
                      <p className="mt-1.5 text-[11px] text-ink-subtle">
                        Empty timeline slot
                      </p>
                      {quickAddList.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => onAddToChamber(quickAddList[0])}
                          className="button-secondary mt-2 min-h-8 px-2.5 py-1 text-[11px]"
                        >
                          Quick-Load Clip
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={onGoToVault}
                          className="button-tertiary mt-2 min-h-8 px-2.5 py-1 text-[11px]"
                        >
                          Browse Clips
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {clip && (
                  <div className="mt-3 flex items-center justify-between gap-1.5 border-t border-hairline pt-2.5">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          onReorderChamber(slot.index, slot.index - 1)
                        }
                        disabled={slot.index === 0}
                        aria-label={`Move ${slot.label} earlier`}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-hairline bg-surface-1 text-ink-muted hover:border-hairline-strong hover:text-ink active:scale-[0.96] transition-transform disabled:opacity-35"
                      >
                        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onReorderChamber(slot.index, slot.index + 1)
                        }
                        disabled={slot.index >= chamberClips.length - 1}
                        aria-label={`Move ${slot.label} later`}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-hairline bg-surface-1 text-ink-muted hover:border-hairline-strong hover:text-ink active:scale-[0.96] transition-transform disabled:opacity-35"
                      >
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => onRemoveFromChamber(clip.id)}
                      aria-label={`Remove clip from ${slot.label}`}
                      className="inline-flex h-9 items-center gap-1.5 rounded-md border border-hairline bg-surface-1 px-2.5 text-[11px] font-medium text-ink-muted hover:border-hairline-strong hover:text-ink active:scale-[0.96] transition-transform"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Remove</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Quick-Add Unused Clips */}
      <div className="linear-card p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-ink">
              Quick-Add Clips
            </h2>
            <p className="text-[12px] text-ink-subtle">
              Unused clips ready to drop into the timeline
            </p>
          </div>
          <span className="status-badge tabular-nums">
            {quickAddList.length} available
          </span>
        </div>

        {quickAddList.length === 0 ? (
          <div className="linear-well mt-3 p-4 text-center text-[12px] text-ink-subtle">
            All clips are currently loaded in the timeline.
          </div>
        ) : (
          <ul className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {quickAddList.slice(0, 6).map((clip) => (
              <li
                key={clip.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-hairline bg-surface-2 p-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="truncate text-[12px] font-medium text-ink">
                      {formatClipHeading(clip)}
                    </span>
                    <span className="shrink-0 rounded-xs border border-hairline bg-surface-1 px-1.5 py-0.5 text-[10px] font-medium text-ink-muted">
                      {formatEditTemplateLabel(clip.edit_template)}
                    </span>
                    <span className="tabular-nums shrink-0 font-mono text-[11px] text-ink-subtle">
                      {formatSeconds(
                        Math.max(0.5, clip.trim_end_sec - clip.trim_start_sec)
                      )}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-ink-subtle">
                    {clip.suggested_title}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={chamberClips.length >= 4}
                  onClick={() => onAddToChamber(clip)}
                  className="button-secondary min-h-9 shrink-0 px-2.5 py-1 text-[11px]"
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  <span>Add</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Recent Rendered Montages */}
      <div className="linear-card p-4 sm:p-5">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-ink">
              Recent Rendered Montages
            </h2>
            <p className="text-[12px] text-ink-subtle">
              Finished 9:16 exports ready for YouTube Shorts upload
            </p>
          </div>
          <span className="status-badge tabular-nums">
            {montages.length} rendered
          </span>
        </div>

        {montages.length === 0 ? (
          <div className="linear-well mt-4 p-8 text-center">
            <Film
              className="mx-auto h-6 w-6 text-ink-tertiary"
              aria-hidden="true"
            />
            <p className="mt-2 text-[13px] text-ink-muted">
              No montages rendered yet.
            </p>
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {montages.map((montage) => (
              <article
                key={montage.id}
                className="linear-card-elevated flex flex-col justify-between gap-3 p-3.5"
              >
                <div className="flex gap-3.5">
                  <div className="media-frame aspect-[9/16] w-24 shrink-0 overflow-hidden rounded-sm bg-canvas">
                    {montage.media_url ? (
                      <video
                        src={montage.media_url}
                        controls
                        playsInline
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full flex-col items-center justify-center p-2 text-center">
                        <span className="tabular-nums font-mono text-[12px] font-semibold text-ink">
                          Part {montage.part_number}
                        </span>
                        <span className="mt-1 tabular-nums font-mono text-[11px] text-ink-subtle">
                          {formatSeconds(montage.duration_sec)}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="tabular-nums rounded-xs border border-hairline bg-surface-1 px-1.5 py-0.5 font-mono text-[11px] font-medium text-ink">
                        Part {montage.part_number}
                      </span>
                      <span className="tabular-nums font-mono text-[11px] text-ink-subtle">
                        {montage.clip_ids.length} clip
                        {montage.clip_ids.length === 1 ? "" : "s"} ·{" "}
                        {formatSeconds(montage.duration_sec)}
                      </span>
                    </div>
                    <h3 className="text-[13px] font-semibold text-ink leading-snug">
                      {montage.title}
                    </h3>
                    <p className="font-mono text-[11px] text-ink-subtle break-words">
                      {montage.hashtags}
                    </p>
                    <p className="truncate font-mono text-[10px] text-ink-tertiary">
                      {montage.output_path}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopyMontageMeta(montage)}
                    className="button-secondary min-h-9 flex-1 shrink-0 whitespace-nowrap px-3 py-1.5 text-[12px]"
                  >
                    {copiedMontageId === montage.id ? (
                      <>
                        <Check
                          className="h-3.5 w-3.5 shrink-0 text-success"
                          aria-hidden="true"
                        />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Copy Meta</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      void openPathInExplorer(montage.output_path).catch((err) =>
                        onNotify(
                          err instanceof Error
                            ? err.message
                            : "Could not open montage folder."
                        )
                      )
                    }
                    className="button-secondary min-h-9 shrink-0 whitespace-nowrap px-3 py-1.5 text-[12px]"
                  >
                    <FolderOpen
                      className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
                      aria-hidden="true"
                    />
                    <span>Show in Folder</span>
                  </button>

                  <button
                    type="button"
                    disabled={deletingMontageId === montage.id}
                    onClick={() => void handleDeleteMontage(montage)}
                    aria-label={`Delete montage Part ${montage.part_number}`}
                    className="button-tertiary min-h-9 shrink-0 whitespace-nowrap px-2.5 py-1.5 text-[12px]"
                  >
                    {deletingMontageId === montage.id ? (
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
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
