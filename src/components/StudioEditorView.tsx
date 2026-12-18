import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Cpu,
  Download,
  Eye,
  Film,
  FolderOpen,
  Loader2,
  MessageSquare,
  Music,
  Pause,
  Play,
  Plus,
  Redo2,
  Scissors,
  Share2,
  Sparkles,
  ThumbsUp,
  Trash2,
  Type,
  Undo2,
  Video,
  Volume2,
  X,
} from "lucide-react";
import {
  exportClipCover,
  formatClipHeading,
  getAudioWaveform,
  openPathInExplorer,
  prepareEditorProxy,
  renderEditorProject,
} from "../lib/bridge";
import { formatSeconds } from "../lib/format";
import type {
  AudioWaveformPeaks,
  ClipRecord,
  EditorAspectMode,
  EditorCaption,
  EditorCaptionPosition,
  EditorExportResult,
  EditorProject,
  EditorSegment,
  EditorSegmentFx,
  MusicTrack,
  ProxyMediaResult,
} from "../types/contracts";

interface StudioEditorViewProps {
  isActive: boolean;
  availableClips: ClipRecord[];
  musicTracks: MusicTrack[];
  seedClipRequest: { clip: ClipRecord; nonce: number } | null;
  seedTrackRequest?: { trackId: string; nonce: number } | null;
  defaultGameVolume: number;
  defaultMusicVolume: number;
  defaultWatermarkEnabled: boolean;
  onClipsUpdated?: () => Promise<void>;
  onNotify: (message: string) => void;
  onGoToVault: () => void;
}

type InspectorTabId = "clip" | "audio" | "text";

interface HistoryState {
  past: EditorProject[];
  present: EditorProject;
  future: EditorProject[];
}

interface SegmentLayout {
  segment: EditorSegment;
  index: number;
  timelineStart: number;
  timelineEnd: number;
  duration: number;
}

const SPEED_OPTIONS = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0] as const;

const FX_OPTIONS: {
  value: EditorSegmentFx;
  label: string;
  shortLabel: string;
}[] = [
  { value: "none", label: "None", shortLabel: "Clean" },
  { value: "flash_cut", label: "Flash Cut", shortLabel: "Flash" },
  { value: "zoom_punch", label: "Zoom Punch", shortLabel: "Zoom" },
  { value: "shake_impact", label: "Shake Impact", shortLabel: "Shake" },
  { value: "vignette", label: "Vignette", shortLabel: "Vignette" },
];

const JHIN_QUOTE_PRESETS = [
  "In carnage, I bloom.",
  "The stage is set.",
  "Art requires cruelty.",
] as const;

const CAPTION_POSITIONS: { value: EditorCaptionPosition; label: string }[] = [
  { value: "top", label: "Top" },
  { value: "center", label: "Center" },
  { value: "bottom", label: "Bottom" },
];

const MAX_UNDO_HISTORY = 50;

function makeSegmentFromClip(clip: ClipRecord): EditorSegment {
  const initialPan = clip.pan_keyframes[0]?.center_x_norm ?? 0.5;
  const clampedPan = Math.min(0.75, Math.max(0.25, initialPan));
  const safeIn = Math.max(0, Number(clip.trim_start_sec.toFixed(2)));
  const safeOut = Math.max(
    safeIn + 0.5,
    Math.min(clip.duration_sec, Number(clip.trim_end_sec.toFixed(2)))
  );
  return {
    id: `seg-${clip.id}-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    clip_id: clip.id,
    source_path: clip.raw_clip_path,
    in_sec: safeIn,
    out_sec: safeOut,
    speed: 1.0,
    fx: "none",
    pan_x_norm: Number(clampedPan.toFixed(2)),
  };
}

function buildInitialProject(
  clips: ClipRecord[],
  musicTracks: MusicTrack[],
  defaultGameVolume: number,
  defaultMusicVolume: number,
  defaultWatermarkEnabled: boolean
): EditorProject {
  const seed = clips[0];
  return {
    title: seed ? seed.suggested_title : "Studio 9:16 Short",
    segments: seed ? [makeSegmentFromClip(seed)] : [],
    captions: [],
    music_track_id: musicTracks[0]?.id ?? null,
    music_offset_sec: 0,
    game_audio_volume: defaultGameVolume,
    music_audio_volume: defaultMusicVolume,
    fade_out_music: true,
    aspect_mode: "blur_backdrop",
    watermark_enabled: defaultWatermarkEnabled,
  };
}

function fxShortLabel(fx: EditorSegmentFx): string {
  return FX_OPTIONS.find((opt) => opt.value === fx)?.shortLabel ?? "Clean";
}

export function StudioEditorView({
  isActive,
  availableClips,
  musicTracks,
  seedClipRequest,
  seedTrackRequest,
  defaultGameVolume,
  defaultMusicVolume,
  defaultWatermarkEnabled,
  onClipsUpdated,
  onNotify,
  onGoToVault,
}: StudioEditorViewProps) {
  const [history, setHistory] = useState<HistoryState>(() => ({
    past: [],
    present: buildInitialProject(
      availableClips,
      musicTracks,
      defaultGameVolume,
      defaultMusicVolume,
      defaultWatermarkEnabled
    ),
    future: [],
  }));

  const project = history.present;

  const [selectedSegmentId, setSelectedSegmentId] = useState<string | null>(
    () => project.segments[0]?.id ?? null
  );
  const [inspectorTab, setInspectorTab] = useState<InspectorTabId>("clip");
  const [lowCpuProxy, setLowCpuProxy] = useState(true);
  const [showYtSafeZone, setShowYtSafeZone] = useState(true);
  const [timelineZoom, setTimelineZoom] = useState<1 | 2>(1);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isExportingCover, setIsExportingCover] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);

  const [proxyCache, setProxyCache] = useState<
    Record<string, ProxyMediaResult>
  >({});
  const [loadingProxyIds, setLoadingProxyIds] = useState<
    Record<string, boolean>
  >({});
  const [waveformCache, setWaveformCache] = useState<
    Record<string, AudioWaveformPeaks>
  >({});

  // Caption composer inputs
  const [newCapText, setNewCapText] = useState("");
  const [newCapStart, setNewCapStart] = useState("0.4");
  const [newCapEnd, setNewCapEnd] = useState("2.8");
  const [newCapPosition, setNewCapPosition] =
    useState<EditorCaptionPosition>("top");

  // Export state
  const [isExporting, setIsExporting] = useState(false);
  const [exportResult, setExportResult] = useState<EditorExportResult | null>(
    null
  );

  // Refs for slider undo coalescing, video element, and timeline scrubbing
  const sliderSnapshotRef = useRef<EditorProject | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const backdropVideoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const timelineTrackRef = useRef<HTMLDivElement | null>(null);
  const isScrubbingRef = useRef(false);
  const lastSeedNonceRef = useRef<number | null>(null);
  const lastTrackSeedNonceRef = useRef<number | null>(null);

  const commitProject = useCallback(
    (updater: (prev: EditorProject) => EditorProject) => {
      setHistory((curr) => {
        const nextPresent = updater(curr.present);
        if (nextPresent === curr.present) return curr;
        return {
          past: [...curr.past.slice(-(MAX_UNDO_HISTORY - 1)), curr.present],
          present: nextPresent,
          future: [],
        };
      });
    },
    []
  );

  const updateProjectTransient = useCallback(
    (updater: (prev: EditorProject) => EditorProject) => {
      setHistory((curr) => ({
        ...curr,
        present: updater(curr.present),
      }));
    },
    []
  );

  const beginContinuousEdit = useCallback(() => {
    setHistory((curr) => {
      if (!sliderSnapshotRef.current) {
        sliderSnapshotRef.current = curr.present;
      }
      return curr;
    });
  }, []);

  const endContinuousEdit = useCallback(() => {
    const snap = sliderSnapshotRef.current;
    sliderSnapshotRef.current = null;
    if (!snap) return;
    setHistory((curr) => {
      if (snap === curr.present) return curr;
      return {
        past: [...curr.past.slice(-(MAX_UNDO_HISTORY - 1)), snap],
        present: curr.present,
        future: [],
      };
    });
  }, []);

  const handleUndo = useCallback(() => {
    setHistory((curr) => {
      if (curr.past.length === 0) return curr;
      const previous = curr.past[curr.past.length - 1];
      return {
        past: curr.past.slice(0, -1),
        present: previous,
        future: [curr.present, ...curr.future].slice(0, MAX_UNDO_HISTORY),
      };
    });
  }, []);

  const handleRedo = useCallback(() => {
    setHistory((curr) => {
      if (curr.future.length === 0) return curr;
      const next = curr.future[0];
      return {
        past: [...curr.past, curr.present].slice(-MAX_UNDO_HISTORY),
        present: next,
        future: curr.future.slice(1),
      };
    });
  }, []);

  // Auto-seed once when clips arrive and timeline is empty
  useEffect(() => {
    if (project.segments.length === 0 && availableClips.length > 0) {
      const seed = availableClips[0];
      const seg = makeSegmentFromClip(seed);
      setHistory((curr) => ({
        ...curr,
        present: {
          ...curr.present,
          title: seed.suggested_title,
          segments: [seg],
          music_track_id: curr.present.music_track_id ?? musicTracks[0]?.id ?? null,
        },
      }));
      setSelectedSegmentId(seg.id);
    }
  }, [availableClips, musicTracks, project.segments.length]);

  // Handle "Open in Editor" from ClipVaultView
  useEffect(() => {
    if (!seedClipRequest) return;
    if (lastSeedNonceRef.current === seedClipRequest.nonce) return;
    lastSeedNonceRef.current = seedClipRequest.nonce;

    const seg = makeSegmentFromClip(seedClipRequest.clip);
    commitProject((prev) => ({
      ...prev,
      title: seedClipRequest.clip.suggested_title,
      segments: [seg],
      captions: [],
      music_offset_sec: 0,
    }));
    setSelectedSegmentId(seg.id);
    setPlayheadSec(0);
    setIsPlaying(false);
    setExportResult(null);
  }, [seedClipRequest, commitProject]);

  // Handle "Use in Editor" from AudioLibraryView
  useEffect(() => {
    if (!seedTrackRequest) return;
    if (lastTrackSeedNonceRef.current === seedTrackRequest.nonce) return;
    lastTrackSeedNonceRef.current = seedTrackRequest.nonce;

    commitProject((prev) => ({
      ...prev,
      music_track_id: seedTrackRequest.trackId,
      music_offset_sec: 0,
    }));
    setInspectorTab("audio");
  }, [seedTrackRequest, commitProject]);

  // Pause playback when navigating away from Editor tab
  useEffect(() => {
    if (!isActive) {
      setIsPlaying(false);
    }
  }, [isActive]);

  // Compute segment layouts on magnetic V1 timeline
  const segmentLayouts: SegmentLayout[] = useMemo(() => {
    let cursor = 0;
    return project.segments.map((seg, index) => {
      const duration = Math.max(
        0.25,
        (seg.out_sec - seg.in_sec) / Math.max(0.25, seg.speed)
      );
      const layout: SegmentLayout = {
        segment: seg,
        index,
        timelineStart: cursor,
        timelineEnd: cursor + duration,
        duration,
      };
      cursor += duration;
      return layout;
    });
  }, [project.segments]);

  const totalDuration = useMemo(() => {
    const last = segmentLayouts[segmentLayouts.length - 1];
    return Math.max(0.5, last ? last.timelineEnd : 0);
  }, [segmentLayouts]);

  // Keep playhead within totalDuration
  useEffect(() => {
    setPlayheadSec((curr) => Math.min(curr, totalDuration));
  }, [totalDuration]);

  // Ensure selectedSegmentId always resolves to an existing segment
  const activeSegmentLayout = useMemo(() => {
    if (segmentLayouts.length === 0) return null;
    return (
      segmentLayouts.find((l) => l.segment.id === selectedSegmentId) ??
      segmentLayouts[0]
    );
  }, [segmentLayouts, selectedSegmentId]);

  const activeSegment = activeSegmentLayout?.segment ?? null;

  // Segment currently under playhead
  const playheadSegmentLayout = useMemo(() => {
    if (segmentLayouts.length === 0) return null;
    return (
      segmentLayouts.find(
        (l) => playheadSec >= l.timelineStart && playheadSec <= l.timelineEnd
      ) ?? segmentLayouts[segmentLayouts.length - 1]
    );
  }, [segmentLayouts, playheadSec]);

  const stageSegmentLayout = isPlaying
    ? playheadSegmentLayout
    : playheadSegmentLayout ?? activeSegmentLayout;

  const stageSegment = stageSegmentLayout?.segment ?? activeSegment;

  const clipById = useMemo(() => {
    const map = new Map<string, ClipRecord>();
    for (const c of availableClips) {
      map.set(c.id, c);
    }
    return map;
  }, [availableClips]);

  const stageClip = stageSegment ? clipById.get(stageSegment.clip_id) ?? null : null;
  const activeClip = activeSegment
    ? clipById.get(activeSegment.clip_id) ?? null
    : null;

  // Prepare low-CPU 360p proxy for segments in the project
  useEffect(() => {
    if (!lowCpuProxy || project.segments.length === 0) return;
    const uniqueClipIds = Array.from(
      new Set(project.segments.map((s) => s.clip_id))
    );
    for (const clipId of uniqueClipIds) {
      if (proxyCache[clipId] || loadingProxyIds[clipId]) continue;
      setLoadingProxyIds((prev) => ({ ...prev, [clipId]: true }));
      void prepareEditorProxy(clipId)
        .then((res) => {
          setProxyCache((prev) => ({ ...prev, [clipId]: res }));
        })
        .catch(() => {
          // Graceful fallback to raw/rendered media URL
        })
        .finally(() => {
          setLoadingProxyIds((prev) => ({ ...prev, [clipId]: false }));
        });
    }
  }, [lowCpuProxy, project.segments, proxyCache, loadingProxyIds]);

  // Fetch audio waveform peaks when music track changes
  useEffect(() => {
    const trackId = project.music_track_id;
    if (!trackId || waveformCache[trackId]) return;
    let cancelled = false;
    void getAudioWaveform(trackId)
      .then((res) => {
        if (!cancelled) {
          setWaveformCache((prev) => ({ ...prev, [trackId]: res }));
        }
      })
      .catch(() => {
        // Non-fatal waveform fallback
      });
    return () => {
      cancelled = true;
    };
  }, [project.music_track_id, waveformCache]);

  const stageVideoUrl = useMemo(() => {
    if (!stageSegment) return "";
    const proxyUrl = lowCpuProxy
      ? proxyCache[stageSegment.clip_id]?.proxy_url
      : "";
    if (proxyUrl) return proxyUrl;
    return stageClip?.rendered_media_url ?? stageClip?.raw_media_url ?? "";
  }, [lowCpuProxy, proxyCache, stageSegment, stageClip]);

  const selectedMusicTrack = useMemo(
    () => musicTracks.find((t) => t.id === project.music_track_id) ?? null,
    [musicTracks, project.music_track_id]
  );

  // Sync <video> + blur backdrop playbackRate, volume, and play/pause state
  useEffect(() => {
    const video = videoRef.current;
    const backdrop = backdropVideoRef.current;
    if (!video || !stageSegment || !stageVideoUrl) return;
    const clampedVol = Math.max(0, Math.min(1, project.game_audio_volume));
    video.playbackRate = stageSegment.speed;
    video.volume = clampedVol;
    if (backdrop) {
      backdrop.playbackRate = stageSegment.speed;
      backdrop.muted = true;
    }
    if (isPlaying && isActive) {
      void video.play().catch(() => {
        // Autoplay or empty stream safe ignore
      });
      void backdrop?.play().catch(() => {});
    } else {
      video.pause();
      backdrop?.pause();
    }
  }, [
    isPlaying,
    isActive,
    stageSegment,
    stageVideoUrl,
    project.game_audio_volume,
  ]);

  // Sync <video> + blur backdrop currentTime when scrubbing or switching segments
  useEffect(() => {
    const video = videoRef.current;
    const backdrop = backdropVideoRef.current;
    if (!video || !stageSegment || !stageSegmentLayout || !stageVideoUrl) return;
    const localOffset = Math.max(
      0,
      playheadSec - stageSegmentLayout.timelineStart
    );
    const desiredVideoSec = Math.min(
      stageSegment.out_sec,
      stageSegment.in_sec + localOffset * stageSegment.speed
    );
    if (Math.abs(video.currentTime - desiredVideoSec) > 0.22 || !isPlaying) {
      if (Number.isFinite(desiredVideoSec)) {
        try {
          video.currentTime = desiredVideoSec;
          if (backdrop) {
            backdrop.currentTime = desiredVideoSec;
          }
        } catch {
          // Ignore before metadata loaded
        }
      }
    }
  }, [playheadSec, stageSegment, stageSegmentLayout, stageVideoUrl, isPlaying]);

  // Sync A1 music <audio> playback + volume + scrub position
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const trackUrl = selectedMusicTrack?.media_url ?? "";
    const clampedVol = Math.max(0, Math.min(1, project.music_audio_volume));
    audio.volume = clampedVol;
    if (!trackUrl || clampedVol <= 0.01) {
      audio.pause();
      return;
    }
    const desiredAudioSec = Math.max(0, project.music_offset_sec + playheadSec);
    if (Math.abs(audio.currentTime - desiredAudioSec) > 0.25 || !isPlaying) {
      if (Number.isFinite(desiredAudioSec)) {
        try {
          audio.currentTime = desiredAudioSec;
        } catch {
          // Ignore before audio metadata loaded
        }
      }
    }
    if (isPlaying && isActive) {
      void audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  }, [
    isPlaying,
    isActive,
    playheadSec,
    selectedMusicTrack?.media_url,
    project.music_audio_volume,
    project.music_offset_sec,
  ]);

  // Smooth rAF playback loop (works both with <video> and in browser preview)
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      setPlayheadSec((prev) => {
        const next = prev + dt;
        if (next >= totalDuration) {
          setIsPlaying(false);
          return 0;
        }
        return next;
      });
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, totalDuration]);

  // Split active/playhead segment at playhead
  const handleSplitAtPlayhead = useCallback(() => {
    const targetLayout =
      segmentLayouts.find(
        (l) => playheadSec >= l.timelineStart && playheadSec <= l.timelineEnd
      ) ?? activeSegmentLayout;

    if (!targetLayout) return;
    const { segment, timelineStart } = targetLayout;
    const clampedTimelinePos = Math.max(
      timelineStart,
      Math.min(targetLayout.timelineEnd, playheadSec)
    );
    const sourceSplit = Number(
      (
        segment.in_sec +
        (clampedTimelinePos - timelineStart) * segment.speed
      ).toFixed(2)
    );

    if (
      sourceSplit - segment.in_sec < 0.25 ||
      segment.out_sec - sourceSplit < 0.25
    ) {
      onNotify(
        "Move playhead inside a segment (at least 0.25s from edges) to split."
      );
      return;
    }

    const firstHalf: EditorSegment = {
      ...segment,
      out_sec: sourceSplit,
    };
    const secondHalf: EditorSegment = {
      ...segment,
      id: `seg-${segment.clip_id}-split-${Date.now()}`,
      in_sec: sourceSplit,
    };

    commitProject((prev) => {
      const idx = prev.segments.findIndex((s) => s.id === segment.id);
      if (idx < 0) return prev;
      const nextSegments = [...prev.segments];
      nextSegments.splice(idx, 1, firstHalf, secondHalf);
      return { ...prev, segments: nextSegments };
    });
    setSelectedSegmentId(secondHalf.id);
    onNotify(`Split segment at ${formatSeconds(clampedTimelinePos)}.`);
  }, [segmentLayouts, playheadSec, activeSegmentLayout, commitProject, onNotify]);

  const handleDeleteActiveSegment = useCallback(() => {
    if (!activeSegment || project.segments.length <= 1) return;
    const idx = project.segments.findIndex((s) => s.id === activeSegment.id);
    const fallbackSeg =
      project.segments[idx + 1] ?? project.segments[idx - 1] ?? null;
    commitProject((prev) => ({
      ...prev,
      segments: prev.segments.filter((s) => s.id !== activeSegment.id),
    }));
    setSelectedSegmentId(fallbackSeg?.id ?? null);
    onNotify("Removed segment from V1 timeline.");
  }, [activeSegment, project.segments, commitProject, onNotify]);

  // Global keyboard shortcuts while Editor workspace is active
  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tagName = target?.tagName ?? "";
      const isEditingInput =
        tagName === "INPUT" ||
        tagName === "TEXTAREA" ||
        tagName === "SELECT" ||
        target?.isContentEditable;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        if (isEditingInput) return;
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "y") {
        if (isEditingInput) return;
        e.preventDefault();
        handleRedo();
        return;
      }

      if (isEditingInput) return;

      if (e.code === "Space") {
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if (e.key.toLowerCase() === "b") {
        e.preventDefault();
        handleSplitAtPlayhead();
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (project.segments.length > 1) {
          e.preventDefault();
          handleDeleteActiveSegment();
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    isActive,
    handleUndo,
    handleRedo,
    handleSplitAtPlayhead,
    handleDeleteActiveSegment,
    project.segments.length,
  ]);

  const handleAddClipSegment = (clipId: string) => {
    if (!clipId) return;
    const clip = clipById.get(clipId);
    if (!clip) return;
    const seg = makeSegmentFromClip(clip);
    commitProject((prev) => ({
      ...prev,
      segments: [...prev.segments, seg],
    }));
    setSelectedSegmentId(seg.id);
    onNotify(`Appended ${formatClipHeading(clip)} to V1.`);
  };

  const handleMoveSegment = (direction: -1 | 1) => {
    if (!activeSegment) return;
    const idx = project.segments.findIndex((s) => s.id === activeSegment.id);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= project.segments.length) {
      return;
    }
    commitProject((prev) => {
      const copy = [...prev.segments];
      const [item] = copy.splice(idx, 1);
      copy.splice(targetIdx, 0, item);
      return { ...prev, segments: copy };
    });
  };

  const updateActiveSegment = (
    patch: Partial<EditorSegment>,
    transient = false
  ) => {
    if (!activeSegment) return;
    const updater = (prev: EditorProject): EditorProject => ({
      ...prev,
      segments: prev.segments.map((s) =>
        s.id === activeSegment.id ? { ...s, ...patch } : s
      ),
    });
    if (transient) {
      updateProjectTransient(updater);
    } else {
      commitProject(updater);
    }
  };

  const handleAddCaption = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newCapText.trim();
    if (!cleaned) {
      onNotify("Enter caption text before adding to T1.");
      return;
    }
    const start = Math.max(0, Number(newCapStart) || 0);
    const end = Math.max(start + 0.3, Number(newCapEnd) || start + 2.2);
    const caption: EditorCaption = {
      id: `cap-${Date.now()}`,
      text: cleaned,
      start_sec: Number(start.toFixed(2)),
      end_sec: Number(end.toFixed(2)),
      position: newCapPosition,
    };
    commitProject((prev) => ({
      ...prev,
      captions: [...prev.captions, caption].sort(
        (a, b) => a.start_sec - b.start_sec
      ),
    }));
    setNewCapText("");
    setNewCapStart(end.toFixed(1));
    setNewCapEnd((end + 2.2).toFixed(1));
    onNotify("Added timed caption to T1.");
  };

  const handleAddJhinPreset = (quote: string) => {
    const start = Number(Math.max(0, playheadSec).toFixed(2));
    const end = Number(
      Math.min(Math.max(totalDuration, start + 2.2), start + 2.2).toFixed(2)
    );
    const caption: EditorCaption = {
      id: `cap-${Date.now()}`,
      text: quote,
      start_sec: start,
      end_sec: Math.max(start + 0.5, end),
      position: newCapPosition,
    };
    commitProject((prev) => ({
      ...prev,
      captions: [...prev.captions, caption].sort(
        (a, b) => a.start_sec - b.start_sec
      ),
    }));
    setNewCapText(quote);
    onNotify(`Added "${quote}" at ${formatSeconds(start)}.`);
  };

  const handleUpdateCaption = (
    capId: string,
    patch: Partial<EditorCaption>
  ) => {
    commitProject((prev) => ({
      ...prev,
      captions: prev.captions.map((c) =>
        c.id === capId ? { ...c, ...patch } : c
      ),
    }));
  };

  const handleDeleteCaption = (capId: string) => {
    commitProject((prev) => ({
      ...prev,
      captions: prev.captions.filter((c) => c.id !== capId),
    }));
  };

  const handleExportProject = async () => {
    if (project.segments.length === 0) {
      onNotify("Add at least one clip segment before exporting.");
      return;
    }
    setIsExporting(true);
    try {
      const result = await renderEditorProject(project);
      setExportResult(result);
      await onClipsUpdated?.();
      onNotify(
        `Exported 9:16 Short (${formatSeconds(result.duration_sec)}) to ${result.output_path.split(/[/\\]/).pop() ?? result.output_path}.`
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to export 9:16 Short."
      );
    } finally {
      setIsExporting(false);
    }
  };

  const scrubFromClientX = (clientX: number) => {
    const el = timelineTrackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const labelOffsetPx = 64;
    const trackWidth = Math.max(1, rect.width - labelOffsetPx);
    const ratio = Math.min(
      1,
      Math.max(0, (clientX - rect.left - labelOffsetPx) / trackWidth)
    );
    setPlayheadSec(Number((ratio * totalDuration).toFixed(2)));
  };

  // Compute live GPU CSS FX styles for the 9:16 stage
  const stageFxMetrics = useMemo(() => {
    if (!stageSegment || !stageSegmentLayout) {
      return {
        transform: "none",
        filter: "none",
        flashOpacity: 0,
        vignette: false,
      };
    }
    const localTime = Math.max(
      0,
      playheadSec - stageSegmentLayout.timelineStart
    );
    switch (stageSegment.fx) {
      case "flash_cut": {
        const flashOpacity =
          localTime < 0.24 ? Number((1 - localTime / 0.24).toFixed(2)) * 0.72 : 0;
        return {
          transform: "none",
          filter: localTime < 0.24 ? "brightness(1.22) contrast(1.08)" : "none",
          flashOpacity,
          vignette: false,
        };
      }
      case "zoom_punch": {
        const scale =
          localTime < 0.35
            ? 1.14 - (localTime / 0.35) * 0.06
            : 1.06;
        return {
          transform: `scale(${scale.toFixed(3)})`,
          filter: "none",
          flashOpacity: 0,
          vignette: false,
        };
      }
      case "shake_impact": {
        const activeWindow = isPlaying || localTime < 0.5;
        const amp = activeWindow ? 3.5 : 0;
        const dx = amp ? Math.sin(localTime * 48) * amp : 0;
        const dy = amp ? Math.cos(localTime * 39) * amp : 0;
        return {
          transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) scale(1.03)`,
          filter: "none",
          flashOpacity: 0,
          vignette: false,
        };
      }
      case "vignette":
        return {
          transform: "none",
          filter: "contrast(1.06)",
          flashOpacity: 0,
          vignette: true,
        };
      default:
        return {
          transform: "none",
          filter: "none",
          flashOpacity: 0,
          vignette: false,
        };
    }
  }, [stageSegment, stageSegmentLayout, playheadSec, isPlaying]);

  const activeTimedCaptions = useMemo(() => {
    return project.captions.filter(
      (c) => playheadSec >= c.start_sec && playheadSec <= c.end_sec
    );
  }, [project.captions, playheadSec]);

  const handleExportCover = useCallback(async () => {
    if (!stageSegment || !stageSegmentLayout) {
      onNotify("Add or select a timeline clip before saving a cover.");
      return;
    }
    setIsExportingCover(true);
    try {
      const localOffset = Math.max(0, playheadSec - stageSegmentLayout.timelineStart);
      const frameTimeSec = Math.min(
        stageSegment.out_sec,
        Math.max(0, stageSegment.in_sec + localOffset * stageSegment.speed)
      );
      const res = await exportClipCover(
        stageSegment.clip_id,
        Number(frameTimeSec.toFixed(2)),
        "short_9x16"
      );
      onNotify(
        `Saved ${res.width}×${res.height} cover PNG at ${formatSeconds(
          res.time_sec
        )} → ${res.output_path}`
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to save cover PNG."
      );
    } finally {
      setIsExportingCover(false);
    }
  }, [stageSegment, stageSegmentLayout, playheadSec, onNotify]);

  const handleSnapBeatDropToPlayhead = useCallback(() => {
    if (!selectedMusicTrack) {
      onNotify("Pick a music track on A1 before snapping a beat drop.");
      return;
    }
    const maxOffset = Math.max(1, selectedMusicTrack.duration_sec - 2);
    const dropSec = selectedMusicTrack.beat_drop_offset_sec;
    const targetOffset = Math.max(
      0,
      Math.min(maxOffset, Number((dropSec - playheadSec).toFixed(1)))
    );
    commitProject((prev) => ({
      ...prev,
      music_offset_sec: targetOffset,
    }));
    if (playheadSec > dropSec) {
      onNotify(
        `Offset set to 0.0s (track drop at ${formatSeconds(
          dropSec
        )} is earlier than ${formatSeconds(playheadSec)}).`
      );
    } else {
      onNotify(
        `Snapped ${selectedMusicTrack.name} beat drop (${formatSeconds(
          dropSec
        )}) to ${formatSeconds(playheadSec)}.`
      );
    }
  }, [selectedMusicTrack, playheadSec, commitProject, onNotify]);

  const activeWaveform = project.music_track_id
    ? waveformCache[project.music_track_id] ?? null
    : null;

  const visibleWaveformBars = useMemo(() => {
    if (!activeWaveform || activeWaveform.peaks.length === 0) return [];
    const peaks = activeWaveform.peaks;
    const trackDur = Math.max(1, activeWaveform.duration_sec);
    const startRatio = Math.min(0.95, project.music_offset_sec / trackDur);
    const spanRatio = Math.min(1 - startRatio, totalDuration / trackDur);
    const startIdx = Math.floor(startRatio * peaks.length);
    const count = Math.max(12, Math.round(spanRatio * peaks.length));
    const slice: number[] = [];
    for (let i = 0; i < count; i += 1) {
      slice.push(peaks[(startIdx + i) % peaks.length]);
    }
    return slice;
  }, [activeWaveform, project.music_offset_sec, totalDuration]);

  const playheadPct =
    totalDuration > 0
      ? Math.min(100, Math.max(0, (playheadSec / totalDuration) * 100))
      : 0;

  const activeSegIndex = activeSegment
    ? project.segments.findIndex((s) => s.id === activeSegment.id)
    : -1;

  if (availableClips.length === 0 && project.segments.length === 0) {
    return (
      <section className="linear-card flex flex-col items-center justify-center p-10 text-center">
        <Film className="h-8 w-8 text-ink-tertiary" aria-hidden="true" />
        <h2 className="mt-3 text-[16px] font-semibold tracking-[-0.01em] text-ink">
          No Clips Available for Studio Editor
        </h2>
        <p className="mt-1.5 max-w-md text-[13px] text-ink-subtle">
          Capture a match with Simulate Match or import a clip in the Clip
          Vault before editing a 9:16 Short.
        </p>
        <button
          type="button"
          onClick={onGoToVault}
          className="button-primary mt-5"
        >
          Go to Clip Vault
        </button>
      </section>
    );
  }

  return (
    <section className="space-y-4">
      {/* Top Transport & Project Strip */}
      <div className="linear-card flex flex-col gap-3 p-3.5 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="min-w-[200px] flex-1 sm:max-w-xs">
            <label htmlFor="editor-project-title" className="sr-only">
              Short Project Title
            </label>
            <input
              id="editor-project-title"
              type="text"
              value={project.title}
              onFocus={beginContinuousEdit}
              onChange={(e) =>
                updateProjectTransient((prev) => ({
                  ...prev,
                  title: e.target.value,
                }))
              }
              onBlur={endContinuousEdit}
              placeholder="Short project title…"
              className="text-input min-h-9 py-1.5 text-[13px] font-medium"
            />
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleUndo}
              disabled={history.past.length === 0}
              title="Undo (Ctrl/Cmd+Z)"
              className="button-secondary min-h-9 px-2.5 py-1.5 text-[12px]"
            >
              <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Undo</span>
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={history.future.length === 0}
              title="Redo (Ctrl/Cmd+Shift+Z)"
              className="button-secondary min-h-9 px-2.5 py-1.5 text-[12px]"
            >
              <Redo2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Redo</span>
            </button>
          </div>

          <div className="min-w-[170px]">
            <label htmlFor="editor-add-clip-select" className="sr-only">
              Add clip from vault
            </label>
            <select
              id="editor-add-clip-select"
              value=""
              onChange={(e) => {
                handleAddClipSegment(e.target.value);
              }}
              className="text-input min-h-9 py-1.5 text-[12px]"
            >
              <option value="" disabled>
                + Add Clip from Vault…
              </option>
              {availableClips.map((clip) => (
                <option key={clip.id} value={clip.id}>
                  {formatClipHeading(clip)} ({formatSeconds(clip.trim_end_sec - clip.trim_start_sec)})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSplitAtPlayhead}
            disabled={!activeSegment}
            title="Split active segment at playhead (B)"
            className="button-secondary min-h-9 px-2.5 py-1.5 text-[12px]"
          >
            <Scissors className="h-3.5 w-3.5 text-ink-subtle" aria-hidden="true" />
            <span>Split (B)</span>
          </button>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => handleMoveSegment(-1)}
              disabled={activeSegIndex <= 0}
              aria-label="Move segment left"
              title="Move segment left"
              className="button-secondary min-h-9 px-2 py-1.5 text-[12px]"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => handleMoveSegment(1)}
              disabled={
                activeSegIndex < 0 ||
                activeSegIndex >= project.segments.length - 1
              }
              aria-label="Move segment right"
              title="Move segment right"
              className="button-secondary min-h-9 px-2 py-1.5 text-[12px]"
            >
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={handleDeleteActiveSegment}
              disabled={project.segments.length <= 1}
              aria-label="Delete active segment"
              title="Delete active segment (Delete)"
              className="button-secondary min-h-9 px-2 py-1.5 text-[12px]"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            aria-pressed={lowCpuProxy}
            onClick={() => setLowCpuProxy((prev) => !prev)}
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[12px] font-medium transition-colors active:scale-[0.96] ${
              lowCpuProxy
                ? "border-hairline-strong bg-surface-2 text-ink"
                : "border-hairline bg-canvas text-ink-subtle hover:text-ink-muted"
            }`}
          >
            <Cpu
              className={`h-3.5 w-3.5 ${
                lowCpuProxy ? "text-success" : "text-ink-tertiary"
              }`}
              aria-hidden="true"
            />
            <span>Low-CPU 360p Proxy</span>
          </button>

          <button
            type="button"
            onClick={handleExportProject}
            disabled={isExporting || project.segments.length === 0}
            className="button-primary min-h-9 px-3.5 py-1.5 text-[12px]"
          >
            {isExporting ? (
              <>
                <Loader2
                  className="h-3.5 w-3.5 animate-spin"
                  aria-hidden="true"
                />
                <span>Rendering 9:16…</span>
              </>
            ) : (
              <>
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Export 9:16 Short</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Upper Split Stage: Left/Center 9:16 Stage + Right 3-Tab Inspector */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Left/Center: 9:16 Vertical Stage */}
        <div className="linear-card flex flex-col justify-between gap-4 p-4 xl:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="status-badge tabular-nums">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    lowCpuProxy ? "bg-success" : "bg-primary"
                  }`}
                  aria-hidden="true"
                />
                <span>{lowCpuProxy ? "360p Proxy Stage" : "Full Source"}</span>
              </span>

              {stageSegment && (
                <span className="rounded-xs border border-hairline bg-surface-2 px-2 py-0.5 font-mono text-[11px] text-ink-muted tabular-nums">
                  Seg {(stageSegmentLayout?.index ?? 0) + 1} ·{" "}
                  {stageSegment.speed.toFixed(2).replace(/\.00$/, "")}× ·{" "}
                  {fxShortLabel(stageSegment.fx)}
                </span>
              )}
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

          {/* Centered 9:16 Bezel */}
          <div className="flex flex-col items-center">
            <div className="rounded-xl border border-hairline bg-canvas p-2">
              <div className="media-frame relative aspect-[9/16] w-[240px] overflow-hidden rounded-md bg-surface-1 sm:w-[264px]">
                {/* Media Layer with Live FX & Pan X */}
                <div
                  className="relative h-full w-full overflow-hidden transition-transform duration-75"
                  style={{
                    transform: stageFxMetrics.transform,
                    filter: stageFxMetrics.filter,
                  }}
                >
                  <audio
                    ref={audioRef}
                    src={selectedMusicTrack?.media_url ?? undefined}
                    preload="auto"
                  />
                  {stageVideoUrl ? (
                    <>
                      {project.aspect_mode === "blur_backdrop" && (
                        <video
                          ref={backdropVideoRef}
                          src={stageVideoUrl}
                          muted
                          playsInline
                          aria-hidden="true"
                          className="absolute inset-0 h-full w-full scale-110 object-cover opacity-40 blur-md"
                        />
                      )}
                      <video
                        ref={videoRef}
                        key={stageVideoUrl}
                        src={stageVideoUrl}
                        playsInline
                        muted={project.game_audio_volume <= 0.01}
                        className={
                          project.aspect_mode === "blur_backdrop"
                            ? "relative z-10 my-auto h-3/4 w-full translate-y-[16%] object-cover"
                            : "relative z-10 h-full w-full object-cover"
                        }
                        style={{
                          objectPosition: `${((stageSegment?.pan_x_norm ?? 0.5) * 100).toFixed(1)}% 50%`,
                        }}
                      />
                    </>
                  ) : (
                    <div className="relative flex h-full w-full flex-col justify-between bg-surface-1 p-4 text-center">
                      {project.aspect_mode === "blur_backdrop" && (
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-x-0 top-[14%] h-[72%] border-y border-hairline-strong bg-surface-2/70"
                        />
                      )}
                      <div className="relative z-10 mt-6 flex items-center justify-between border-b border-hairline pb-2 font-mono text-[10px] text-ink-subtle">
                        <span>1080×1920 @ 60fps</span>
                        <span className="tabular-nums">
                          {project.aspect_mode === "blur_backdrop"
                            ? "75% Blur"
                            : "Full-Bleed"}
                        </span>
                      </div>

                      <div className="relative z-10 space-y-2">
                        <Video
                          className="mx-auto h-7 w-7 text-ink-tertiary"
                          aria-hidden="true"
                        />
                        <p className="text-[13px] font-medium text-ink">
                          {stageClip
                            ? formatClipHeading(stageClip)
                            : "Stage Ready"}
                        </p>
                        <p className="tabular-nums font-mono text-[11px] text-ink-subtle">
                          Pan X {Math.round((stageSegment?.pan_x_norm ?? 0.5) * 100)}% ·{" "}
                          {stageSegment
                            ? `${stageSegment.speed.toFixed(2).replace(/\.00$/, "")}×`
                            : "1×"}
                        </p>
                        {/* Horizontal Pan Framing Indicator */}
                        <div className="mx-auto h-1 w-28 overflow-hidden rounded-full bg-canvas">
                          <div
                            className="h-full w-2 rounded-full bg-primary"
                            style={{
                              marginLeft: `${Math.min(90, Math.max(0, (stageSegment?.pan_x_norm ?? 0.5) * 100 - 5))}%`,
                            }}
                          />
                        </div>
                      </div>

                      <div className="relative z-10 h-12 shrink-0" aria-hidden="true" />
                    </div>
                  )}
                </div>

                {/* Vignette FX Overlay */}
                {stageFxMetrics.vignette && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 z-20"
                    style={{
                      background:
                        "radial-gradient(circle, transparent 44%, var(--color-canvas) 100%)",
                    }}
                  />
                )}

                {/* Flash Cut FX Overlay */}
                {stageFxMetrics.flashOpacity > 0 && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 z-20 bg-ink"
                    style={{ opacity: stageFxMetrics.flashOpacity }}
                  />
                )}

                {/* Top Watermark */}
                {project.watermark_enabled && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute left-1/2 top-2.5 z-30 -translate-x-1/2 rounded-full border border-hairline-strong bg-canvas/85 px-2.5 py-0.5 font-mono text-[10px] font-medium text-ink"
                  >
                    @jnrgames1
                  </div>
                )}

                {/* Timed Caption Overlays */}
                {activeTimedCaptions.map((cap) => {
                  const posClass =
                    cap.position === "top"
                      ? "top-11"
                      : cap.position === "center"
                        ? "top-1/2 -translate-y-1/2"
                        : "bottom-24";
                  return (
                    <div
                      key={cap.id}
                      className={`pointer-events-none absolute inset-x-3 z-30 flex justify-center ${posClass}`}
                    >
                      <span className="rounded-md border border-hairline-strong bg-canvas/90 px-2.5 py-1 text-center text-[12px] font-semibold leading-tight text-ink shadow-sm">
                        {cap.text}
                      </span>
                    </div>
                  );
                })}

                {/* YouTube Shorts Safe-Zone Guide */}
                {showYtSafeZone && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 bottom-0 z-30 flex flex-col justify-end bg-gradient-to-t from-canvas/85 via-canvas/30 to-transparent p-3 pt-10"
                  >
                    <div className="mb-4 flex items-end justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="text-[11px] font-semibold text-ink/90">
                          @jnrgames1
                        </p>
                        <p className="line-clamp-2 text-[10px] leading-snug text-ink-muted/85">
                          {project.title || "Untitled Short"}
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

          {/* Transport Play/Pause + Scrubbing Bar */}
          <div className="linear-well flex flex-col gap-2 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setIsPlaying((p) => !p)}
                  aria-label={isPlaying ? "Pause preview" : "Play preview"}
                  className="button-primary min-h-8 px-3 py-1 text-[12px]"
                >
                  {isPlaying ? (
                    <>
                      <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Pause</span>
                    </>
                  ) : (
                    <>
                      <Play
                        className="h-3.5 w-3.5 translate-x-[0.5px] fill-current"
                        aria-hidden="true"
                      />
                      <span>Play</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setPlayheadSec((t) => Math.max(0, Number((t - 0.5).toFixed(2))))
                  }
                  className="button-secondary min-h-8 px-2 py-1 font-mono text-[11px] tabular-nums"
                >
                  -0.5s
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setPlayheadSec((t) =>
                      Math.min(totalDuration, Number((t + 0.5).toFixed(2)))
                    )
                  }
                  className="button-secondary min-h-8 px-2 py-1 font-mono text-[11px] tabular-nums"
                >
                  +0.5s
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportCover}
                  disabled={!stageSegment || isExportingCover}
                  className="button-secondary min-h-8 shrink-0 whitespace-nowrap px-2.5 py-1 text-[11px] disabled:opacity-45"
                >
                  {isExportingCover ? (
                    <Loader2
                      className="h-3.5 w-3.5 shrink-0 animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <Camera
                      className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
                      aria-hidden="true"
                    />
                  )}
                  <span>Save Cover</span>
                </button>

                <span className="tabular-nums shrink-0 whitespace-nowrap font-mono text-[12px] text-ink-muted">
                  <strong className="font-medium text-ink">
                    {formatSeconds(playheadSec)}
                  </strong>{" "}
                  / {formatSeconds(totalDuration)}
                </span>
              </div>
            </div>

            <input
              type="range"
              aria-label="Timeline playhead scrub"
              min={0}
              max={totalDuration}
              step={0.05}
              value={playheadSec}
              onChange={(e) => {
                setIsPlaying(false);
                setPlayheadSec(parseFloat(e.target.value));
              }}
              className="linear-range"
            />
          </div>
        </div>

        {/* Right Inspector: 3-Tab Panel (Clip / Audio / Text Hooks) */}
        <div className="linear-card flex flex-col gap-4 p-4 xl:col-span-5">
          <div
            role="tablist"
            aria-label="Studio editor inspector sections"
            className="grid grid-cols-3 gap-1 rounded-md border border-hairline bg-canvas p-1"
          >
            {(
              [
                { id: "clip", label: "Clip", icon: Film },
                { id: "audio", label: "Audio", icon: Music },
                { id: "text", label: "Text Hooks", icon: Type },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const selected = inspectorTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setInspectorTab(tab.id)}
                  className={`inline-flex min-h-9 items-center justify-center gap-1.5 rounded-sm px-2.5 py-1 text-[12px] font-medium transition-colors ${
                    selected
                      ? "bg-surface-2 text-ink border border-hairline-strong"
                      : "border border-transparent text-ink-subtle hover:text-ink-muted"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {inspectorTab === "clip" && activeSegment && activeClip && (
            <div className="space-y-4">
              <div className="linear-card-elevated flex items-center justify-between gap-2 px-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-medium text-ink">
                    Segment #{activeSegIndex + 1} · {formatClipHeading(activeClip)}
                  </p>
                  <p className="tabular-nums font-mono text-[11px] text-ink-subtle">
                    Source {formatSeconds(activeSegment.in_sec)} →{" "}
                    {formatSeconds(activeSegment.out_sec)} (
                    {formatSeconds(
                      (activeSegment.out_sec - activeSegment.in_sec) /
                        activeSegment.speed
                    )}{" "}
                    at {activeSegment.speed}×)
                  </p>
                </div>
              </div>

              {/* Speed Buttons */}
              <div className="space-y-1.5">
                <span className="block text-[12px] font-medium text-ink-muted">
                  Playback Speed
                </span>
                <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
                  {SPEED_OPTIONS.map((spd) => {
                    const active = Math.abs(activeSegment.speed - spd) < 0.01;
                    return (
                      <button
                        key={spd}
                        type="button"
                        aria-pressed={active}
                        onClick={() => updateActiveSegment({ speed: spd })}
                        className={`tabular-nums min-h-9 rounded-md border px-2 py-1 font-mono text-[12px] font-medium transition-colors active:scale-[0.96] ${
                          active
                            ? "border-primary bg-surface-2 text-ink"
                            : "border-hairline bg-canvas text-ink-subtle hover:border-hairline-strong hover:text-ink-muted"
                        }`}
                      >
                        {spd}×
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Impact FX Selector */}
              <div className="space-y-1.5">
                <span className="block text-[12px] font-medium text-ink-muted">
                  Impact FX
                </span>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                  {FX_OPTIONS.map((fxOpt) => {
                    const active = activeSegment.fx === fxOpt.value;
                    return (
                      <button
                        key={fxOpt.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => updateActiveSegment({ fx: fxOpt.value })}
                        className={`inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md border px-2.5 py-1 text-[12px] font-medium transition-colors active:scale-[0.96] ${
                          active
                            ? "border-primary bg-surface-2 text-ink"
                            : "border-hairline bg-canvas text-ink-subtle hover:border-hairline-strong hover:text-ink-muted"
                        }`}
                      >
                        <Sparkles
                          className={`h-3 w-3 ${
                            active ? "text-primary" : "text-ink-tertiary"
                          }`}
                          aria-hidden="true"
                        />
                        <span>{fxOpt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Pan X Horizontal Framing */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[12px]">
                  <label
                    htmlFor="editor-pan-x"
                    className="font-medium text-ink-muted"
                  >
                    Pan X Framing
                  </label>
                  <span className="tabular-nums font-mono text-ink">
                    {Math.round(activeSegment.pan_x_norm * 100)}%
                  </span>
                </div>
                <input
                  id="editor-pan-x"
                  type="range"
                  min={0.25}
                  max={0.75}
                  step={0.01}
                  value={activeSegment.pan_x_norm}
                  onPointerDown={beginContinuousEdit}
                  onPointerUp={endContinuousEdit}
                  onBlur={endContinuousEdit}
                  onChange={(e) =>
                    updateActiveSegment(
                      { pan_x_norm: parseFloat(e.target.value) },
                      true
                    )
                  }
                  className="linear-range"
                />
              </div>

              {/* Fine In / Out Trim Sliders */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <div className="flex items-center justify-between text-[12px]">
                    <label
                      htmlFor="editor-seg-in"
                      className="font-medium text-ink-muted"
                    >
                      In Trim
                    </label>
                    <span className="tabular-nums font-mono text-ink">
                      {formatSeconds(activeSegment.in_sec)}
                    </span>
                  </div>
                  <input
                    id="editor-seg-in"
                    type="range"
                    min={0}
                    max={Math.max(0.25, activeClip.duration_sec - 0.25)}
                    step={0.05}
                    value={activeSegment.in_sec}
                    onPointerDown={beginContinuousEdit}
                    onPointerUp={endContinuousEdit}
                    onBlur={endContinuousEdit}
                    onChange={(e) => {
                      const nextIn = Math.min(
                        parseFloat(e.target.value),
                        Math.max(0, activeSegment.out_sec - 0.25)
                      );
                      updateActiveSegment(
                        { in_sec: Number(nextIn.toFixed(2)) },
                        true
                      );
                    }}
                    className="linear-range"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between text-[12px]">
                    <label
                      htmlFor="editor-seg-out"
                      className="font-medium text-ink-muted"
                    >
                      Out Trim
                    </label>
                    <span className="tabular-nums font-mono text-ink">
                      {formatSeconds(activeSegment.out_sec)}
                    </span>
                  </div>
                  <input
                    id="editor-seg-out"
                    type="range"
                    min={0.25}
                    max={activeClip.duration_sec}
                    step={0.05}
                    value={activeSegment.out_sec}
                    onPointerDown={beginContinuousEdit}
                    onPointerUp={endContinuousEdit}
                    onBlur={endContinuousEdit}
                    onChange={(e) => {
                      const nextOut = Math.max(
                        parseFloat(e.target.value),
                        Math.min(
                          activeClip.duration_sec,
                          activeSegment.in_sec + 0.25
                        )
                      );
                      updateActiveSegment(
                        { out_sec: Number(nextOut.toFixed(2)) },
                        true
                      );
                    }}
                    className="linear-range"
                  />
                </div>
              </div>

              {/* Aspect Framing & Watermark */}
              <div className="space-y-3 border-t border-hairline pt-3">
                <div className="space-y-1.5">
                  <span className="block text-[12px] font-medium text-ink-muted">
                    Aspect Framing
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        { value: "blur_backdrop", label: "Blur Backdrop" },
                        { value: "full_bleed", label: "Full-Bleed 9:16" },
                      ] as { value: EditorAspectMode; label: string }[]
                    ).map((opt) => {
                      const active = project.aspect_mode === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            commitProject((prev) => ({
                              ...prev,
                              aspect_mode: opt.value,
                            }))
                          }
                          className={`min-h-9 rounded-md border px-2.5 py-1 text-[12px] font-medium transition-colors active:scale-[0.96] ${
                            active
                              ? "border-primary bg-surface-2 text-ink"
                              : "border-hairline bg-canvas text-ink-subtle hover:border-hairline-strong hover:text-ink-muted"
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <label className="linear-card-elevated flex min-h-10 cursor-pointer items-center justify-between gap-3 px-3 py-2 text-[12px] font-medium text-ink">
                  <span>Top Watermark (@jnrgames1)</span>
                  <input
                    type="checkbox"
                    checked={project.watermark_enabled}
                    onChange={(e) =>
                      commitProject((prev) => ({
                        ...prev,
                        watermark_enabled: e.target.checked,
                      }))
                    }
                    className="h-4 w-4 accent-primary"
                  />
                </label>
              </div>
            </div>
          )}

          {inspectorTab === "audio" && (
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="editor-music-select"
                  className="block text-[12px] font-medium text-ink-muted"
                >
                  Background Music Track
                </label>
                <select
                  id="editor-music-select"
                  value={project.music_track_id ?? ""}
                  onChange={(e) =>
                    commitProject((prev) => ({
                      ...prev,
                      music_track_id: e.target.value || null,
                      music_offset_sec: 0,
                    }))
                  }
                  className="text-input mt-1.5"
                >
                  <option value="">No background music</option>
                  {musicTracks.map((track) => (
                    <option key={track.id} value={track.id}>
                      {track.name} · {track.category} (
                      {formatSeconds(track.duration_sec)})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between text-[12px]">
                  <label
                    htmlFor="editor-music-offset"
                    className="font-medium text-ink-muted"
                  >
                    Music Start Offset
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleSnapBeatDropToPlayhead}
                      disabled={!selectedMusicTrack}
                      className="inline-flex min-h-7 shrink-0 whitespace-nowrap items-center gap-1 rounded-md border border-hairline bg-surface-1 px-2 py-0.5 text-[11px] font-medium text-ink-muted transition-colors hover:border-hairline-strong hover:text-ink disabled:opacity-40"
                    >
                      <Sparkles
                        className="h-3 w-3 shrink-0 text-primary"
                        aria-hidden="true"
                      />
                      <span>Snap Drop</span>
                    </button>
                    <span className="tabular-nums font-mono text-ink">
                      {formatSeconds(project.music_offset_sec)}
                    </span>
                  </div>
                </div>
                <input
                  id="editor-music-offset"
                  type="range"
                  disabled={!selectedMusicTrack}
                  min={0}
                  max={Math.max(1, (selectedMusicTrack?.duration_sec ?? 30) - 2)}
                  step={0.2}
                  value={project.music_offset_sec}
                  onPointerDown={beginContinuousEdit}
                  onPointerUp={endContinuousEdit}
                  onBlur={endContinuousEdit}
                  onChange={(e) =>
                    updateProjectTransient((prev) => ({
                      ...prev,
                      music_offset_sec: parseFloat(e.target.value),
                    }))
                  }
                  className="linear-range disabled:opacity-40"
                />
              </div>

              <div className="space-y-3 border-t border-hairline pt-3">
                <div>
                  <div className="flex items-center justify-between text-[12px]">
                    <label
                      htmlFor="editor-game-vol"
                      className="flex items-center gap-1.5 font-medium text-ink-muted"
                    >
                      <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Game SFX %</span>
                    </label>
                    <span className="tabular-nums font-mono text-ink">
                      {Math.round(project.game_audio_volume * 100)}%
                    </span>
                  </div>
                  <input
                    id="editor-game-vol"
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={project.game_audio_volume}
                    onPointerDown={beginContinuousEdit}
                    onPointerUp={endContinuousEdit}
                    onBlur={endContinuousEdit}
                    onChange={(e) =>
                      updateProjectTransient((prev) => ({
                        ...prev,
                        game_audio_volume: parseFloat(e.target.value),
                      }))
                    }
                    className="linear-range"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between text-[12px]">
                    <label
                      htmlFor="editor-music-vol"
                      className="flex items-center gap-1.5 font-medium text-ink-muted"
                    >
                      <Music className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Music %</span>
                    </label>
                    <span className="tabular-nums font-mono text-ink">
                      {Math.round(project.music_audio_volume * 100)}%
                    </span>
                  </div>
                  <input
                    id="editor-music-vol"
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={project.music_audio_volume}
                    onPointerDown={beginContinuousEdit}
                    onPointerUp={endContinuousEdit}
                    onBlur={endContinuousEdit}
                    onChange={(e) =>
                      updateProjectTransient((prev) => ({
                        ...prev,
                        music_audio_volume: parseFloat(e.target.value),
                      }))
                    }
                    className="linear-range"
                  />
                </div>

                <label className="linear-card-elevated flex min-h-10 cursor-pointer items-center justify-between gap-3 px-3 py-2 text-[12px] font-medium text-ink">
                  <span>Fade Out Ending</span>
                  <input
                    type="checkbox"
                    checked={project.fade_out_music}
                    onChange={(e) =>
                      commitProject((prev) => ({
                        ...prev,
                        fade_out_music: e.target.checked,
                      }))
                    }
                    className="h-4 w-4 accent-primary"
                  />
                </label>
              </div>
            </div>
          )}

          {inspectorTab === "text" && (
            <div className="space-y-4">
              {/* Quick 1-click Jhin Quote Presets */}
              <div className="space-y-1.5">
                <span className="block text-[11px] font-medium uppercase tracking-[0.04em] text-ink-tertiary">
                  1-Click Jhin Quote Presets (at playhead)
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {JHIN_QUOTE_PRESETS.map((quote) => (
                    <button
                      key={quote}
                      type="button"
                      onClick={() => handleAddJhinPreset(quote)}
                      className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-hairline bg-surface-2 px-2.5 py-1 text-[11px] font-medium text-ink-muted transition-colors hover:border-hairline-strong hover:text-ink active:scale-[0.96]"
                    >
                      <Plus className="h-3 w-3 text-primary" aria-hidden="true" />
                      <span>{quote}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Add Timed Caption Form */}
              <form
                onSubmit={handleAddCaption}
                className="linear-card-elevated space-y-2.5 p-3"
              >
                <div>
                  <label
                    htmlFor="editor-caption-text"
                    className="block text-[11px] font-medium text-ink-muted"
                  >
                    Caption Hook Text
                  </label>
                  <input
                    id="editor-caption-text"
                    type="text"
                    value={newCapText}
                    onChange={(e) => setNewCapText(e.target.value)}
                    placeholder="In carnage, I bloom."
                    className="text-input mt-1 min-h-9 py-1.5 text-[12px]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label
                      htmlFor="editor-caption-start"
                      className="block text-[11px] font-medium text-ink-muted"
                    >
                      Start s
                    </label>
                    <input
                      id="editor-caption-start"
                      type="number"
                      step={0.1}
                      min={0}
                      value={newCapStart}
                      onChange={(e) => setNewCapStart(e.target.value)}
                      className="text-input tabular-nums mt-1 min-h-9 py-1.5 font-mono text-[12px]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="editor-caption-end"
                      className="block text-[11px] font-medium text-ink-muted"
                    >
                      End s
                    </label>
                    <input
                      id="editor-caption-end"
                      type="number"
                      step={0.1}
                      min={0.2}
                      value={newCapEnd}
                      onChange={(e) => setNewCapEnd(e.target.value)}
                      className="text-input tabular-nums mt-1 min-h-9 py-1.5 font-mono text-[12px]"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div
                    role="group"
                    aria-label="Caption vertical position"
                    className="inline-flex rounded-md border border-hairline bg-canvas p-0.5"
                  >
                    {CAPTION_POSITIONS.map((pos) => (
                      <button
                        key={pos.value}
                        type="button"
                        aria-pressed={newCapPosition === pos.value}
                        onClick={() => setNewCapPosition(pos.value)}
                        className={`min-h-7 rounded-sm px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          newCapPosition === pos.value
                            ? "bg-surface-2 text-ink"
                            : "text-ink-subtle hover:text-ink-muted"
                        }`}
                      >
                        {pos.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="submit"
                    className="button-primary min-h-8 px-3 py-1 text-[12px]"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>+ Add Caption</span>
                  </button>
                </div>
              </form>

              {/* Editable Timed Captions List */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px] text-ink-subtle">
                  <span>Timed Captions ({project.captions.length})</span>
                </div>

                {project.captions.length === 0 ? (
                  <p className="linear-well p-3 text-center text-[12px] text-ink-subtle">
                    No captions added yet. Click a preset or add a timed hook
                    above.
                  </p>
                ) : (
                  <ul className="max-h-56 space-y-2 overflow-y-auto pr-1">
                    {project.captions.map((cap) => (
                      <li
                        key={cap.id}
                        className="linear-well space-y-2 p-2.5 text-[12px]"
                      >
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            aria-label="Edit caption text"
                            value={cap.text}
                            onChange={(e) =>
                              handleUpdateCaption(cap.id, {
                                text: e.target.value,
                              })
                            }
                            className="text-input min-h-8 py-1 text-[12px]"
                          />
                          <button
                            type="button"
                            onClick={() => handleDeleteCaption(cap.id)}
                            aria-label={`Delete caption ${cap.text}`}
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-hairline bg-surface-1 text-ink-subtle hover:border-hairline-strong hover:text-ink"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <div className="flex items-center gap-1.5 font-mono tabular-nums">
                            <input
                              type="number"
                              step={0.1}
                              min={0}
                              aria-label="Caption start seconds"
                              value={cap.start_sec}
                              onChange={(e) =>
                                handleUpdateCaption(cap.id, {
                                  start_sec: Math.max(
                                    0,
                                    parseFloat(e.target.value) || 0
                                  ),
                                })
                              }
                              className="text-input w-16 min-h-7 py-0.5 px-2 text-[11px]"
                            />
                            <span className="text-ink-subtle">→</span>
                            <input
                              type="number"
                              step={0.1}
                              min={0.2}
                              aria-label="Caption end seconds"
                              value={cap.end_sec}
                              onChange={(e) =>
                                handleUpdateCaption(cap.id, {
                                  end_sec: Math.max(
                                    cap.start_sec + 0.2,
                                    parseFloat(e.target.value) || cap.start_sec + 1
                                  ),
                                })
                              }
                              className="text-input w-16 min-h-7 py-0.5 px-2 text-[11px]"
                            />
                          </div>

                          <select
                            aria-label="Caption position"
                            value={cap.position}
                            onChange={(e) =>
                              handleUpdateCaption(cap.id, {
                                position: e.target.value as EditorCaptionPosition,
                              })
                            }
                            className="text-input w-24 min-h-7 py-0.5 px-2 text-[11px]"
                          >
                            {CAPTION_POSITIONS.map((p) => (
                              <option key={p.value} value={p.value}>
                                {p.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom 3-Track Magnetic Timeline */}
      <div className="linear-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <h2 className="text-[13px] font-semibold tracking-[-0.01em] text-ink">
              Magnetic Timeline
            </h2>
            <span className="tabular-nums font-mono text-[11px] text-ink-subtle">
              {project.segments.length} seg · {formatSeconds(totalDuration)} total
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[11px] text-ink-subtle">Zoom</span>
            <div
              role="group"
              aria-label="Timeline zoom"
              className="inline-flex rounded-md border border-hairline bg-canvas p-0.5"
            >
              {([1, 2] as const).map((z) => (
                <button
                  key={z}
                  type="button"
                  aria-pressed={timelineZoom === z}
                  onClick={() => setTimelineZoom(z)}
                  className={`tabular-nums min-h-7 rounded-sm px-2.5 py-0.5 font-mono text-[11px] font-medium transition-colors ${
                    timelineZoom === z
                      ? "bg-surface-2 text-ink"
                      : "text-ink-subtle hover:text-ink-muted"
                  }`}
                >
                  {z}×
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto rounded-lg border border-hairline bg-canvas p-2.5">
          <div
            ref={timelineTrackRef}
            style={{ width: `${timelineZoom * 100}%` }}
            onPointerDown={(e) => {
              if ((e.target as HTMLElement).closest("button")) return;
              isScrubbingRef.current = true;
              setIsPlaying(false);
              scrubFromClientX(e.clientX);
            }}
            onPointerMove={(e) => {
              if (!isScrubbingRef.current) return;
              scrubFromClientX(e.clientX);
            }}
            onPointerUp={() => {
              isScrubbingRef.current = false;
            }}
            onPointerLeave={() => {
              isScrubbingRef.current = false;
            }}
            className="relative min-w-full select-none space-y-2"
          >
            {/* Interactive Time Ruler */}
            <div
              onClick={(e) => {
                setIsPlaying(false);
                scrubFromClientX(e.clientX);
              }}
              className="relative flex h-6 cursor-pointer items-center justify-between border-b border-hairline pl-16 pr-1 font-mono text-[10px] text-ink-tertiary tabular-nums"
            >
              {[0, 0.25, 0.5, 0.75, 1].map((frac) => (
                <span key={frac}>{formatSeconds(totalDuration * frac)}</span>
              ))}
            </div>

            {/* Playhead Needle */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 z-20 w-0.5 bg-primary"
              style={{
                left: `calc(64px + (100% - 64px) * ${playheadPct / 100})`,
              }}
            >
              <span className="absolute -left-1.5 top-0 h-2.5 w-3.5 rounded-xs bg-primary" />
            </div>

            {/* V1 Video Track */}
            <div className="flex items-stretch gap-2">
              <div className="flex w-14 shrink-0 items-center justify-center rounded-sm border border-hairline bg-surface-1 font-mono text-[10px] font-medium text-ink-muted">
                V1
              </div>
              <div className="flex min-h-[52px] flex-1 items-stretch gap-1 rounded-sm bg-surface-1/60 p-1">
                {segmentLayouts.map((layout) => {
                  const { segment, duration, index } = layout;
                  const clip = clipById.get(segment.clip_id);
                  const widthPct = (duration / totalDuration) * 100;
                  const isSelected = activeSegment?.id === segment.id;
                  return (
                    <button
                      key={segment.id}
                      type="button"
                      onClick={() => {
                        setSelectedSegmentId(segment.id);
                        setPlayheadSec(layout.timelineStart);
                        setIsPlaying(false);
                      }}
                      style={{ width: `${Math.max(4, widthPct)}%` }}
                      className={`flex min-w-0 flex-col justify-between rounded-sm border px-2 py-1 text-left transition-colors ${
                        isSelected
                          ? "border-primary bg-surface-3"
                          : index % 2 === 0
                            ? "border-hairline bg-surface-2 hover:border-hairline-strong"
                            : "border-hairline bg-surface-1 hover:border-hairline-strong"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate text-[11px] font-medium text-ink">
                          {clip ? formatClipHeading(clip) : `Clip ${index + 1}`}
                        </span>
                        <span className="tabular-nums shrink-0 font-mono text-[10px] text-ink-subtle">
                          {formatSeconds(duration)}
                        </span>
                      </div>
                      <span className="tabular-nums truncate font-mono text-[10px] text-ink-muted">
                        {segment.speed}× · {fxShortLabel(segment.fx)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* A1 Music Track (Lightweight inline SVG waveform) */}
            <div className="flex items-stretch gap-2">
              <div className="flex w-14 shrink-0 items-center justify-center rounded-sm border border-hairline bg-surface-1 font-mono text-[10px] font-medium text-ink-muted">
                A1
              </div>
              <div className="flex min-h-[48px] flex-1 flex-col justify-center gap-1 overflow-hidden rounded-sm border border-hairline bg-surface-1 px-2 py-1.5">
                {selectedMusicTrack ? (
                  <>
                    <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-ink-muted tabular-nums">
                      <span className="truncate font-medium text-ink">
                        {selectedMusicTrack.name}
                      </span>
                      <span className="shrink-0 text-ink-subtle">
                        +{formatSeconds(project.music_offset_sec)}
                      </span>
                    </div>
                    <svg
                      viewBox={`0 0 ${Math.max(1, visibleWaveformBars.length * 4)} 28`}
                      preserveAspectRatio="none"
                      className="h-6 w-full"
                      role="img"
                      aria-label={`Audio waveform for ${selectedMusicTrack.name}`}
                    >
                      {visibleWaveformBars.map((peak, i) => {
                        const h = Math.max(3, peak * 24);
                        const y = (28 - h) / 2;
                        return (
                          <rect
                            key={i}
                            x={i * 4 + 0.5}
                            y={y}
                            width={2.5}
                            height={h}
                            rx={1}
                            fill="var(--color-primary)"
                            opacity={0.72}
                          />
                        );
                      })}
                    </svg>
                  </>
                ) : (
                  <span className="font-mono text-[11px] text-ink-tertiary">
                    No background track selected
                  </span>
                )}
              </div>
            </div>

            {/* T1 Text Track */}
            <div className="flex items-stretch gap-2">
              <div className="flex w-14 shrink-0 items-center justify-center rounded-sm border border-hairline bg-surface-1 font-mono text-[10px] font-medium text-ink-muted">
                T1
              </div>
              <div className="relative flex min-h-[34px] flex-1 items-center rounded-sm border border-hairline bg-surface-1 p-1">
                {project.captions.length === 0 ? (
                  <span className="px-2 font-mono text-[10px] text-ink-tertiary">
                    No timed captions — add in Text Hooks tab
                  </span>
                ) : (
                  project.captions.map((cap) => {
                    const leftPct = Math.min(
                      96,
                      Math.max(0, (cap.start_sec / totalDuration) * 100)
                    );
                    const widthPct = Math.min(
                      100 - leftPct,
                      Math.max(
                        6,
                        ((cap.end_sec - cap.start_sec) / totalDuration) * 100
                      )
                    );
                    return (
                      <button
                        key={cap.id}
                        type="button"
                        onClick={() => {
                          setPlayheadSec(cap.start_sec);
                          setInspectorTab("text");
                        }}
                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                        className="absolute top-1 bottom-1 truncate rounded-xs border border-hairline-strong bg-surface-2 px-1.5 text-left text-[10px] font-medium text-ink hover:border-primary"
                        title={`${cap.text} (${formatSeconds(cap.start_sec)} – ${formatSeconds(cap.end_sec)})`}
                      >
                        {cap.text}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Exported Video Preview Card */}
      {exportResult && (
        <div className="linear-card-elevated p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <span className="status-badge">
                <span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true" />
                <span>Export Complete · {exportResult.width}×{exportResult.height} @ 60fps</span>
              </span>
              <h3 className="mt-2 text-[15px] font-semibold tracking-[-0.01em] text-ink">
                {exportResult.title}
              </h3>
              <p className="tabular-nums mt-0.5 font-mono text-[11px] text-ink-subtle">
                {formatSeconds(exportResult.duration_sec)} · {exportResult.output_path}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  void openPathInExplorer(exportResult.output_path).catch(
                    (err) =>
                      onNotify(
                        err instanceof Error
                          ? err.message
                          : "Could not open exported folder."
                      )
                  )
                }
                className="button-secondary min-h-8 shrink-0 whitespace-nowrap px-3 py-1 text-[12px]"
              >
                <FolderOpen
                  className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
                  aria-hidden="true"
                />
                <span>Show in Folder</span>
              </button>
              <button
                type="button"
                onClick={() => setExportResult(null)}
                aria-label="Dismiss export preview"
                className="button-tertiary min-h-8 w-8 p-0"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {exportResult.media_url ? (
            <div className="mt-4 flex justify-center rounded-lg border border-hairline bg-canvas p-3">
              <video
                src={exportResult.media_url}
                controls
                playsInline
                className="media-frame aspect-[9/16] max-h-[380px] rounded-md bg-surface-1 object-cover"
              />
            </div>
          ) : (
            <div className="linear-well mt-3 flex items-center justify-between gap-3 p-3 text-[12px] text-ink-muted">
              <span>
                Final MP4 written to{" "}
                <code className="font-mono text-ink">
                  {exportResult.output_path}
                </code>
              </span>
              <span className="tabular-nums font-mono text-ink-subtle">
                1080×1920
              </span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
