import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  Crosshair,
  Film,
  Loader2,
  Music,
  Sparkles,
  Trash2,
  Wand2,
} from "lucide-react";
import { buildSniperMontage } from "../lib/bridge";
import { copyToClipboard, formatSeconds, formatTagLabel } from "../lib/format";
import type {
  ClipRecord,
  MontageRecord,
  MusicTrack,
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

const SHOT_SLOTS = [
  { numeral: "I", title: "Shot I", subtitle: "Opening Snipe" },
  { numeral: "II", title: "Shot II", subtitle: "Tempo Escalation" },
  { numeral: "III", title: "Shot III", subtitle: "Setup / Prediction" },
  { numeral: "IV", title: "Shot IV", subtitle: "Curtain Call Finale" },
];

function defaultPartTitle(partNumber: number): string {
  return `Best SNIPER In LEAGUE! Part ${partNumber}!🎯🎶`;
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
  const [customTitle, setCustomTitle] = useState<string>(() =>
    defaultPartTitle(nextPartNumber)
  );
  const [hasEditedTitle, setHasEditedTitle] = useState(false);
  const [selectedTrackId, setSelectedTrackId] = useState<string>(
    musicTracks[0]?.id ?? ""
  );
  const [isBuilding, setIsBuilding] = useState(false);
  const [copiedMontageId, setCopiedMontageId] = useState<string | null>(null);

  useEffect(() => {
    if (!hasEditedTitle) {
      setCustomTitle(defaultPartTitle(nextPartNumber));
    }
  }, [nextPartNumber, hasEditedTitle]);

  useEffect(() => {
    if (!selectedTrackId && musicTracks.length > 0) {
      setSelectedTrackId(musicTracks[0].id);
    }
  }, [musicTracks, selectedTrackId]);

  const totalEstimatedSec = chamberClips.reduce(
    (sum, clip) => sum + Math.max(0.5, clip.trim_end_sec - clip.trim_start_sec),
    0
  );

  const handleRenderMontage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (chamberClips.length === 0) {
      onNotify("Load at least one clip into the Sniper Chamber first.");
      return;
    }

    setIsBuilding(true);
    try {
      const built = await buildSniperMontage({
        part_number: nextPartNumber,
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
        err instanceof Error ? err.message : "Failed to render Sniper Montage."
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
      setTimeout(() => {
        setCopiedMontageId((curr) => (curr === montage.id ? null : curr));
      }, 1800);
    }
  };

  const unslottedClips = availableClips.filter(
    (c) => !chamberClips.some((s) => s.id === c.id)
  );
  const dialRotation = chamberClips.length * 90;

  return (
    <section className="space-y-5">
      {/* 4-Shot Chamber Hero w/ Rotating Revolver Cylinder */}
      <div className="virtuoso-panel rounded-[20px] p-4 sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-4">
            <div className="relative h-20 w-20 shrink-0 rounded-full bg-[#08090D] p-1 shadow-[0_0_0_1px_rgba(212,175,55,0.35),0_12px_28px_-6px_rgba(0,0,0,0.9)]">
              <img
                src="/assets/revolver-chamber.png"
                alt="Jhin 4-shot revolver cylinder"
                className="img-hairline h-full w-full rounded-full object-cover transition-transform duration-500 ease-out"
                style={{ transform: `rotate(${dialRotation}deg)` }}
              />
              <span className="tabular-nums absolute -bottom-1 -right-1 rounded-md bg-[#C83E4D] px-1.5 py-0.5 text-[10px] font-bold text-white shadow">
                {chamberClips.length}/4
              </span>
            </div>

            <div>
              <h1 className="text-xl font-semibold tracking-tight text-zinc-100">
                Sniper Chamber
              </h1>
              <p className="mt-0.5 text-sm text-zinc-400">
                Load up to four Jhin highlights, pair a serene or hype track,
                and stitch a hard-cut 9:16 montage.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <span className="tabular-nums rounded-xl bg-[#0B0D12] px-3.5 py-2 text-xs font-semibold text-[#D4AF37] ring-1 ring-[#D4AF37]/30">
              {chamberClips.length} / 4 Loaded ·{" "}
              {formatSeconds(totalEstimatedSec)}
            </span>

            {unslottedClips.length > 0 && chamberClips.length < 4 && (
              <button
                type="button"
                onClick={onAutoLoadChamber}
                className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#D4AF37]/15 pl-3.5 pr-4 py-2 text-xs font-semibold text-[#D4AF37] ring-1 ring-[#D4AF37]/35 transition-transform hover:bg-[#D4AF37]/25 active:scale-[0.96]"
              >
                <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Auto-Load Best Clips</span>
              </button>
            )}
          </div>
        </div>

        {/* 4-Slot Chamber Grid */}
        <div className="mt-5 grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-4">
          {SHOT_SLOTS.map((slot, index) => {
            const clip = chamberClips[index] ?? null;
            const isFourth = index === 3;

            return (
              <div
                key={slot.numeral}
                className={`flex flex-col justify-between rounded-[18px] p-3.5 transition-colors ${
                  isFourth
                    ? "bg-[#1A1217] shadow-[0_0_0_1px_rgba(200,62,77,0.48),0_12px_26px_-10px_rgba(200,62,77,0.28)]"
                    : "virtuoso-subpanel"
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`inline-flex h-8 w-8 items-center justify-center rounded-lg font-serif text-sm font-bold ${
                          isFourth
                            ? "bg-[#C83E4D] text-white"
                            : "bg-[#D4AF37]/15 text-[#D4AF37]"
                        }`}
                      >
                        {slot.numeral}
                      </span>
                      <div>
                        <p className="text-xs font-semibold text-zinc-100">
                          {slot.title}
                        </p>
                        <p className="text-[11px] text-zinc-400">
                          {slot.subtitle}
                        </p>
                      </div>
                    </div>

                    {clip && (
                      <span className="tabular-nums rounded-md bg-black/45 px-2 py-1 text-[11px] font-medium text-zinc-200">
                        {formatSeconds(
                          Math.max(0.5, clip.trim_end_sec - clip.trim_start_sec)
                        )}
                      </span>
                    )}
                  </div>

                  {clip ? (
                    <div className="mt-3 space-y-2 rounded-[10px] bg-[#0B0D12] p-2.5 ring-1 ring-white/6">
                      {clip.thumbnail_url && (
                        <div className="aspect-video w-full overflow-hidden rounded-[6px] bg-black">
                          <img
                            src={clip.thumbnail_url}
                            alt={`Shot ${slot.numeral}`}
                            className="img-hairline h-full w-full rounded-[6px] object-cover"
                          />
                        </div>
                      )}
                      <p className="text-xs font-semibold text-zinc-100">
                        vs {clip.enemy_champion ?? "Enemy"}
                      </p>
                      <p className="line-clamp-2 text-[11px] text-zinc-300">
                        {clip.suggested_title}
                      </p>
                      <div className="flex flex-wrap gap-1">
                        {clip.tags.slice(0, 2).map((tag) => (
                          <span
                            key={tag}
                            className="rounded bg-white/8 px-1.5 py-0.5 text-[10px] text-zinc-300"
                          >
                            {formatTagLabel(tag)}
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="mt-3 flex min-h-[110px] flex-col items-center justify-center rounded-[10px] border border-dashed border-white/12 p-3 text-center">
                      <Crosshair
                        className={`h-5 w-5 ${
                          isFourth ? "text-[#C83E4D]/70" : "text-zinc-500"
                        }`}
                        aria-hidden="true"
                      />
                      <p className="mt-1.5 text-xs text-zinc-400">
                        Empty chamber slot
                      </p>
                      {unslottedClips.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => onAddToChamber(unslottedClips[0])}
                          className="mt-2 min-h-10 rounded-lg bg-white/6 px-3 py-1.5 text-[11px] font-medium text-[#D4AF37] transition-transform hover:bg-white/12 active:scale-[0.96]"
                        >
                          Quick-Load Next Clip
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={onGoToVault}
                          className="mt-2 min-h-10 rounded-lg bg-white/6 px-3 py-1.5 text-[11px] font-medium text-zinc-300 transition-transform hover:bg-white/12 active:scale-[0.96]"
                        >
                          Browse Clip Vault
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {clip && (
                  <div className="mt-3 flex items-center justify-between gap-1.5 border-t border-white/8 pt-2.5">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onReorderChamber(index, index - 1)}
                        disabled={index === 0}
                        aria-label={`Move ${slot.title} earlier`}
                        className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-white/5 text-zinc-300 transition-transform hover:bg-white/12 active:scale-[0.96] disabled:opacity-35"
                      >
                        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onReorderChamber(index, index + 1)}
                        disabled={index >= chamberClips.length - 1}
                        aria-label={`Move ${slot.title} later`}
                        className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-white/5 text-zinc-300 transition-transform hover:bg-white/12 active:scale-[0.96] disabled:opacity-35"
                      >
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => onRemoveFromChamber(clip.id)}
                      aria-label={`Remove clip from ${slot.title}`}
                      className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#C83E4D]/15 pl-3 pr-3.5 text-xs font-medium text-[#f3a6ae] transition-transform hover:bg-[#C83E4D]/25 active:scale-[0.96]"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Eject</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Render Configuration Form */}
        <form
          onSubmit={handleRenderMontage}
          className="mt-5 grid grid-cols-1 gap-4 border-t border-white/8 pt-5 lg:grid-cols-12 lg:items-end"
        >
          <div className="lg:col-span-5">
            <label
              htmlFor="montage-title-input"
              className="block text-xs font-medium text-zinc-300"
            >
              YouTube Shorts Title (Part{" "}
              <span className="tabular-nums">{nextPartNumber}</span>)
            </label>
            <input
              id="montage-title-input"
              type="text"
              value={customTitle}
              onChange={(e) => {
                setHasEditedTitle(true);
                setCustomTitle(e.target.value);
              }}
              className="mt-1.5 min-h-10 w-full rounded-xl bg-[#08090D] px-3.5 py-2 text-xs text-zinc-100 ring-1 ring-white/12 focus:ring-[#D4AF37]/60"
            />
          </div>

          <div className="lg:col-span-4">
            <label
              htmlFor="montage-music-select"
              className="block text-xs font-medium text-zinc-300"
            >
              Background Music Track
            </label>
            <div className="relative mt-1.5">
              <Music
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#D4AF37]"
                aria-hidden="true"
              />
              <select
                id="montage-music-select"
                value={selectedTrackId}
                onChange={(e) => setSelectedTrackId(e.target.value)}
                className="min-h-10 w-full rounded-xl bg-[#08090D] py-2 pl-9 pr-3 text-xs text-zinc-100 ring-1 ring-white/12 focus:ring-[#D4AF37]/60"
              >
                <option value="">No Music (Game Audio Only)</option>
                {musicTracks.map((track) => (
                  <option key={track.id} value={track.id}>
                    {track.name} ({track.category} · Drop{" "}
                    {track.beat_drop_offset_sec.toFixed(1)}s)
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="lg:col-span-3">
            <button
              type="submit"
              disabled={isBuilding || chamberClips.length === 0}
              className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#C83E4D] pl-3.5 pr-4 py-2.5 text-xs font-semibold text-white shadow-lg shadow-[#C83E4D]/25 transition-transform hover:bg-[#d64a59] active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isBuilding ? (
                <>
                  <Loader2
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                  <span>Rendering Part {nextPartNumber}…</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  <span className="tabular-nums">
                    Render Part {nextPartNumber} Montage
                  </span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>

      {/* Finished 9:16 Montage Preview Gallery */}
      <div className="virtuoso-panel rounded-[20px] p-4 sm:p-5">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-zinc-100">
              Rendered Sniper Montages
            </h2>
            <p className="text-xs text-zinc-400">
              Finished 9:16 exports ready for YouTube Shorts upload.
            </p>
          </div>
          <span className="tabular-nums text-xs text-zinc-400">
            {montages.length} rendered
          </span>
        </div>

        {montages.length === 0 ? (
          <div className="virtuoso-subpanel mt-4 rounded-[14px] p-6 text-center">
            <Film
              className="mx-auto h-7 w-7 text-zinc-500"
              aria-hidden="true"
            />
            <p className="mt-2 text-sm text-zinc-300">
              No Sniper Montages rendered yet.
            </p>
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {montages.map((montage) => (
              <article
                key={montage.id}
                className="virtuoso-subpanel flex flex-col justify-between gap-3 rounded-[18px] p-3"
              >
                <div className="flex gap-3.5">
                  <div className="media-frame aspect-[9/16] w-28 shrink-0 overflow-hidden rounded-[10px] bg-[#06070A]">
                    {montage.media_url ? (
                      <video
                        src={montage.media_url}
                        controls
                        playsInline
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full flex-col items-center justify-center p-2 text-center">
                        <span className="font-serif text-base font-bold text-[#D4AF37]">
                          Part {montage.part_number}
                        </span>
                        <span className="mt-1 tabular-nums text-[11px] text-zinc-400">
                          {formatSeconds(montage.duration_sec)}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1 space-y-1.5 pt-1">
                    <div className="flex items-center gap-2">
                      <span className="tabular-nums rounded-md bg-[#C83E4D]/20 px-2 py-0.5 text-[11px] font-semibold text-[#f3a6ae]">
                        Part {montage.part_number}
                      </span>
                      <span className="tabular-nums text-xs text-zinc-400">
                        {montage.clip_ids.length} shot
                        {montage.clip_ids.length === 1 ? "" : "s"} ·{" "}
                        {formatSeconds(montage.duration_sec)}
                      </span>
                    </div>
                    <h3 className="text-sm font-semibold text-zinc-100">
                      {montage.title}
                    </h3>
                    <p className="text-xs text-[#D4AF37]">{montage.hashtags}</p>
                    <p className="truncate text-[11px] text-zinc-500">
                      {montage.output_path}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleCopyMontageMeta(montage)}
                  className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl bg-white/6 pl-3.5 pr-4 py-2 text-xs font-medium text-zinc-200 transition-transform hover:bg-white/12 active:scale-[0.96]"
                >
                  {copiedMontageId === montage.id ? (
                    <>
                      <Check
                        className="h-3.5 w-3.5 text-emerald-400"
                        aria-hidden="true"
                      />
                      <span>Copied Title &amp; Hashtags</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Copy Title &amp; Hashtags</span>
                    </>
                  )}
                </button>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
