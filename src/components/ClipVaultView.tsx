import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  Crosshair,
  Film,
  Loader2,
  Plus,
  Recycle,
  Scissors,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import {
  importEditedShorts,
  retrimClip,
  runDemoRecoverEditedMontage,
} from "../lib/bridge";
import {
  copyToClipboard,
  formatSeconds,
  formatTagLabel,
} from "../lib/format";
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

const TAG_FILTERS: Array<{ label: string; value: PlayTag | null }> = [
  { label: "All", value: null },
  { label: "Curtain Call", value: "curtain_call" },
  { label: "1v1 Solo", value: "solo1v1" },
  { label: "Multikill", value: "multikill" },
  { label: "Clutch <20%", value: "clutch_low_hp" },
  { label: "Recovered", value: "recovered" },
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
  const [previewMode, setPreviewMode] = useState<"rendered" | "raw">("rendered");

  // Trim slider state for selected clip
  const [trimStart, setTrimStart] = useState<number>(0);
  const [trimEnd, setTrimEnd] = useState<number>(10);
  const [isRetrimming, setIsRetrimming] = useState(false);
  const [copiedClipId, setCopiedClipId] = useState<string | null>(null);

  // Native <dialog> recovery modal state
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [pathsText, setPathsText] = useState<string>("");
  const [splitMontageCuts, setSplitMontageCuts] = useState<boolean>(true);
  const [isRecovering, setIsRecovering] = useState<boolean>(false);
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
  }, [selectedClip?.id, selectedClip?.trim_start_sec, selectedClip?.trim_end_sec]);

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
      setRecoveryError("Paste at least one edited Short file path.");
      return;
    }

    setIsRecovering(true);
    setRecoveryError(null);
    try {
      const results = await importEditedShorts(paths, splitMontageCuts);
      setRecoveryResults(results);
      const count = results.reduce(
        (sum, r) => sum + r.imported_clips.length,
        0
      );
      await onClipsUpdated();
      onNotify(
        `Recovered ${count} clip${count === 1 ? "" : "s"} into Clip Vault.`
      );
    } catch (err) {
      setRecoveryError(
        err instanceof Error ? err.message : "Failed to recover edited Shorts."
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
      const count = results.reduce(
        (sum, r) => sum + r.imported_clips.length,
        0
      );
      await onClipsUpdated();
      onNotify(
        `Demo recovery split sample montage into ${count} reusable clips.`
      );
    } catch (err) {
      setRecoveryError(
        err instanceof Error ? err.message : "Sample recovery failed."
      );
    } finally {
      setIsRecovering(false);
    }
  };

  const handleRetrim = async () => {
    if (!selectedClip) return;
    setIsRetrimming(true);
    try {
      await retrimClip(selectedClip.id, trimStart, trimEnd);
      await onClipsUpdated();
      onNotify(
        `Re-rendered 9:16 Short (${formatSeconds(trimStart)} – ${formatSeconds(trimEnd)}).`
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Could not re-render trim."
      );
    } finally {
      setIsRetrimming(false);
    }
  };

  const handleCopyMetadata = async (clip: ClipRecord) => {
    const payload = `${clip.suggested_title}\n\n${clip.suggested_hashtags}`;
    const ok = await copyToClipboard(payload);
    if (ok) {
      setCopiedClipId(clip.id);
      onNotify("Copied title & hashtags to clipboard.");
      setTimeout(() => {
        setCopiedClipId((curr) => (curr === clip.id ? null : curr));
      }, 1800);
    } else {
      onNotify("Clipboard permission unavailable in this browser.");
    }
  };

  const activeMediaUrl = selectedClip
    ? previewMode === "rendered"
      ? selectedClip.rendered_media_url ?? selectedClip.raw_media_url
      : selectedClip.raw_media_url ?? selectedClip.rendered_media_url
    : null;

  const chamberSlotIndex = selectedClip
    ? chamberClipIds.indexOf(selectedClip.id)
    : -1;
  const romanSlots = ["I", "II", "III", "IV"];

  return (
    <section className="space-y-5">
      {/* Header & Filter Bar */}
      <div className="virtuoso-panel rounded-[20px] p-4 sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-zinc-100">
              Clip Vault
            </h1>
            <p className="mt-0.5 text-sm text-zinc-400">
              Inspect 9:16 Jhin plays, fine-tune trims, or recover segments from
              previously edited Shorts.
            </p>
          </div>

          <button
            type="button"
            onClick={openRecoveryModal}
            className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-[#D4AF37]/40 bg-[#D4AF37]/12 px-4 py-2 text-xs font-semibold text-[#D4AF37] transition-transform hover:bg-[#D4AF37]/20 active:scale-[0.96]"
          >
            <Recycle className="h-4 w-4" aria-hidden="true" />
            <span>Recover From Edited Shorts</span>
          </button>
        </div>

        {/* Filter Controls */}
        <div className="mt-4 flex flex-col gap-3 border-t border-white/8 pt-4 lg:flex-row lg:items-center lg:justify-between">
          {/* Tag filter pills */}
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label="Filter clips by play tag"
          >
            {TAG_FILTERS.map((item) => {
              const active = (filter.tag ?? null) === item.value;
              return (
                <button
                  key={item.label}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    onFilterChange({ ...filter, tag: item.value })
                  }
                  className={`min-h-10 rounded-xl px-3.5 py-2 text-xs font-medium transition-transform active:scale-[0.96] ${
                    active
                      ? "bg-[#D4AF37] text-[#0B0C10] shadow-sm shadow-[#D4AF37]/25"
                      : "bg-[#191C26] text-zinc-300 hover:bg-white/8 hover:text-white"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          {/* Enemy search + Unused Only toggle */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 sm:w-56 sm:flex-none">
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
                className="min-h-10 w-full rounded-xl bg-[#191C26] py-2 pl-9 pr-3 text-xs text-zinc-100 placeholder:text-zinc-500 ring-1 ring-white/10 focus:ring-[#D4AF37]/60"
              />
            </div>

            <button
              type="button"
              aria-pressed={filter.unused_only}
              onClick={() =>
                onFilterChange({
                  ...filter,
                  unused_only: !filter.unused_only,
                })
              }
              className={`inline-flex min-h-10 items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium ring-1 transition-transform active:scale-[0.96] ${
                filter.unused_only
                  ? "bg-[#C83E4D]/20 text-[#f3a6ae] ring-[#C83E4D]/50"
                  : "bg-[#191C26] text-zinc-300 ring-white/10 hover:text-white"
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
          </div>
        </div>
      </div>

      {/* Main Two-Column Vault + 9:16 Inspector */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Clip List */}
        <div className="virtuoso-panel rounded-[20px] p-3 xl:col-span-5">
          <div className="flex items-center justify-between px-2 pb-3 pt-1">
            <h2 className="text-sm font-semibold text-zinc-200">
              Captured Plays
            </h2>
            <span className="tabular-nums text-xs text-zinc-400">
              {clips.length} clip{clips.length === 1 ? "" : "s"}
            </span>
          </div>

          {clips.length === 0 ? (
            <div className="virtuoso-subpanel rounded-[12px] p-6 text-center">
              <Film
                className="mx-auto h-7 w-7 text-zinc-500"
                aria-hidden="true"
              />
              <p className="mt-2 text-sm font-medium text-zinc-300">
                No clips match the current filter
              </p>
              <p className="mt-1 text-xs text-zinc-400">
                Simulate a Jhin match or recover clips from edited Shorts to
                populate your vault.
              </p>
            </div>
          ) : (
            <ul className="space-y-2.5 max-h-[680px] overflow-y-auto pr-1">
              {clips.map((clip) => {
                const isSelected = selectedClip?.id === clip.id;
                const trimLen = Math.max(
                  0,
                  clip.trim_end_sec - clip.trim_start_sec
                );
                const slotPos = chamberClipIds.indexOf(clip.id);
                return (
                  <li key={clip.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedClipId(clip.id)}
                      className={`w-full rounded-[12px] p-3.5 text-left transition-transform active:scale-[0.98] ${
                        isSelected
                          ? "bg-[#1E2230] ring-1 ring-[#D4AF37]/60"
                          : "virtuoso-subpanel hover:bg-[#1F2330]"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-semibold text-zinc-100">
                              vs {clip.enemy_champion ?? "Unknown"}
                            </span>
                            {clip.is_recovered_from_short && (
                              <span className="rounded-md bg-[#D4AF37]/15 px-1.5 py-0.5 text-[11px] font-medium text-[#D4AF37]">
                                Recovered
                              </span>
                            )}
                            {clip.used_in_short && (
                              <span className="rounded-md bg-zinc-700/60 px-1.5 py-0.5 text-[11px] font-medium text-zinc-300">
                                Used
                              </span>
                            )}
                            {slotPos >= 0 && (
                              <span className="rounded-md bg-[#C83E4D]/25 px-1.5 py-0.5 text-[11px] font-semibold text-[#f3a6ae]">
                                Shot {romanSlots[slotPos]}
                              </span>
                            )}
                          </div>
                          <p className="mt-1 truncate text-xs text-zinc-300">
                            {clip.suggested_title}
                          </p>
                        </div>

                        <span className="tabular-nums shrink-0 rounded-lg bg-black/35 px-2 py-1 text-xs font-medium text-zinc-200">
                          {formatSeconds(trimLen)}
                        </span>
                      </div>

                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap gap-1">
                          {clip.tags.map((tag) => (
                            <span
                              key={tag}
                              className="rounded-md bg-white/5 px-2 py-0.5 text-[11px] text-zinc-300"
                            >
                              {formatTagLabel(tag)}
                            </span>
                          ))}
                        </div>
                        <span className="tabular-nums text-[11px] text-zinc-400">
                          Min HP {clip.min_hp_pct}%
                        </span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Side-by-side 9:16 Preview & Trim Controls */}
        <div className="virtuoso-panel rounded-[20px] p-4 sm:p-5 xl:col-span-7">
          {!selectedClip ? (
            <div className="flex h-full min-h-[380px] items-center justify-center text-sm text-zinc-400">
              Select a clip from the vault to inspect and trim it.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
              {/* 9:16 Video Frame */}
              <div className="flex flex-col items-center gap-3 md:col-span-5">
                <div
                  className="inline-flex rounded-xl bg-[#191C26] p-1"
                  role="group"
                  aria-label="Preview source mode"
                >
                  <button
                    type="button"
                    aria-pressed={previewMode === "rendered"}
                    onClick={() => setPreviewMode("rendered")}
                    className={`min-h-10 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                      previewMode === "rendered"
                        ? "bg-[#D4AF37] text-[#0B0C10]"
                        : "text-zinc-300 hover:text-white"
                    }`}
                  >
                    Rendered 9:16 Short
                  </button>
                  <button
                    type="button"
                    aria-pressed={previewMode === "raw"}
                    onClick={() => setPreviewMode("raw")}
                    className={`min-h-10 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                      previewMode === "raw"
                        ? "bg-[#D4AF37] text-[#0B0C10]"
                        : "text-zinc-300 hover:text-white"
                    }`}
                  >
                    Raw Gameplay Crop
                  </button>
                </div>

                <div className="media-frame relative aspect-[9/16] w-full max-w-[260px] overflow-hidden rounded-[16px] bg-[#07080B]">
                  {activeMediaUrl ? (
                    <video
                      key={`${selectedClip.id}-${previewMode}-${activeMediaUrl}`}
                      src={activeMediaUrl}
                      controls
                      playsInline
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col justify-between p-4 text-center">
                      <div className="rounded-lg bg-black/55 px-2.5 py-1 text-[11px] font-medium tracking-wide text-[#D4AF37] ring-1 ring-[#D4AF37]/30">
                        @jnrgames1 · 9:16{" "}
                        {previewMode === "rendered" ? "Short" : "Raw Crop"}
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
                          {formatSeconds(trimStart)} →{" "}
                          {formatSeconds(trimEnd)} (
                          {formatSeconds(Math.max(0, trimEnd - trimStart))})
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
                </div>
              </div>

              {/* Inspector Metadata & Trim Sliders */}
              <div className="flex flex-col justify-between gap-4 md:col-span-7">
                <div className="space-y-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-semibold text-zinc-100">
                        {selectedClip.suggested_title}
                      </h2>
                    </div>
                    <p className="mt-1 text-xs text-[#D4AF37]">
                      {selectedClip.suggested_hashtags}
                    </p>
                    <p className="mt-1.5 tabular-nums text-xs text-zinc-400">
                      Match {selectedClip.match_id} · Total duration{" "}
                      {formatSeconds(selectedClip.duration_sec)}
                    </p>
                  </div>

                  {/* Trim Range Sliders */}
                  <div className="virtuoso-subpanel space-y-3 rounded-[14px] p-4">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                        <Scissors
                          className="h-3.5 w-3.5 text-[#D4AF37]"
                          aria-hidden="true"
                        />
                        Trim Window
                      </span>
                      <span className="tabular-nums text-xs font-medium text-[#D4AF37]">
                        Output:{" "}
                        {formatSeconds(Math.max(0.5, trimEnd - trimStart))}
                      </span>
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-xs">
                        <label
                          htmlFor="trim-start-slider"
                          className="font-medium text-zinc-300"
                        >
                          Trim Start (`trim_start_sec`)
                        </label>
                        <span className="tabular-nums font-semibold text-zinc-100">
                          {formatSeconds(trimStart)}
                        </span>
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
                        className="virtuoso-range mt-1"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-xs">
                        <label
                          htmlFor="trim-end-slider"
                          className="font-medium text-zinc-300"
                        >
                          Trim End (`trim_end_sec`)
                        </label>
                        <span className="tabular-nums font-semibold text-zinc-100">
                          {formatSeconds(trimEnd)}
                        </span>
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
                        className="virtuoso-range range-crimson mt-1"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={handleRetrim}
                      disabled={isRetrimming}
                      className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#11131A] px-4 py-2 text-xs font-semibold text-zinc-100 ring-1 ring-white/15 transition-transform hover:bg-white/10 active:scale-[0.96] disabled:opacity-60"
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
                </div>

                {/* Action Buttons */}
                <div className="flex flex-col gap-2.5 sm:flex-row">
                  <button
                    type="button"
                    onClick={() => handleCopyMetadata(selectedClip)}
                    className="inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-xl bg-[#191C26] px-4 py-2.5 text-xs font-semibold text-zinc-100 ring-1 ring-white/12 transition-transform hover:bg-white/10 active:scale-[0.96]"
                  >
                    {copiedClipId === selectedClip.id ? (
                      <>
                        <Check
                          className="h-4 w-4 text-emerald-400"
                          aria-hidden="true"
                        />
                        <span>Copied Title & Hashtags</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4" aria-hidden="true" />
                        <span>Copy Title & Hashtags</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => onAddToChamber(selectedClip)}
                    className="inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-xl bg-[#D4AF37] px-4 py-2.5 text-xs font-semibold text-[#0B0C10] shadow-md shadow-[#D4AF37]/20 transition-transform hover:bg-[#e1be49] active:scale-[0.96]"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {chamberSlotIndex >= 0
                        ? `Loaded in Shot ${romanSlots[chamberSlotIndex]}`
                        : "Load into Sniper Chamber"}
                    </span>
                  </button>
                </div>
              </div>
            </div>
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
                Reverse-extract clean gameplay clips from previously rendered
                9:16 Shorts or multi-clip Sniper montages.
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
                placeholder="/Users/milos-dev/Movies/Clipper/exports/best_sniper_part9.mp4"
                className="mt-1.5 w-full rounded-xl bg-[#0B0C10] p-3 text-xs text-zinc-100 placeholder:text-zinc-500 ring-1 ring-white/12 focus:ring-[#D4AF37]/60"
              />
            </div>

            <label className="flex min-h-10 cursor-pointer items-center gap-3 rounded-xl bg-[#191C26] px-3.5 py-2.5 text-xs text-zinc-200 ring-1 ring-white/10">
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
                className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-[#D4AF37]/40 bg-[#D4AF37]/12 px-3.5 py-2 text-xs font-semibold text-[#D4AF37] transition-transform hover:bg-[#D4AF37]/20 active:scale-[0.96] disabled:opacity-60"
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
                    <span>Import & Recover</span>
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
