import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  Crosshair,
  Eye,
  Film,
  History,
  Loader2,
  Minus,
  Plus,
  Scissors,
  Search,
  Sparkles,
  ThumbsUp,
  MessageSquare,
  Share2,
  X,
} from "lucide-react";
import {
  importEditedShorts,
  retrimClip,
  runDemoRecoverEditedMontage,
} from "../lib/bridge";
import { copyToClipboard, formatSeconds, formatTagLabel } from "../lib/format";
import type {
  ClipFilter,
  ClipRecord,
  PlayTag,
  RecoveredShortImportResult,
} from "../types/contracts";

interface ClipVaultViewProps {
  clips: ClipRecord[];
  filter: ClipFilter;
  chamberClipIds: string[];
  onFilterChange: (next: ClipFilter) => void;
  onClipsUpdated: () => Promise<void>;
  onAddToChamber: (clip: ClipRecord) => void;
  onNotify: (message: string) => void;
}

const TAG_FILTERS: { value: PlayTag | null; label: string }[] = [
  { value: null, label: "All" },
  { value: "curtain_call", label: "Curtain Call" },
  { value: "solo1v1", label: "1v1 Solo" },
  { value: "multikill", label: "Multikill" },
  { value: "clutch_low_hp", label: "Clutch <20%" },
  { value: "recovered", label: "Recovered" },
];

export function ClipVaultView({
  clips,
  filter,
  chamberClipIds,
  onFilterChange,
  onClipsUpdated,
  onAddToChamber,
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
  const [copiedClipId, setCopiedClipId] = useState<string | null>(null);

  // Recovery modal (<dialog>) state
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [pathsText, setPathsText] = useState("");
  const [splitMontageCuts, setSplitMontageCuts] = useState(true);
  const [isRecovering, setIsRecovering] = useState(false);
  const [recoveryResults, setRecoveryResults] = useState<
    RecoveredShortImportResult[]
  >([]);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);

  const selectedClip = useMemo(() => {
    if (clips.length === 0) return null;
    return clips.find((c) => c.id === selectedClipId) ?? clips[0];
  }, [clips, selectedClipId]);

  useEffect(() => {
    if (selectedClip) {
      setTrimStart(selectedClip.trim_start_sec);
      setTrimEnd(selectedClip.trim_end_sec);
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
            { time_sec: Math.max(1, selectedClip.duration_sec), center_x_norm: 0.5 },
          ];
    const maxT = Math.max(
      selectedClip.duration_sec,
      kfs[kfs.length - 1]?.time_sec ?? 1,
      0.1
    );
    const pts = kfs.map((kf) => {
      const x = ((kf.time_sec / maxT) * 280).toFixed(1);
      const y = ((1 - Math.min(1, Math.max(0, kf.center_x_norm))) * 48 + 8).toFixed(1);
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

  const handleCopyMetadata = async (clip: ClipRecord) => {
    const ok = await copyToClipboard(
      `${clip.suggested_title}\n\n${clip.suggested_hashtags}`
    );
    if (ok) {
      setCopiedClipId(clip.id);
      onNotify("Copied Shorts title & hashtags.");
      setTimeout(() => {
        setCopiedClipId((curr) => (curr === clip.id ? null : curr));
      }, 1800);
    }
  };

  const openRecoveryModal = () => {
    setRecoveryError(null);
    dialogRef.current?.showModal();
  };

  const handleImportShorts = async (e: React.FormEvent) => {
    e.preventDefault();
    const paths = pathsText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (paths.length === 0) {
      setRecoveryError("Enter at least one edited Short file path.");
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
        `Recovered ${totalImported} clip${totalImported === 1 ? "" : "s"} from edited Shorts.`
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
        `Demo recovery extracted ${totalImported} gameplay segments from sample montage.`
      );
    } catch (err) {
      setRecoveryError(
        err instanceof Error ? err.message : "Sample recovery failed."
      );
    } finally {
      setIsRecovering(false);
    }
  };

  const romanSlots = ["I", "II", "III", "IV"];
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
      {/* Compact Filter & Recovery Toolbar */}
      <div className="virtuoso-panel flex flex-col gap-3 rounded-[20px] p-3.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          {TAG_FILTERS.map((item) => {
            const active = (filter.tag ?? null) === item.value;
            return (
              <button
                key={item.label}
                type="button"
                aria-pressed={active}
                onClick={() => onFilterChange({ ...filter, tag: item.value })}
                className={`min-h-10 rounded-xl px-3.5 py-2 text-xs font-medium transition-transform active:scale-[0.96] ${
                  active
                    ? "bg-[#D4AF37] text-[#08090D] shadow-sm shadow-[#D4AF37]/25"
                    : "bg-[#161923] text-zinc-300 hover:bg-white/8 hover:text-white"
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
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400"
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
              className="min-h-10 w-full rounded-xl bg-[#0B0D12] py-2 pl-9 pr-3 text-xs text-zinc-100 placeholder:text-zinc-500 ring-1 ring-white/10 focus:ring-[#D4AF37]/60"
            />
          </div>

          <button
            type="button"
            aria-pressed={filter.unused_only}
            onClick={() =>
              onFilterChange({ ...filter, unused_only: !filter.unused_only })
            }
            className={`inline-flex min-h-10 items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium ring-1 transition-transform active:scale-[0.96] ${
              filter.unused_only
                ? "bg-[#C83E4D]/20 text-[#f3a6ae] ring-[#C83E4D]/50"
                : "bg-[#161923] text-zinc-300 ring-white/10 hover:text-white"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                filter.unused_only ? "bg-[#C83E4D]" : "bg-zinc-500"
              }`}
              aria-hidden="true"
            />
            <span>Unused Only</span>
          </button>

          <button
            type="button"
            onClick={openRecoveryModal}
            className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#D4AF37]/15 pl-3.5 pr-4 py-2 text-xs font-semibold text-[#D4AF37] ring-1 ring-[#D4AF37]/35 transition-transform hover:bg-[#D4AF37]/25 active:scale-[0.96]"
          >
            <History className="h-4 w-4" aria-hidden="true" />
            <span>Recover Edited Shorts</span>
          </button>
        </div>
      </div>

      {/* 3-Column Shorts NLE Workspace */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Column 1 (4/12): Visual Clip Reel */}
        <div className="virtuoso-panel flex flex-col rounded-[20px] p-3 xl:col-span-4">
          <div className="flex items-center justify-between px-2 pb-2.5 pt-1">
            <div>
              <h1 className="text-sm font-semibold text-zinc-100">
                Clip Vault
              </h1>
              <p className="text-[11px] text-zinc-400">
                Auto-tagged highlights &amp; recovered plays
              </p>
            </div>
            <span className="tabular-nums rounded-lg bg-[#0B0D12] px-2.5 py-1 text-xs font-medium text-zinc-300 ring-1 ring-white/8">
              {clips.length} clip{clips.length === 1 ? "" : "s"}
            </span>
          </div>

          {clips.length === 0 ? (
            <div className="virtuoso-subpanel rounded-[14px] p-6 text-center">
              <Film
                className="mx-auto h-7 w-7 text-zinc-500"
                aria-hidden="true"
              />
              <p className="mt-2 text-sm font-medium text-zinc-200">
                No clips match the current filter
              </p>
              <p className="mt-1 text-xs text-zinc-400">
                Click Simulate Match in the header or recover clips from edited
                Shorts.
              </p>
            </div>
          ) : (
            <ul className="max-h-[590px] space-y-2.5 overflow-y-auto pr-1">
              {clips.map((clip) => {
                const isSelected = selectedClip?.id === clip.id;
                const trimLen = Math.max(
                  0,
                  clip.trim_end_sec - clip.trim_start_sec
                );
                const slotPos = chamberClipIds.indexOf(clip.id);
                const isLowHp = clip.min_hp_pct <= 22;

                return (
                  <li key={clip.id}>
                    <div
                      className={`virtuoso-subpanel virtuoso-card-interactive rounded-[16px] p-2.5 ${
                        isSelected
                          ? "bg-[#1A1D29] ring-1 ring-[#D4AF37]/70"
                          : ""
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedClipId(clip.id)}
                        className="flex w-full items-start gap-3 text-left transition-transform active:scale-[0.99]"
                      >
                        {/* 16:9 Thumbnail Frame (concentric 8px inside 16px w/ 8px-ish inset) */}
                        <div className="relative aspect-video w-28 shrink-0 overflow-hidden rounded-[8px] bg-[#08090D]">
                          {clip.thumbnail_url ? (
                            <img
                              src={clip.thumbnail_url}
                              alt={`Jhin vs ${clip.enemy_champion ?? "Enemy"}`}
                              className="img-hairline h-full w-full rounded-[8px] object-cover"
                            />
                          ) : (
                            <div className="img-hairline flex h-full w-full items-center justify-center rounded-[8px] bg-[#0B0D12]">
                              <img
                                src="/assets/virtuoso-crest.png"
                                alt=""
                                className="h-9 w-9 rounded-md object-cover opacity-80"
                              />
                            </div>
                          )}
                          <span className="tabular-nums absolute bottom-1 right-1 rounded bg-black/80 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-100">
                            {formatSeconds(trimLen)}
                          </span>
                        </div>

                        {/* Metadata & HP Clutch Bar */}
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-semibold text-zinc-100">
                              vs {clip.enemy_champion ?? "Unknown"}
                            </span>
                            {clip.is_recovered_from_short && (
                              <span className="rounded bg-[#D4AF37]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#D4AF37]">
                                Recovered
                              </span>
                            )}
                            {clip.used_in_short && (
                              <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-medium text-zinc-300">
                                Used
                              </span>
                            )}
                            {slotPos >= 0 && (
                              <span className="rounded bg-[#C83E4D]/25 px-1.5 py-0.5 text-[10px] font-semibold text-[#f3a6ae]">
                                Shot {romanSlots[slotPos]}
                              </span>
                            )}
                          </div>

                          <p className="mt-1 truncate text-[11px] text-zinc-300">
                            {clip.suggested_title}
                          </p>

                          <div className="mt-2 flex flex-wrap gap-1">
                            {clip.tags.slice(0, 3).map((tag) => (
                              <span
                                key={tag}
                                className="rounded bg-white/6 px-1.5 py-0.5 text-[10px] text-zinc-300"
                              >
                                {formatTagLabel(tag)}
                              </span>
                            ))}
                          </div>
                        </div>
                      </button>

                      {/* Min-HP Survival Bar + Quick Shot Load */}
                      <div className="mt-2 flex items-center justify-between gap-2 border-t border-white/6 pt-2">
                        <div className="flex flex-1 items-center gap-2">
                          <span
                            className={`tabular-nums text-[10px] font-semibold ${
                              isLowHp ? "text-[#f3a6ae]" : "text-zinc-400"
                            }`}
                          >
                            HP {clip.min_hp_pct}%
                          </span>
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-black/50">
                            <div
                              className={`h-full rounded-full ${
                                isLowHp ? "bg-[#C83E4D]" : "bg-emerald-500/70"
                              }`}
                              style={{
                                width: `${Math.min(100, Math.max(6, clip.min_hp_pct))}%`,
                              }}
                            />
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => onAddToChamber(clip)}
                          className="inline-flex min-h-8 items-center gap-1 rounded-lg bg-white/6 px-2.5 py-1 text-[11px] font-medium text-[#D4AF37] transition-transform hover:bg-white/12 active:scale-[0.96]"
                        >
                          <Plus className="h-3 w-3" aria-hidden="true" />
                          <span>{slotPos >= 0 ? `Shot ${romanSlots[slotPos]}` : "Load Shot"}</span>
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Column 2 (4/12): 9:16 Vertical Theatre Stage & YouTube Safe Zone */}
        <div className="virtuoso-panel flex flex-col items-center justify-between rounded-[20px] p-4 xl:col-span-4">
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div
              className="inline-flex rounded-xl bg-[#0B0D12] p-1 ring-1 ring-white/8"
              role="group"
              aria-label="Preview source mode"
            >
              <button
                type="button"
                aria-pressed={previewMode === "rendered"}
                onClick={() => setPreviewMode("rendered")}
                className={`min-h-9 rounded-lg px-3 py-1 text-xs font-medium transition-colors ${
                  previewMode === "rendered"
                    ? "bg-[#D4AF37] text-[#08090D]"
                    : "text-zinc-300 hover:text-white"
                }`}
              >
                9:16 Short
              </button>
              <button
                type="button"
                aria-pressed={previewMode === "raw"}
                onClick={() => setPreviewMode("raw")}
                className={`min-h-9 rounded-lg px-3 py-1 text-xs font-medium transition-colors ${
                  previewMode === "raw"
                    ? "bg-[#D4AF37] text-[#08090D]"
                    : "text-zinc-300 hover:text-white"
                }`}
              >
                Raw Crop
              </button>
            </div>

            <button
              type="button"
              aria-pressed={showYtSafeZone}
              onClick={() => setShowYtSafeZone((prev) => !prev)}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-xl px-3 py-1 text-xs font-medium ring-1 transition-transform active:scale-[0.96] ${
                showYtSafeZone
                  ? "bg-[#C83E4D]/20 text-[#f3a6ae] ring-[#C83E4D]/50"
                  : "bg-[#0B0D12] text-zinc-300 ring-white/10 hover:text-white"
              }`}
            >
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              <span>YT Safe Zone</span>
            </button>
          </div>

          {/* Concentric Phone Theatre Bezel: rounded-[24px] + p-2 -> inner rounded-[16px] */}
          <div className="my-3 rounded-[24px] bg-[#06070A] p-2 shadow-[0_0_0_1px_rgba(255,255,255,0.09),0_24px_50px_-14px_rgba(0,0,0,0.95)]">
            <div className="media-frame relative aspect-[9/16] w-[236px] overflow-hidden rounded-[16px] bg-[#08090D] sm:w-[248px]">
              {!selectedClip ? (
                <div className="flex h-full w-full items-center justify-center p-6 text-center text-xs text-zinc-400">
                  Select a clip from the vault to preview in 9:16.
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
                  <div className="rounded-lg bg-black/60 px-2.5 py-1 text-[11px] font-medium tracking-wide text-[#D4AF37] ring-1 ring-[#D4AF37]/30">
                    @jnrgames1 · 9:16{" "}
                    {previewMode === "rendered" ? "Short" : "Raw"}
                  </div>
                  <div className="space-y-2">
                    <Crosshair
                      className="mx-auto h-9 w-9 text-[#C83E4D]"
                      aria-hidden="true"
                    />
                    <p className="text-sm font-semibold text-zinc-100">
                      Jhin vs {selectedClip.enemy_champion ?? "Enemy"}
                    </p>
                    <p className="tabular-nums text-xs text-zinc-400">
                      {formatSeconds(trimStart)} → {formatSeconds(trimEnd)}
                    </p>
                  </div>
                  <p className="truncate rounded-md bg-white/5 px-2 py-1 text-[10px] text-zinc-400">
                    {previewMode === "rendered"
                      ? selectedClip.rendered_short_path ??
                        "Pending 9:16 render"
                      : selectedClip.raw_clip_path}
                  </p>
                </div>
              )}

              {/* Translucent Non-Blocking YouTube Shorts Safe-Zone Guide (bottom HUD area only) */}
              {selectedClip && showYtSafeZone && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col justify-end bg-gradient-to-t from-black/75 via-black/25 to-transparent p-3 pt-10"
                >
                  <div className="mb-8 flex items-end justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1 drop-shadow-[0_1px_3px_rgba(0,0,0,0.95)]">
                      <p className="text-[11px] font-semibold text-white/90">
                        @jnrgames1
                      </p>
                      <p className="line-clamp-2 text-[10px] leading-snug text-white/80">
                        {selectedClip.suggested_title}
                      </p>
                    </div>

                    <div className="flex flex-col items-center gap-2 text-white/85 drop-shadow-[0_1px_3px_rgba(0,0,0,0.95)]">
                      <ThumbsUp className="h-3.5 w-3.5" />
                      <MessageSquare className="h-3.5 w-3.5" />
                      <Share2 className="h-3.5 w-3.5" />
                      <div className="h-4 w-4 rounded border border-white/60 bg-black/50" />
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          <p className="tabular-nums text-[11px] text-zinc-400">
            {selectedClip
              ? `Active window ${formatSeconds(Math.max(0.5, trimEnd - trimStart))} of ${formatSeconds(selectedClip.duration_sec)}`
              : "1080×1920 @ 60fps target"}
          </p>
        </div>

        {/* Column 3 (4/12): Visual Trim, Pan Curve & Shorts Publish Inspector */}
        <div className="virtuoso-panel flex flex-col justify-between gap-4 rounded-[20px] p-4 xl:col-span-4">
          {!selectedClip ? (
            <div className="flex h-full min-h-[380px] items-center justify-center text-sm text-zinc-400">
              Select a clip to adjust trim points and publish metadata.
            </div>
          ) : (
            <>
              <div className="space-y-4">
                {/* Visual Timeline Bar + Camera Pan Curve */}
                <div className="virtuoso-subpanel space-y-3 rounded-[16px] p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
                      <Scissors
                        className="h-3.5 w-3.5 text-[#D4AF37]"
                        aria-hidden="true"
                      />
                      <span>Trim &amp; Camera Pan Curve</span>
                    </span>
                    <span className="tabular-nums text-xs font-semibold text-[#D4AF37]">
                      {formatSeconds(Math.max(0.5, trimEnd - trimStart))}
                    </span>
                  </div>

                  {/* Camera Pan Sparkline & Active Trim Band */}
                  <div className="virtuoso-well relative overflow-hidden rounded-[12px] p-2.5">
                    <svg
                      viewBox="0 0 280 64"
                      className="h-14 w-full"
                      role="img"
                      aria-label="Camera pan trajectory across clip duration"
                    >
                      <line
                        x1="0"
                        y1="32"
                        x2="280"
                        y2="32"
                        stroke="rgba(255,255,255,0.12)"
                        strokeDasharray="3 3"
                      />
                      <path
                        d={panCurvePath}
                        fill="none"
                        stroke="#D4AF37"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>

                    {/* Active Trim Highlight Track */}
                    <div className="relative mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-white/8">
                      <div
                        className="absolute inset-y-0 rounded-full bg-gradient-to-r from-[#D4AF37] to-[#C83E4D]"
                        style={{
                          left: `${trimLeftPct}%`,
                          width: `${trimWidthPct}%`,
                        }}
                      />
                    </div>

                    <p className="mt-1.5 text-[11px] text-zinc-400">
                      {selectedClip.tags.includes("curtain_call")
                        ? "Curtain Call Center Lock (static 4:5 HUD crop)"
                        : `Dynamic HP-Bar Tracking (${selectedClip.pan_keyframes.length} pan keyframes)`}
                    </p>
                  </div>

                  {/* In Point */}
                  <div>
                    <div className="flex items-center justify-between text-xs">
                      <label
                        htmlFor="trim-start-slider"
                        className="font-medium text-zinc-300"
                      >
                        In Point
                      </label>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setTrimStart((v) => Math.max(0, Number((v - 0.5).toFixed(1))))
                          }
                          aria-label="Nudge In Point earlier by 0.5 seconds"
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-white/6 text-zinc-300 hover:bg-white/12"
                        >
                          <Minus className="h-3 w-3" aria-hidden="true" />
                        </button>
                        <span className="tabular-nums w-12 text-center font-semibold text-zinc-100">
                          {formatSeconds(trimStart)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setTrimStart((v) =>
                              Math.min(trimEnd - 0.5, Number((v + 0.5).toFixed(1)))
                            )
                          }
                          aria-label="Nudge In Point later by 0.5 seconds"
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-white/6 text-zinc-300 hover:bg-white/12"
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
                      className="virtuoso-range mt-0.5"
                    />
                  </div>

                  {/* Out Point */}
                  <div>
                    <div className="flex items-center justify-between text-xs">
                      <label
                        htmlFor="trim-end-slider"
                        className="font-medium text-zinc-300"
                      >
                        Out Point
                      </label>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setTrimEnd((v) =>
                              Math.max(trimStart + 0.5, Number((v - 0.5).toFixed(1)))
                            )
                          }
                          aria-label="Nudge Out Point earlier by 0.5 seconds"
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-white/6 text-zinc-300 hover:bg-white/12"
                        >
                          <Minus className="h-3 w-3" aria-hidden="true" />
                        </button>
                        <span className="tabular-nums w-12 text-center font-semibold text-zinc-100">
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
                          aria-label="Nudge Out Point later by 0.5 seconds"
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-white/6 text-zinc-300 hover:bg-white/12"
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
                      className="virtuoso-range range-crimson mt-0.5"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={handleRetrim}
                    disabled={isRetrimming}
                    className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#0B0D12] pl-3.5 pr-4 py-2 text-xs font-semibold text-zinc-100 ring-1 ring-white/14 transition-transform hover:bg-white/10 active:scale-[0.96] disabled:opacity-60"
                  >
                    {isRetrimming ? (
                      <>
                        <Loader2
                          className="h-3.5 w-3.5 animate-spin"
                          aria-hidden="true"
                        />
                        <span>Re-Rendering Trim…</span>
                      </>
                    ) : (
                      <>
                        <Scissors className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Re-Render Trim</span>
                      </>
                    )}
                  </button>
                </div>

                {/* Shorts Publish Card */}
                <div className="virtuoso-subpanel space-y-2.5 rounded-[16px] p-3.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    YouTube Shorts Packaging
                  </span>
                  <h2 className="text-sm font-semibold text-zinc-100">
                    {selectedClip.suggested_title}
                  </h2>
                  <p className="text-xs text-[#D4AF37]">
                    {selectedClip.suggested_hashtags}
                  </p>
                  <p className="tabular-nums text-[11px] text-zinc-400">
                    Match {selectedClip.match_id}
                  </p>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-col gap-2.5 sm:flex-row">
                <button
                  type="button"
                  onClick={() => handleCopyMetadata(selectedClip)}
                  className="inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-xl bg-[#161923] pl-3.5 pr-4 py-2.5 text-xs font-semibold text-zinc-100 ring-1 ring-white/12 transition-transform hover:bg-white/10 active:scale-[0.96]"
                >
                  {copiedClipId === selectedClip.id ? (
                    <>
                      <Check
                        className="h-4 w-4 text-emerald-400"
                        aria-hidden="true"
                      />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" aria-hidden="true" />
                      <span>Copy Title &amp; Tags</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => onAddToChamber(selectedClip)}
                  className="inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-xl bg-[#D4AF37] pl-3.5 pr-4 py-2.5 text-xs font-semibold text-[#08090D] shadow-md shadow-[#D4AF37]/20 transition-transform hover:bg-[#e1be49] active:scale-[0.96]"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {chamberSlotIndex >= 0
                      ? `Shot ${romanSlots[chamberSlotIndex]} Loaded`
                      : "Load to Chamber"}
                  </span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Native <dialog> Modal for Recovering From Edited Shorts */}
      <dialog
        ref={dialogRef}
        aria-labelledby="recover-modal-title"
        className="virtuoso-dialog"
      >
        <div className="p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h1
                id="recover-modal-title"
                className="text-lg font-semibold text-zinc-100"
              >
                Recover Clips From Edited Shorts
              </h1>
              <p className="mt-1 text-xs text-zinc-400">
                Strips blurred top/bottom letterbox bands and splits hard-cut
                9:16 Sniper montages back into clean gameplay clips.
              </p>
            </div>
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              aria-label="Close recovery modal"
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-white/5 text-zinc-300 transition-transform hover:bg-white/10 hover:text-white active:scale-[0.96]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <form onSubmit={handleImportShorts} className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="recover-paths-input"
                className="block text-xs font-medium text-zinc-200"
              >
                Edited Short File Path(s) — one per line
              </label>
              <textarea
                id="recover-paths-input"
                autoFocus
                rows={3}
                value={pathsText}
                onChange={(e) => setPathsText(e.target.value)}
                placeholder="/Users/milos-dev/Movies/Clipper/exports/best_sniper_part19.mp4"
                className="mt-1.5 w-full rounded-xl bg-[#08090D] p-3 text-xs text-zinc-100 placeholder:text-zinc-500 ring-1 ring-white/12 focus:ring-[#D4AF37]/60"
              />
            </div>

            <label className="flex min-h-10 cursor-pointer items-center gap-3 rounded-xl bg-[#161923] px-3.5 py-2.5 text-xs text-zinc-200 ring-1 ring-white/10">
              <input
                type="checkbox"
                checked={splitMontageCuts}
                onChange={(e) => setSplitMontageCuts(e.target.checked)}
                className="h-4 w-4 accent-[#D4AF37]"
              />
              <span>Auto-split multi-clip montage hard cuts</span>
            </label>

            {recoveryError && (
              <p
                role="alert"
                className="rounded-xl bg-[#C83E4D]/15 px-3 py-2 text-xs text-[#f3a6ae] ring-1 ring-[#C83E4D]/40"
              >
                {recoveryError}
              </p>
            )}

            {recoveryResults.length > 0 && (
              <div className="rounded-xl bg-emerald-500/10 p-3 text-xs text-emerald-200 ring-1 ring-emerald-500/30">
                {recoveryResults.map((res, idx) => (
                  <div key={`${res.source_path}-${idx}`} className="tabular-nums">
                    <span className="font-semibold">
                      {res.imported_clips.length} segment
                      {res.imported_clips.length === 1 ? "" : "s"}
                    </span>{" "}
                    recovered from{" "}
                    <span className="text-emerald-100">{res.source_path}</span>{" "}
                    (crop y={res.detected_crop_y}, h={res.detected_crop_h})
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-col gap-2.5 pt-2 sm:flex-row sm:items-center sm:justify-between">
              <button
                type="button"
                onClick={handleDemoRecovery}
                disabled={isRecovering}
                className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-[#D4AF37]/40 bg-[#D4AF37]/12 pl-3.5 pr-4 py-2 text-xs font-semibold text-[#D4AF37] transition-transform hover:bg-[#D4AF37]/20 active:scale-[0.96] disabled:opacity-60"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Test Recovery on Sample Edited Montage</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => dialogRef.current?.close()}
                  className="inline-flex min-h-10 items-center justify-center rounded-xl bg-white/5 px-4 py-2 text-xs font-medium text-zinc-300 transition-transform hover:bg-white/10 active:scale-[0.96]"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={isRecovering}
                  className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[#C83E4D] px-4 py-2 text-xs font-semibold text-white transition-transform hover:bg-[#d64a59] active:scale-[0.96] disabled:opacity-60"
                >
                  {isRecovering ? (
                    <>
                      <Loader2
                        className="h-3.5 w-3.5 animate-spin"
                        aria-hidden="true"
                      />
                      <span>Recovering…</span>
                    </>
                  ) : (
                    <span>Import &amp; Recover</span>
                  )}
                </button>
              </div>
            </div>
          </form>
        </div>
      </dialog>
    </section>
  );
}
