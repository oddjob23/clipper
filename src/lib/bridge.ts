import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import type {
  AppSettings,
  AudioWaveformPeaks,
  ClipFilter,
  ClipRecord,
  CoverExportResult,
  DashboardState,
  DemoSimResult,
  EditTemplate,
  EditorExportResult,
  EditorProject,
  MontageRecord,
  MontageRequest,
  MusicTrack,
  ObsStatus,
  OverlaySkinTheme,
  OverlayState,
  PlayTag,
  ProxyMediaResult,
  RecoveredShortImportResult,
  StreamChapter,
  StreamChaptersResult,
} from "../types/contracts";

export interface OverlaySkinThemeOption {
  value: OverlaySkinTheme;
  label: string;
}

export const OVERLAY_SKIN_THEMES: readonly OverlaySkinThemeOption[] = [
  { value: "default", label: "Obsidian Prism" },
  { value: "high_noon", label: "High Noon" },
  { value: "dark_cosmic", label: "Dark Cosmic" },
  { value: "blood_moon", label: "Blood Moon" },
  { value: "project", label: "PROJECT" },
  { value: "shan_hai", label: "Shan Hai Scrolls" },
  { value: "empyrean", label: "Empyrean" },
  { value: "soul_fighter", label: "Soul Fighter" },
  { value: "mythmaker", label: "Mythmaker" },
];

export interface EditTemplateOption {
  value: EditTemplate;
  label: string;
  description: string;
}

export const EDIT_TEMPLATE_OPTIONS: readonly EditTemplateOption[] = [
  {
    value: "jnr_signature",
    label: "JNR Signature",
    description: "Wide combat crop + dynamic tracking",
  },
  {
    value: "wide_stage",
    label: "Wide 16:9 Stage",
    description: "Full battlefield over blur — never crops long-range kills",
  },
  {
    value: "sniper_punch",
    label: "Curtain Call Punch",
    description: "Focused sniper framing + vignette grade",
  },
  {
    value: "clutch_impact",
    label: "Clutch Slow-Mo",
    description: "0.78x impact beat finale + vignette",
  },
  {
    value: "clean_vertical",
    label: "Clean 9:16",
    description: "Full-bleed edge-to-edge pan",
  },
];

const TAG_HEADING_PRIORITY: readonly [PlayTag, string][] = [
  ["curtain_call", "Curtain Call Snipe"],
  ["solo1v1", "1v1 Outplay"],
  ["clutch_low_hp", "Low-HP Clutch"],
  ["multikill", "Multikill Play"],
  ["objective_steal", "Objective Steal"],
  ["recovered", "Recovered Short"],
];

export function formatClipHeading(
  clip: Pick<ClipRecord, "enemy_champion" | "tags">
): string {
  const champ = clip.enemy_champion?.trim();
  if (champ) {
    return `vs ${champ}`;
  }
  for (const [tag, label] of TAG_HEADING_PRIORITY) {
    if (clip.tags.includes(tag)) {
      return label;
    }
  }
  return "Highlight Clip";
}

export function formatEditTemplateLabel(template: EditTemplate): string {
  return (
    EDIT_TEMPLATE_OPTIONS.find((opt) => opt.value === template)?.label ??
    "JNR Signature"
  );
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && Boolean(window.__TAURI_INTERNALS__);
}

// ---------------------------------------------------------------------------
// Standalone Browser Preview Mock Store (when window.__TAURI_INTERNALS__ is absent)
// ---------------------------------------------------------------------------

interface MockStore {
  dashboard: DashboardState;
  clips: ClipRecord[];
  montages: MontageRecord[];
  musicTracks: MusicTrack[];
  listeners: Set<(eventName: string, payload: unknown) => void>;
}

const initialMockClips: ClipRecord[] = [
  {
    id: "clip-001",
    match_id: "NA1_5190441201",
    created_at: "2026-12-17T21:14:00Z",
    tags: ["curtain_call", "solo1v1"],
    enemy_champion: "Caitlyn",
    kill_streak: 1,
    min_hp_pct: 41,
    raw_clip_path: "/Users/milos-dev/Movies/Clipper/raw/ult_snipe_caitlyn.mp4",
    rendered_short_path:
      "/Users/milos-dev/Movies/Clipper/shorts/ult_snipe_caitlyn_9x16.mp4",
    rendered_media_url: null,
    raw_media_url: null,
    thumbnail_url: null,
    duration_sec: 16.4,
    trim_start_sec: 1.8,
    trim_end_sec: 13.6,
    pan_keyframes: [
      { time_sec: 0, center_x_norm: 0.48 },
      { time_sec: 6.2, center_x_norm: 0.62 },
    ],
    suggested_title: "Long-Range Ult Prediction Through Fog vs Caitlyn",
    suggested_hashtags: "#leagueoflegends #shorts #outplay #jnrgames1 #sniper",
    used_in_short: false,
    used_in_montage_id: null,
    is_recovered_from_short: false,
    preserve_original_audio: true,
    edit_template: "jnr_signature",
  },
  {
    id: "clip-002",
    match_id: "NA1_5190441201",
    created_at: "2026-12-17T21:22:30Z",
    tags: ["curtain_call", "clutch_low_hp"],
    enemy_champion: "Jinx",
    kill_streak: 2,
    min_hp_pct: 14,
    raw_clip_path: "/Users/milos-dev/Movies/Clipper/raw/clutch_baron_jinx.mp4",
    rendered_short_path:
      "/Users/milos-dev/Movies/Clipper/shorts/clutch_baron_jinx_9x16.mp4",
    rendered_media_url: null,
    raw_media_url: null,
    thumbnail_url: null,
    duration_sec: 14.0,
    trim_start_sec: 0.6,
    trim_end_sec: 11.8,
    pan_keyframes: [{ time_sec: 0, center_x_norm: 0.52 }],
    suggested_title: "14% HP Blind Baron Pit Execute vs Jinx",
    suggested_hashtags: "#leagueoflegends #clutch #botlane #shorts #jnrgames1",
    used_in_short: false,
    used_in_montage_id: null,
    is_recovered_from_short: false,
    preserve_original_audio: true,
    edit_template: "clutch_impact",
  },
  {
    id: "clip-003",
    match_id: "NA1_5190438810",
    created_at: "2026-12-17T20:41:10Z",
    tags: ["multikill", "curtain_call"],
    enemy_champion: "Lux",
    kill_streak: 4,
    min_hp_pct: 58,
    raw_clip_path: "/Users/milos-dev/Movies/Clipper/raw/quadra_elder_dragon.mp4",
    rendered_short_path:
      "/Users/milos-dev/Movies/Clipper/shorts/quadra_elder_dragon_9x16.mp4",
    rendered_media_url: null,
    raw_media_url: null,
    thumbnail_url: null,
    duration_sec: 21.5,
    trim_start_sec: 2.0,
    trim_end_sec: 18.4,
    pan_keyframes: [
      { time_sec: 0, center_x_norm: 0.44 },
      { time_sec: 8.5, center_x_norm: 0.58 },
    ],
    suggested_title: "Quadra Kill Teamfight Cleanup at Elder Dragon Pit",
    suggested_hashtags: "#leagueoflegends #quadrakill #teamfight #jnrgames1",
    used_in_short: false,
    used_in_montage_id: null,
    is_recovered_from_short: false,
    preserve_original_audio: true,
    edit_template: "sniper_punch",
  },
  {
    id: "clip-004",
    match_id: "RECOVERED_PART_09",
    created_at: "2026-12-16T19:05:00Z",
    tags: ["recovered", "curtain_call"],
    enemy_champion: "Ezreal",
    kill_streak: 1,
    min_hp_pct: 72,
    raw_clip_path:
      "/Users/milos-dev/Movies/Clipper/recovered/part09_seg02_ezreal.mp4",
    rendered_short_path:
      "/Users/milos-dev/Movies/Clipper/shorts/part09_seg02_ezreal_9x16.mp4",
    rendered_media_url: null,
    raw_media_url: null,
    thumbnail_url: null,
    duration_sec: 7.8,
    trim_start_sec: 0.2,
    trim_end_sec: 7.2,
    pan_keyframes: [{ time_sec: 0, center_x_norm: 0.5 }],
    suggested_title: "Arcane Shift Predicted Max-Range Finish vs Ezreal",
    suggested_hashtags: "#leagueoflegends #recovered #shorts #sniper #jnrgames1",
    used_in_short: false,
    used_in_montage_id: null,
    is_recovered_from_short: true,
    preserve_original_audio: false,
    edit_template: "clean_vertical",
  },
  {
    id: "clip-005",
    match_id: "NA1_5190438810",
    created_at: "2026-12-17T20:19:45Z",
    tags: ["solo1v1", "clutch_low_hp"],
    enemy_champion: "Thresh",
    kill_streak: 1,
    min_hp_pct: 18,
    raw_clip_path: "/Users/milos-dev/Movies/Clipper/raw/flash_sidestep_thresh.mp4",
    rendered_short_path: null,
    rendered_media_url: null,
    raw_media_url: null,
    thumbnail_url: null,
    duration_sec: 12.2,
    trim_start_sec: 1.0,
    trim_end_sec: 10.5,
    pan_keyframes: [{ time_sec: 0, center_x_norm: 0.5 }],
    suggested_title: "Sidestep Hook into Flash Execute vs Thresh",
    suggested_hashtags: "#leagueoflegends #1v1 #outplay #shorts #jnrgames1",
    used_in_short: true,
    used_in_montage_id: "montage-part-11",
    is_recovered_from_short: false,
    preserve_original_audio: true,
    edit_template: "jnr_signature",
  },
];

const initialMockTracks: MusicTrack[] = [
  {
    id: "jnr-track-sniper-pt19",
    name: "Sniper Montage Pt. 19 Audio",
    file_path: "/Users/milos-dev/Movies/ClipperJhinLibrary/music/jnr_track_1_sniper_pt19.mp3",
    media_url: null,
    category: "Sniper Montage",
    duration_sec: 39.78,
    beat_drop_offset_sec: 3.2,
  },
  {
    id: "jnr-track-sniper-pt18",
    name: "Sniper Montage Pt. 18 Audio",
    file_path: "/Users/milos-dev/Movies/ClipperJhinLibrary/music/jnr_track_2_sniper_pt18.mp3",
    media_url: null,
    category: "Sniper Montage",
    duration_sec: 28.15,
    beat_drop_offset_sec: 2.8,
  },
  {
    id: "jnr-track-sniper-pt17",
    name: "Sniper Montage Pt. 17 Audio",
    file_path: "/Users/milos-dev/Movies/ClipperJhinLibrary/music/jnr_track_3_sniper_pt17.mp3",
    media_url: null,
    category: "Sniper Montage",
    duration_sec: 56.13,
    beat_drop_offset_sec: 4.0,
  },
  {
    id: "jnr-track-sniper-pt16",
    name: "Sniper Montage Pt. 16 Audio",
    file_path: "/Users/milos-dev/Movies/ClipperJhinLibrary/music/jnr_track_4_sniper_pt16.mp3",
    media_url: null,
    category: "Sniper Montage",
    duration_sec: 31.13,
    beat_drop_offset_sec: 3.0,
  },
  {
    id: "jnr-track-cait-1v1",
    name: "Caitlyn 1v1 Outplay Audio",
    file_path: "/Users/milos-dev/Movies/ClipperJhinLibrary/music/jnr_track_5_cait_1v1.mp3",
    media_url: null,
    category: "1v1 / Duel",
    duration_sec: 10.94,
    beat_drop_offset_sec: 2.2,
  },
  {
    id: "jnr-track-chasing-clutch",
    name: "Chasing Clutch Phonk Audio",
    file_path: "/Users/milos-dev/Movies/ClipperJhinLibrary/music/jnr_track_6_chasing_clutch.mp3",
    media_url: null,
    category: "Low-HP Clutch",
    duration_sec: 12.61,
    beat_drop_offset_sec: 2.4,
  },
];

const initialMockMontages: MontageRecord[] = [
  {
    id: "montage-part-11",
    part_number: 11,
    title: "Best Plays in League! Part 11",
    hashtags: "#leagueoflegends #shorts #montage #outplays #jnrgames1",
    clip_ids: ["clip-005"],
    music_track_id: "track-midnight-drift",
    output_path: "/Users/milos-dev/Movies/Clipper/montages/montage_part_11.mp4",
    media_url: null,
    duration_sec: 34.5,
    created_at: "2026-12-16T23:10:00Z",
  },
];

const mockStore: MockStore = {
  dashboard: {
    settings: {
      obs_host: "127.0.0.1",
      obs_port: 4455,
      obs_password: null,
      use_source_record: true,
      source_record_filter_name: "Source Record",
      riot_base_url: "https://127.0.0.1:2999",
      overlay_port: 3844,
      library_dir: "/Users/milos-dev/Movies/Clipper",
      game_audio_volume: 0.78,
      game_audio_track_index: null,
      music_audio_volume: 0.42,
      watermark_enabled: true,
      flight_recorder_enabled: true,
      next_sniper_part_number: 12,
      auto_switch_scenes: false,
      game_scene_name: "League Gameplay",
      lobby_scene_name: "Client / Lobby",
      last_played_skin_theme: "high_noon",
      last_played_skin_name: "High Noon Jhin",
    },
    overlay: {
      in_active_match: true,
      riot_connected: true,
      obs_connected: false,
      obs_recording: false,
      active_champion: "Jhin",
      active_skin_id: 1,
      active_skin_name: "High Noon Jhin",
      overlay_theme: "high_noon",
      last_played_skin_theme: "high_noon",
      last_played_skin_name: "High Noon Jhin",
      transition_stinger: null,
      instant_replay: null,
      session_wins: 3,
      session_losses: 1,
      current_kills: 8,
      current_deaths: 1,
      current_assists: 4,
      curtain_call_snipes_today: 4,
      show_hud_pill: true,
      show_minimap_cover: true,
      show_queue_reel: true,
      queue_reel_urls: [],
      last_alert: {
        id: "alert-seed-4",
        kind: "four",
        label: "In carnage, I bloom.",
        sublabel: "Quartet Execution",
      },
    },
    overlay_url: "http://127.0.0.1:3844/overlay",
    clips_count: initialMockClips.length,
    montages_count: initialMockMontages.length,
    ffmpeg_encoder: "h264_videotoolbox",
    last_flight_log_path:
      "/Users/milos-dev/Movies/Clipper/flights/match_na1_5190441201.jsonl",
  },
  clips: initialMockClips.map((c) => ({ ...c })),
  montages: initialMockMontages.map((m) => ({ ...m })),
  musicTracks: initialMockTracks.map((t) => ({ ...t })),
  listeners: new Set(),
};

function emitMockEvent(eventName: string, payload: unknown) {
  for (const listener of mockStore.listeners) {
    listener(eventName, payload);
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function syncCounts() {
  mockStore.dashboard.clips_count = mockStore.clips.length;
  mockStore.dashboard.montages_count = mockStore.montages.length;
}

// ---------------------------------------------------------------------------
// Public Typed Bridge API
// ---------------------------------------------------------------------------

export async function getDashboardState(): Promise<DashboardState> {
  if (isTauriRuntime()) {
    return invoke<DashboardState>("get_dashboard_state");
  }
  syncCounts();
  return structuredClone(mockStore.dashboard);
}

export async function listClips(filter: ClipFilter): Promise<ClipRecord[]> {
  if (isTauriRuntime()) {
    return invoke<ClipRecord[]>("list_clips", { filter });
  }
  const champQuery = filter.enemy_champion?.trim().toLowerCase() ?? "";
  return structuredClone(
    mockStore.clips.filter((clip) => {
      if (filter.tag && !clip.tags.includes(filter.tag)) return false;
      if (filter.unused_only && clip.used_in_short) return false;
      if (
        champQuery &&
        !(clip.enemy_champion ?? "").toLowerCase().includes(champQuery)
      ) {
        return false;
      }
      return true;
    })
  );
}

export async function retrimClip(
  clipId: string,
  trimStartSec: number,
  trimEndSec: number
): Promise<ClipRecord> {
  if (isTauriRuntime()) {
    return invoke<ClipRecord>("retrim_clip", {
      clipId,
      trimStartSec,
      trimEndSec,
    });
  }
  await delay(260);
  const target = mockStore.clips.find((c) => c.id === clipId);
  if (!target) {
    throw new Error(`Clip ${clipId} not found`);
  }
  target.trim_start_sec = Number(trimStartSec.toFixed(1));
  target.trim_end_sec = Number(trimEndSec.toFixed(1));
  emitMockEvent("clip:updated", target);
  return structuredClone(target);
}

export async function applyClipTemplate(
  clipId: string,
  editTemplate: EditTemplate,
  musicTrackId?: string | null,
  trimStartSec?: number | null,
  trimEndSec?: number | null,
  musicOffsetSec?: number | null
): Promise<ClipRecord> {
  if (isTauriRuntime()) {
    return invoke<ClipRecord>("apply_clip_template", {
      clipId,
      editTemplate,
      musicTrackId: musicTrackId ?? null,
      trimStartSec: trimStartSec ?? null,
      trimEndSec: trimEndSec ?? null,
      musicOffsetSec: musicOffsetSec ?? null,
    });
  }
  await delay(320);
  const target = mockStore.clips.find((c) => c.id === clipId);
  if (!target) {
    throw new Error(`Clip ${clipId} not found`);
  }
  target.edit_template = editTemplate;
  if (typeof trimStartSec === "number" && Number.isFinite(trimStartSec)) {
    target.trim_start_sec = Number(trimStartSec.toFixed(1));
  }
  if (typeof trimEndSec === "number" && Number.isFinite(trimEndSec)) {
    target.trim_end_sec = Number(trimEndSec.toFixed(1));
  }
  emitMockEvent("clip:updated", target);
  return structuredClone(target);
}

export async function updateClipMetadata(
  clipId: string,
  enemyChampion: string | null,
  tags: PlayTag[],
  suggestedTitle: string
): Promise<ClipRecord> {
  if (isTauriRuntime()) {
    return invoke<ClipRecord>("update_clip_metadata", {
      clipId,
      enemyChampion,
      tags,
      suggestedTitle,
    });
  }
  await delay(200);
  const target = mockStore.clips.find((c) => c.id === clipId);
  if (!target) {
    throw new Error(`Clip ${clipId} not found`);
  }
  const cleanedEnemy = enemyChampion?.trim() ? enemyChampion.trim() : null;
  target.enemy_champion = cleanedEnemy;
  target.tags = [...tags];
  if (suggestedTitle.trim()) {
    target.suggested_title = suggestedTitle.trim();
  }
  emitMockEvent("clip:updated", target);
  return structuredClone(target);
}

export async function importEditedShorts(
  paths: string[],
  splitMontageCuts: boolean
): Promise<RecoveredShortImportResult[]> {
  if (isTauriRuntime()) {
    const res = await invoke<
      RecoveredShortImportResult[] | RecoveredShortImportResult
    >("import_edited_shorts", { paths, splitMontageCuts });
    return Array.isArray(res) ? res : [res];
  }
  await delay(420);
  const cleanPaths = paths.map((p) => p.trim()).filter(Boolean);
  const results: RecoveredShortImportResult[] = cleanPaths.map((src, idx) => {
    const segCount = splitMontageCuts ? 2 : 1;
    const imported: ClipRecord[] = Array.from({ length: segCount }, (_, s) => {
      const id = `clip-rec-${Date.now()}-${idx}-${s}`;
      const champs = ["Ashe", "Kai'Sa", "Miss Fortune", "Varus"];
      const enemy = champs[(idx + s) % champs.length];
      return {
        id,
        match_id: `RECOVERED_${idx + 1}`,
        created_at: new Date().toISOString(),
        tags: ["recovered", "curtain_call"],
        enemy_champion: enemy,
        kill_streak: 1,
        min_hp_pct: 55,
        raw_clip_path: src,
        rendered_short_path: `${mockStore.dashboard.settings.library_dir}/recovered/${id}.mp4`,
        rendered_media_url: null,
        raw_media_url: null,
        thumbnail_url: null,
        duration_sec: 8.5,
        trim_start_sec: 0.4,
        trim_end_sec: 7.9,
        pan_keyframes: [{ time_sec: 0, center_x_norm: 0.5 }],
        suggested_title: `Recovered Highlight #${s + 1} vs ${enemy}`,
        suggested_hashtags: "#leagueoflegends #recovered #shorts #jnrgames1",
        used_in_short: false,
        used_in_montage_id: null,
        is_recovered_from_short: true,
        preserve_original_audio: false,
        edit_template: "jnr_signature",
      };
    });
    mockStore.clips.unshift(...imported);
    return {
      source_path: src,
      detected_crop_y: 420,
      detected_crop_h: 1080,
      split_segments_count: segCount,
      imported_clips: imported,
    };
  });
  syncCounts();
  emitMockEvent("dashboard:updated", mockStore.dashboard);
  return structuredClone(results);
}

export async function pickMediaFiles(opts: {
  title: string;
  multiple?: boolean;
  extensions: string[];
  filterName: string;
}): Promise<string[]> {
  if (!isTauriRuntime()) {
    return [];
  }
  const selected = await openDialog({
    title: opts.title,
    multiple: Boolean(opts.multiple),
    filters: [{ name: opts.filterName, extensions: opts.extensions }],
  });
  if (!selected) return [];
  return Array.isArray(selected) ? selected : [selected];
}

export async function openPathInExplorer(path: string): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("open_in_file_manager", { path });
}

export async function importRawClips(paths: string[]): Promise<ClipRecord[]> {
  if (isTauriRuntime()) {
    return invoke<ClipRecord[]>("import_raw_clips", { paths });
  }
  await delay(320);
  const cleanPaths = paths.map((p) => p.trim()).filter(Boolean);
  const created: ClipRecord[] = cleanPaths.map((src, idx) => {
    const id = `clip-raw-${Date.now()}-${idx}`;
    const stem =
      src.split(/[/\\]/).pop()?.replace(/\.[^/.]+$/, "") ||
      `Imported Gameplay #${idx + 1}`;
    return {
      id,
      match_id: "IMPORTED_RAW",
      created_at: new Date().toISOString(),
      tags: [],
      enemy_champion: null,
      kill_streak: null,
      min_hp_pct: 100,
      raw_clip_path: src,
      rendered_short_path: null,
      rendered_media_url: null,
      raw_media_url: null,
      thumbnail_url: null,
      duration_sec: 14.0,
      trim_start_sec: 0,
      trim_end_sec: 14.0,
      pan_keyframes: [],
      suggested_title: stem,
      suggested_hashtags: "#LeagueOfLegends #Jhin #LoLShorts",
      used_in_short: false,
      used_in_montage_id: null,
      is_recovered_from_short: false,
      preserve_original_audio: true,
      edit_template: "jnr_signature",
    };
  });
  if (created.length > 0) {
    mockStore.clips.unshift(...created);
    syncCounts();
    emitMockEvent("clip:created", created[0]);
    emitMockEvent("dashboard:updated", mockStore.dashboard);
  }
  return structuredClone(created);
}

export async function setClipThumbnail(
  clipId: string,
  imagePath: string
): Promise<ClipRecord> {
  if (isTauriRuntime()) {
    return invoke<ClipRecord>("set_clip_thumbnail", { clipId, imagePath });
  }
  await delay(160);
  const target = mockStore.clips.find((c) => c.id === clipId);
  if (!target) {
    throw new Error(`Clip ${clipId} not found`);
  }
  target.thumbnail_url = imagePath || target.thumbnail_url;
  emitMockEvent("clip:updated", target);
  return structuredClone(target);
}

export async function deleteClip(clipId: string): Promise<void> {
  if (isTauriRuntime()) {
    await invoke("delete_clip", { clipId });
    return;
  }
  await delay(140);
  mockStore.clips = mockStore.clips.filter((c) => c.id !== clipId);
  syncCounts();
  emitMockEvent("clip:deleted", clipId);
  emitMockEvent("dashboard:updated", mockStore.dashboard);
}

export async function deleteMontage(montageId: string): Promise<void> {
  if (isTauriRuntime()) {
    await invoke("delete_montage", { montageId });
    return;
  }
  await delay(140);
  mockStore.montages = mockStore.montages.filter((m) => m.id !== montageId);
  syncCounts();
  emitMockEvent("dashboard:updated", mockStore.dashboard);
}

export async function importYoutubeShort(
  url: string,
  splitMontageCuts: boolean
): Promise<RecoveredShortImportResult[]> {
  if (isTauriRuntime()) {
    const res = await invoke<
      RecoveredShortImportResult[] | RecoveredShortImportResult
    >("import_youtube_short", { url, splitMontageCuts });
    return Array.isArray(res) ? res : [res];
  }
  await delay(520);
  const cleanUrl = url.trim();
  const segCount = splitMontageCuts ? 2 : 1;
  const champs = ["Vayne", "Zeri", "Lee Sin", "Orianna"];
  const imported: ClipRecord[] = Array.from({ length: segCount }, (_, s) => {
    const id = `clip-yt-${Date.now()}-${s}`;
    const enemy = champs[s % champs.length];
    return {
      id,
      match_id: "YT_SHORT_IMPORT",
      created_at: new Date().toISOString(),
      tags: ["recovered", "curtain_call"],
      enemy_champion: enemy,
      kill_streak: s === 0 ? 2 : 1,
      min_hp_pct: 36 + s * 18,
      raw_clip_path: cleanUrl,
      rendered_short_path: `${mockStore.dashboard.settings.library_dir}/recovered/${id}.mp4`,
      rendered_media_url: null,
      raw_media_url: null,
      thumbnail_url: null,
      duration_sec: 7.6,
      trim_start_sec: 0.2,
      trim_end_sec: 7.2,
      pan_keyframes: [{ time_sec: 0, center_x_norm: 0.5 }],
      suggested_title: `Imported Short Cut #${s + 1} vs ${enemy}`,
      suggested_hashtags: "#leagueoflegends #shorts #recovered #jnrgames1",
      used_in_short: false,
      used_in_montage_id: null,
      is_recovered_from_short: true,
      preserve_original_audio: false,
      edit_template: "jnr_signature",
    };
  });
  mockStore.clips.unshift(...imported);
  syncCounts();
  emitMockEvent("dashboard:updated", mockStore.dashboard);
  return structuredClone([
    {
      source_path: cleanUrl,
      detected_crop_y: 420,
      detected_crop_h: 1080,
      split_segments_count: segCount,
      imported_clips: imported,
    },
  ]);
}

export async function runDemoRecoverEditedMontage(): Promise<
  RecoveredShortImportResult[]
> {
  if (isTauriRuntime()) {
    const res = await invoke<
      RecoveredShortImportResult[] | RecoveredShortImportResult
    >("run_demo_recover_edited_montage");
    return Array.isArray(res) ? res : [res];
  }
  await delay(480);
  const enemies = ["Jinx", "Zeri", "Vayne", "Caitlyn"];
  const imported: ClipRecord[] = enemies.map((enemy, idx) => ({
    id: `clip-demo-rec-${Date.now()}-${idx}`,
    match_id: "DEMO_EDITED_MONTAGE_08",
    created_at: new Date().toISOString(),
    tags: ["recovered", "curtain_call"],
    enemy_champion: enemy,
    kill_streak: idx === 3 ? 4 : 1,
    min_hp_pct: 28 + idx * 14,
    raw_clip_path: `/Users/milos-dev/Movies/Clipper/samples/edited_montage_part8.mp4`,
    rendered_short_path: `/Users/milos-dev/Movies/Clipper/recovered/demo_seg_${idx + 1}.mp4`,
    rendered_media_url: null,
    raw_media_url: null,
    thumbnail_url: null,
    duration_sec: 7.4,
    trim_start_sec: 0.2,
    trim_end_sec: 7.0,
    pan_keyframes: [{ time_sec: 0, center_x_norm: 0.5 }],
    suggested_title: `Recovered Segment ${idx + 1}: Highlight vs ${enemy}`,
    suggested_hashtags: "#leagueoflegends #shorts #recovered #jnrgames1",
    used_in_short: false,
    used_in_montage_id: null,
    is_recovered_from_short: true,
    preserve_original_audio: false,
    edit_template: "jnr_signature",
  }));
  mockStore.clips.unshift(...imported);
  syncCounts();
  emitMockEvent("dashboard:updated", mockStore.dashboard);
  return structuredClone([
    {
      source_path: "samples/edited_montage_part8.mp4",
      detected_crop_y: 416,
      detected_crop_h: 1088,
      split_segments_count: imported.length,
      imported_clips: imported,
    },
  ]);
}

export async function buildSniperMontage(
  request: MontageRequest
): Promise<MontageRecord> {
  if (isTauriRuntime()) {
    return invoke<MontageRecord>("build_sniper_montage", { request });
  }
  await delay(550);
  const selectedClips = request.clip_ids
    .map((id) => mockStore.clips.find((c) => c.id === id))
    .filter((c): c is ClipRecord => Boolean(c));

  const totalDuration = selectedClips.reduce(
    (sum, c) => sum + Math.max(1, c.trim_end_sec - c.trim_start_sec),
    0
  );

  const title =
    request.custom_title?.trim() ||
    `Best Plays in League! Part ${request.part_number}`;

  const record: MontageRecord = {
    id: `montage-part-${request.part_number}-${Date.now()}`,
    part_number: request.part_number,
    title,
    hashtags: "#leagueoflegends #shorts #montage #outplays #jnrgames1",
    clip_ids: [...request.clip_ids],
    music_track_id: request.music_track_id,
    output_path: `${mockStore.dashboard.settings.library_dir}/montages/montage_part_${request.part_number}.mp4`,
    media_url: null,
    duration_sec: Number(totalDuration.toFixed(1)),
    created_at: new Date().toISOString(),
  };

  for (const clip of selectedClips) {
    clip.used_in_short = true;
    clip.used_in_montage_id = record.id;
  }

  mockStore.montages.unshift(record);
  mockStore.dashboard.settings.next_sniper_part_number =
    Math.max(
      mockStore.dashboard.settings.next_sniper_part_number,
      request.part_number
    ) + 1;
  syncCounts();
  emitMockEvent("montage:rendered", record);
  return structuredClone(record);
}

export async function listMontages(): Promise<MontageRecord[]> {
  if (isTauriRuntime()) {
    return invoke<MontageRecord[]>("list_montages");
  }
  return structuredClone(mockStore.montages);
}

export async function listMusicTracks(): Promise<MusicTrack[]> {
  if (isTauriRuntime()) {
    return invoke<MusicTrack[]>("list_music_tracks");
  }
  return structuredClone(mockStore.musicTracks);
}

export async function addMusicTrack(
  name: string,
  filePath: string,
  category: string
): Promise<MusicTrack> {
  if (isTauriRuntime()) {
    return invoke<MusicTrack>("add_music_track", { name, filePath, category });
  }
  await delay(220);
  const track: MusicTrack = {
    id: `track-${Date.now()}`,
    name: name.trim(),
    file_path: filePath.trim(),
    media_url: null,
    category: category.trim() || "High Tempo",
    duration_sec: 92.0,
    beat_drop_offset_sec: 5.5,
  };
  mockStore.musicTracks.push(track);
  emitMockEvent("tracks:updated", track);
  return structuredClone(track);
}

export async function extractAudioFromSource(
  source: string,
  name: string,
  category: string
): Promise<MusicTrack> {
  if (isTauriRuntime()) {
    return invoke<MusicTrack>("extract_audio_from_source", {
      source,
      name,
      category,
    });
  }
  await delay(380);
  const cleanSource = source.trim();
  const baseName =
    name.trim() ||
    cleanSource.split(/[/\\]/).pop()?.replace(/\.[^/.]+$/, "") ||
    "Extracted Audio Track";
  const track: MusicTrack = {
    id: `jnr-track-ext-${Date.now()}`,
    name: baseName,
    file_path: `/Users/milos-dev/Movies/ClipperJhinLibrary/music/ext_${Date.now()}.mp3`,
    media_url: null,
    category: category.trim() || "Extracted",
    duration_sec: 28.4,
    beat_drop_offset_sec: 2.6,
  };
  mockStore.musicTracks.unshift(track);
  emitMockEvent("tracks:updated", track);
  return structuredClone(track);
}

export async function deleteMusicTrack(trackId: string): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("delete_music_track", { trackId });
  }
  await delay(140);
  mockStore.musicTracks = mockStore.musicTracks.filter((t) => t.id !== trackId);
  emitMockEvent("tracks:updated", trackId);
}

export async function updateSettings(
  settings: AppSettings
): Promise<AppSettings> {
  if (isTauriRuntime()) {
    return invoke<AppSettings>("update_settings", { settings });
  }
  await delay(200);
  mockStore.dashboard.settings = structuredClone(settings);
  mockStore.dashboard.overlay_url = `http://127.0.0.1:${settings.overlay_port}/overlay`;
  emitMockEvent("dashboard:updated", mockStore.dashboard);
  return structuredClone(mockStore.dashboard.settings);
}

export async function connectObs(): Promise<ObsStatus> {
  if (isTauriRuntime()) {
    return invoke<ObsStatus>("connect_obs");
  }
  await delay(300);
  mockStore.dashboard.overlay.obs_connected = true;
  mockStore.dashboard.overlay.obs_recording = true;
  emitMockEvent("overlay:updated", mockStore.dashboard.overlay);
  return {
    connected: true,
    obs_version: "31.0.1 (Preview)",
    websocket_version: "5.5.4",
    recording: true,
    current_scene: "League Gameplay — Ranked",
    message: `Connected to ws://${mockStore.dashboard.settings.obs_host}:${mockStore.dashboard.settings.obs_port}`,
  };
}

export async function injectObsOverlay(
  sceneName: string | null
): Promise<ObsStatus> {
  if (isTauriRuntime()) {
    return invoke<ObsStatus>("inject_obs_overlay", { sceneName });
  }
  await delay(280);
  mockStore.dashboard.overlay.obs_connected = true;
  const scene = sceneName?.trim() || "League Gameplay — Ranked";
  return {
    connected: true,
    obs_version: "31.0.1 (Preview)",
    websocket_version: "5.5.4",
    recording: mockStore.dashboard.overlay.obs_recording,
    current_scene: scene,
    message: `Injected Browser Source (${mockStore.dashboard.overlay_url}) into "${scene}"`,
  };
}

export async function setObsOverlayVisible(
  enabled: boolean
): Promise<ObsStatus> {
  if (isTauriRuntime()) {
    return invoke<ObsStatus>("set_obs_overlay_visible", { enabled });
  }
  await delay(180);
  mockStore.dashboard.overlay.obs_connected = true;
  return {
    connected: true,
    obs_version: "31.0.1 (Preview)",
    websocket_version: "5.5.4",
    recording: mockStore.dashboard.overlay.obs_recording,
    current_scene: "League Gameplay — Ranked",
    message: enabled
      ? "Overlay Browser Source enabled in OBS scene."
      : "Overlay Browser Source hidden in OBS scene.",
  };
}

export async function triggerTestOverlayAlert(
  kind: string,
  label: string,
  sublabel: string
): Promise<OverlayState> {
  if (isTauriRuntime()) {
    return invoke<OverlayState>("trigger_test_overlay_alert", {
      kind,
      label,
      sublabel,
    });
  }
  mockStore.dashboard.overlay.last_alert = {
    id: `alert-${Date.now()}`,
    kind,
    label,
    sublabel,
  };
  emitMockEvent("overlay:updated", mockStore.dashboard.overlay);
  return structuredClone(mockStore.dashboard.overlay);
}

export async function setOverlayPreviewMode(
  inActiveMatch: boolean,
  showMinimapCover: boolean,
  showHudPill?: boolean,
  showQueueReel?: boolean
): Promise<OverlayState> {
  if (isTauriRuntime()) {
    return invoke<OverlayState>("set_overlay_preview_mode", {
      inActiveMatch,
      showMinimapCover,
      showHudPill: showHudPill ?? null,
      showQueueReel: showQueueReel ?? null,
    });
  }
  mockStore.dashboard.overlay.in_active_match = inActiveMatch;
  mockStore.dashboard.overlay.show_minimap_cover = showMinimapCover;
  if (typeof showHudPill === "boolean") {
    mockStore.dashboard.overlay.show_hud_pill = showHudPill;
  }
  if (typeof showQueueReel === "boolean") {
    mockStore.dashboard.overlay.show_queue_reel = showQueueReel;
  }
  emitMockEvent("overlay:updated", mockStore.dashboard.overlay);
  return structuredClone(mockStore.dashboard.overlay);
}

export async function setOverlayTheme(
  theme: OverlaySkinTheme
): Promise<OverlayState> {
  if (isTauriRuntime()) {
    return invoke<OverlayState>("set_overlay_theme", { theme });
  }
  await delay(160);
  mockStore.dashboard.overlay.overlay_theme = theme;
  emitMockEvent("overlay:updated", mockStore.dashboard.overlay);
  return structuredClone(mockStore.dashboard.overlay);
}

export async function runDemoMatchSimulation(): Promise<DemoSimResult> {
  if (isTauriRuntime()) {
    return invoke<DemoSimResult>("run_demo_match_simulation");
  }
  emitMockEvent("simulation:progress", {
    stage: "Parsing match telemetry...",
    percent: 25,
  });
  await delay(220);
  emitMockEvent("simulation:progress", {
    stage: "Slicing 1/2...",
    percent: 55,
  });
  await delay(220);
  emitMockEvent("simulation:progress", {
    stage: "Reframing 9:16...",
    percent: 85,
  });
  await delay(220);

  const matchId = `NA1_SIM_${Math.floor(100000 + Math.random() * 899999)}`;
  const newClip: ClipRecord = {
    id: `clip-sim-${Date.now()}`,
    match_id: matchId,
    created_at: new Date().toISOString(),
    tags: ["curtain_call", "clutch_low_hp"],
    enemy_champion: "Draven",
    kill_streak: 4,
    min_hp_pct: 16,
    raw_clip_path: `${mockStore.dashboard.settings.library_dir}/raw/${matchId}_highlight.mp4`,
    rendered_short_path: `${mockStore.dashboard.settings.library_dir}/shorts/${matchId}_9x16.mp4`,
    rendered_media_url: null,
    raw_media_url: null,
    thumbnail_url: null,
    duration_sec: 15.2,
    trim_start_sec: 1.4,
    trim_end_sec: 13.8,
    pan_keyframes: [{ time_sec: 0, center_x_norm: 0.54 }],
    suggested_title: "16% HP Quadra Execute vs Draven (Simulated)",
    suggested_hashtags: "#leagueoflegends #quadrakill #shorts #jnrgames1",
    used_in_short: false,
    used_in_montage_id: null,
    is_recovered_from_short: false,
    preserve_original_audio: true,
    edit_template: "jnr_signature",
  };
  mockStore.clips.unshift(newClip);
  mockStore.dashboard.overlay.riot_connected = true;
  mockStore.dashboard.overlay.in_active_match = true;
  mockStore.dashboard.overlay.current_kills += 4;
  mockStore.dashboard.overlay.curtain_call_snipes_today += 1;
  mockStore.dashboard.overlay.session_wins += 1;
  mockStore.dashboard.overlay.last_alert = {
    id: `alert-sim-${Date.now()}`,
    kind: "four",
    label: "In carnage, I bloom.",
    sublabel: "Quartet Execution (Simulated)",
  };
  const flightPath = `${mockStore.dashboard.settings.library_dir}/flights/${matchId}.jsonl`;
  mockStore.dashboard.last_flight_log_path = flightPath;
  syncCounts();
  emitMockEvent("dashboard:updated", mockStore.dashboard);
  return structuredClone({
    match_id: matchId,
    clips: [newClip],
    flight_log_path: flightPath,
    used_real_obs: false,
  });
}

export async function replayFlightRecording(
  jsonlPath: string
): Promise<DemoSimResult> {
  if (isTauriRuntime()) {
    return invoke<DemoSimResult>("replay_flight_recording", { jsonlPath });
  }
  await delay(500);
  mockStore.dashboard.last_flight_log_path = jsonlPath;
  mockStore.dashboard.overlay.curtain_call_snipes_today += 1;
  mockStore.dashboard.overlay.last_alert = {
    id: `alert-replay-${Date.now()}`,
    kind: "replay",
    label: "FLIGHT REPLAY",
    sublabel: `Replayed ${jsonlPath.split(/[/\\]/).pop() ?? "session.jsonl"}`,
  };
  emitMockEvent("dashboard:updated", mockStore.dashboard);
  return {
    match_id: "REPLAY_JSONL",
    clips: [],
    flight_log_path: jsonlPath,
    used_real_obs: false,
  };
}

export async function listObsScenes(): Promise<string[]> {
  if (isTauriRuntime()) {
    return invoke<string[]>("list_obs_scenes");
  }
  await delay(140);
  return ["League Gameplay", "Client / Lobby", "Starting Soon", "BRB"];
}

export async function triggerSceneCut(
  targetMode: "to_game" | "to_lobby"
): Promise<OverlayState> {
  if (isTauriRuntime()) {
    return invoke<OverlayState>("trigger_scene_cut", { targetMode });
  }
  await delay(160);
  const overlay = mockStore.dashboard.overlay;
  if (targetMode === "to_game") {
    overlay.in_active_match = true;
    overlay.transition_stinger = {
      id: `stinger-${Date.now()}`,
      kind: "to_game",
      headline: "The stage is set.",
      subline: overlay.active_skin_name ?? "Performance Begins",
      theme: overlay.overlay_theme,
    };
  } else {
    overlay.in_active_match = false;
    overlay.transition_stinger = {
      id: `stinger-${Date.now()}`,
      kind: "to_lobby",
      headline: "Curtain call.",
      subline: overlay.last_played_skin_name ?? "Returning to Client",
      theme: overlay.last_played_skin_theme,
    };
  }
  emitMockEvent("overlay:updated", overlay);
  return structuredClone(overlay);
}

export async function prepareEditorProxy(
  clipId: string
): Promise<ProxyMediaResult> {
  if (isTauriRuntime()) {
    return invoke<ProxyMediaResult>("prepare_editor_proxy", { clipId });
  }
  await delay(140);
  const clip = mockStore.clips.find((c) => c.id === clipId);
  return {
    clip_id: clipId,
    proxy_url: clip?.rendered_media_url ?? clip?.raw_media_url ?? "",
    duration_sec: clip?.duration_sec ?? 12.0,
  };
}

export async function getAudioWaveform(
  trackId: string
): Promise<AudioWaveformPeaks> {
  if (isTauriRuntime()) {
    return invoke<AudioWaveformPeaks>("get_audio_waveform", { trackId });
  }
  await delay(90);
  const track = mockStore.musicTracks.find((t) => t.id === trackId);
  const duration = track?.duration_sec ?? 90.0;
  let seed = 0;
  for (let i = 0; i < trackId.length; i += 1) {
    seed = (seed * 31 + trackId.charCodeAt(i)) >>> 0;
  }
  const barCount = 96;
  const peaks: number[] = Array.from({ length: barCount }, (_, idx) => {
    const beat = idx % 8 === 0 ? 0.34 : idx % 4 === 0 ? 0.2 : 0.0;
    const wave =
      0.38 +
      0.28 * Math.abs(Math.sin((idx + (seed % 11)) * 0.43)) +
      0.14 * Math.abs(Math.cos((idx + (seed % 7)) * 0.91));
    return Number(Math.min(0.98, Math.max(0.12, wave + beat)).toFixed(2));
  });
  return {
    track_id: trackId,
    duration_sec: duration,
    peaks,
  };
}

export async function renderEditorProject(
  project: EditorProject
): Promise<EditorExportResult> {
  if (isTauriRuntime()) {
    return invoke<EditorExportResult>("render_editor_project", { project });
  }
  await delay(650);
  const totalDuration = project.segments.reduce(
    (sum, seg) =>
      sum + Math.max(0.25, (seg.out_sec - seg.in_sec) / Math.max(0.25, seg.speed)),
    0
  );
  const firstClip = project.segments[0]
    ? mockStore.clips.find((c) => c.id === project.segments[0].clip_id)
    : undefined;
  const slug =
    project.title
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || "studio_short";
  const outPath = `${mockStore.dashboard.settings.library_dir}/exports/${slug}_9x16.mp4`;
  const dur = Number(Math.max(0.5, totalDuration).toFixed(2));
  const title = project.title.trim() || "Untitled Short";
  const mediaUrl = firstClip?.rendered_media_url ?? firstClip?.raw_media_url ?? "";
  const exportedClip: ClipRecord = {
    id: `clip-ed-${Date.now()}`,
    match_id: "STUDIO_EDITOR",
    created_at: new Date().toISOString(),
    tags: [],
    enemy_champion: firstClip?.enemy_champion ?? null,
    kill_streak: null,
    min_hp_pct: 100,
    raw_clip_path: outPath,
    rendered_short_path: outPath,
    rendered_media_url: mediaUrl || null,
    raw_media_url: mediaUrl || null,
    thumbnail_url: firstClip?.thumbnail_url ?? null,
    duration_sec: dur,
    trim_start_sec: 0,
    trim_end_sec: dur,
    pan_keyframes: [],
    suggested_title: title,
    suggested_hashtags: "#LeagueOfLegends #Jhin #LoLShorts",
    used_in_short: false,
    used_in_montage_id: null,
    is_recovered_from_short: false,
    preserve_original_audio: project.game_audio_volume > 0.01,
    edit_template: "clean_vertical",
  };
  mockStore.clips.unshift(exportedClip);
  syncCounts();
  emitMockEvent("clip:created", exportedClip);

  const result: EditorExportResult = {
    output_path: outPath,
    media_url: mediaUrl,
    duration_sec: dur,
    width: 1080,
    height: 1920,
    title,
  };
  emitMockEvent("dashboard:updated", mockStore.dashboard);
  return result;
}

export async function exportClipCover(
  clipId: string,
  timeSec: number,
  aspect: "short_9x16" | "stream_16x9"
): Promise<CoverExportResult> {
  if (isTauriRuntime()) {
    return invoke<CoverExportResult>("export_clip_cover", {
      clipId,
      timeSec,
      aspect,
    });
  }
  await delay(240);
  const wide = aspect === "stream_16x9";
  return {
    output_path: `${mockStore.dashboard.settings.library_dir}/covers/cover_${clipId}_${aspect}.png`,
    media_url: "",
    width: wide ? 1920 : 1080,
    height: wide ? 1080 : 1920,
    aspect,
    time_sec: Number(Math.max(0, timeSec).toFixed(1)),
  };
}

export async function triggerInstantReplay(
  clipId?: string | null
): Promise<OverlayState> {
  if (isTauriRuntime()) {
    return invoke<OverlayState>("trigger_instant_replay", {
      clipId: clipId ?? null,
    });
  }
  await delay(120);
  const picked =
    (clipId ? mockStore.clips.find((c) => c.id === clipId) : undefined) ??
    mockStore.clips[0];
  if (!picked) {
    throw new Error("No highlight clip available for instant replay.");
  }
  mockStore.dashboard.overlay.instant_replay = {
    id: `replay-${Date.now()}`,
    clip_id: picked.id,
    video_url: picked.rendered_media_url ?? picked.raw_media_url ?? "",
    headline: picked.enemy_champion ? `vs ${picked.enemy_champion}` : "Highlight Replay",
    subline: picked.suggested_title,
    duration_sec: Math.max(4, picked.trim_end_sec - picked.trim_start_sec),
  };
  emitMockEvent("overlay:updated", mockStore.dashboard.overlay);
  return structuredClone(mockStore.dashboard.overlay);
}

export async function dismissInstantReplay(): Promise<OverlayState> {
  if (isTauriRuntime()) {
    return invoke<OverlayState>("dismiss_instant_replay");
  }
  await delay(80);
  mockStore.dashboard.overlay.instant_replay = null;
  emitMockEvent("overlay:updated", mockStore.dashboard.overlay);
  return structuredClone(mockStore.dashboard.overlay);
}

function formatYtTimeMock(offsetSec: number): string {
  const total = Math.max(0, Math.round(offsetSec));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
}

export async function generateStreamChapters(
  flightLogPath?: string | null,
  vodOffsetSec?: number | null
): Promise<StreamChaptersResult> {
  if (isTauriRuntime()) {
    return invoke<StreamChaptersResult>("generate_stream_chapters", {
      flightLogPath: flightLogPath ?? null,
      vodOffsetSec: vodOffsetSec ?? null,
    });
  }
  await delay(140);
  const baseOffset = Math.max(0, vodOffsetSec ?? 0);
  const skinName =
    mockStore.dashboard.overlay.active_skin_name ??
    mockStore.dashboard.settings.last_played_skin_name ??
    "High Noon Jhin";
  const chapters: StreamChapter[] = [];
  if (baseOffset >= 10) {
    chapters.push({
      offset_sec: 0,
      timestamp_label: formatYtTimeMock(0),
      title: "Stream Start — Lobby",
      kind: "lobby",
    });
  }
  const gameStart = baseOffset >= 10 ? baseOffset : 0;
  chapters.push({
    offset_sec: gameStart,
    timestamp_label: formatYtTimeMock(gameStart),
    title: `Game 1 — ${skinName}`,
    kind: "match_start",
  });
  let cursor = baseOffset + 195;
  const sampleClips = mockStore.clips.slice(0, 4);
  for (const clip of sampleClips) {
    const enemy = clip.enemy_champion || "Enemy";
    const title = clip.tags.includes("curtain_call")
      ? `4th-Shot Curtain Call vs ${enemy}`
      : clip.tags.includes("clutch_low_hp")
        ? `Low-HP Clutch vs ${enemy}`
        : `1v1 Outplay vs ${enemy}`;
    chapters.push({
      offset_sec: cursor,
      timestamp_label: formatYtTimeMock(cursor),
      title,
      kind: "highlight",
    });
    cursor += 165;
  }
  chapters.push({
    offset_sec: cursor + 90,
    timestamp_label: formatYtTimeMock(cursor + 90),
    title: "Game 1 — Victory",
    kind: "match_end",
  });
  const youtubeText = chapters
    .map((c) => `${c.timestamp_label} ${c.title}`)
    .join("\n");
  return {
    source_flight_log:
      flightLogPath?.trim() ||
      mockStore.dashboard.last_flight_log_path ||
      `${mockStore.dashboard.settings.library_dir}/flights/live_latest.jsonl`,
    output_path: `${mockStore.dashboard.settings.library_dir}/chapters/latest_stream_chapters.txt`,
    chapters,
    youtube_text: youtubeText,
    total_matches: 1,
    total_highlights: sampleClips.length,
  };
}

export async function subscribeToStudioEvents(
  onUpdate: (eventName: string, payload: unknown) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    mockStore.listeners.add(onUpdate);
    return () => {
      mockStore.listeners.delete(onUpdate);
    };
  }

  const eventNames = [
    "dashboard:updated",
    "overlay:updated",
    "clip:created",
    "clip:updated",
    "montage:rendered",
    "tracks:updated",
    "simulation:progress",
  ];
  const unlisteners = await Promise.all(
    eventNames.map((name) =>
      listen(name, (event) => {
        onUpdate(name, event.payload);
      })
    )
  );
  return () => {
    for (const unlisten of unlisteners) {
      unlisten();
    }
  };
}
