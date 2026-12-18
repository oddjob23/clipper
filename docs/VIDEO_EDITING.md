# Clipper Video Editing Guide & Feature Audit

This document covers every video editing feature implemented in **Clipper**, step-by-step instructions on how to use each one, and an engineering gap analysis comparing the current editor against full-featured Shorts editors such as CapCut.

---

## 1. Editing Workflows Overview

Clipper splits video creation into five focused workspaces so `@jnrgames1` can go from raw gameplay (or recovered Shorts) to finished 9:16 YouTube Shorts without touching an external NLE:

1. **Clips (Quick Render & Publishing)** — Fast 1-clip trimming, style presets, beat-drop sync, cover PNG export, YouTube UI framing check, Short recovery, and metadata packaging.
2. **Editor (Studio Multi-Track NLE)** — Multi-segment magnetic timeline (`V1` / `A1` / `T1`), low-CPU `360p` proxies, speed scaling, per-segment Impact FX, horizontal pan framing, timed caption hooks, undo/redo, and single-pass `1080×1920 @ 60fps` FFmpeg export.
3. **Montages (4-Slot Builder)** — Sequence up to 4 clips into one rapid-cut `1080×1920` Short with auto-incrementing `Part #` naming and music sync.
4. **Audio (Shared Track Library)** — Extract loudness-normalized MP3s with beat-drop detection from YouTube Shorts or local `.mp4` files, or import local `.mp3` / `.wav` files.
5. **Settings (Default Mix & OBS Multi-Track Routing)** — Set default Game SFX / Music balance, OBS Game Audio Track (`Track 1`–`Track 4`), and top watermark preference.

---

## 2. Implemented Editing Features & How to Use Each One

### 2.1 Clips Tab — Quick Render (`ClipVaultView.tsx`)

#### Short / Raw Preview & `YouTube UI` Overlay Guide
- **What it does:** Switches between the rendered `9:16 Short` (`1080×1920`) and `16:9 Raw` source inside the centered phone frame, and toggles a translucent **YouTube UI** mockup (bottom channel handle/title + right-side Like/Comment/Share icons) over the preview so important gameplay action isn't covered by YouTube Shorts UI chrome.
- **How to use:** Click `Short` or `Raw` above the phone preview, and toggle **`YouTube UI`** on/off.

#### Start / End Trim Sliders & Precision Nudges
- **What it does:** Trims the active clip in `0.1s` slider increments (`0.5s` minimum clip span) with `-` / `+` buttons that nudge either boundary by `0.5s`.
- **How to use:** Drag **`Start`** / **`End`** sliders or click `-` / `+` below the phone preview, then click **`Render Short`** to re-render the clip.

#### One-Click Style Templates
All templates render `1080×1920 @ 60fps` with action-tracking horizontal panning (`pan_keyframes` or centered default) and automatic hardware encoder selection when available:
- **`JNR Signature`** — `84%` height crop over a darkened `24`-radius Gaussian-blurred vertical backdrop (`contrast=1.06`, `saturation=1.12`).
- **`Curtain Call Punch`** — Tight `72%` sniper crop over blurred backdrop with vignette (`vignette=PI/6`, `contrast=1.09`, `saturation=1.16`).
- **`Clutch Slow-Mo`** — Blurred backdrop + vignette (`vignette=PI/5`) and automatic **`0.78×` slow-motion climax** on the final `1.3s` (with matched `atempo=0.78` pitch-preserving audio slow-down) when effective duration is at least `3.2s`.
- **`Clean 9:16`** — Full-bleed edge-to-edge `9:16` vertical crop without blurred bars (`contrast=1.05`, `saturation=1.10`).
- **How to use:** Pick any of the 4 style pills under the trim sliders, then click **`Render Short`**.

#### Audio Track Picker & `Snap Drop` Beat-Drop Sync
- **What it does:** Mixes any track from your Audio Library into the Short (`afade` fade-in/fade-out + `amix` with game audio) or keeps original clip audio (`Keep Original Audio`). **`Snap Drop`** computes the song seek offset so the track's `beat_drop_offset_sec` lands at the paused preview timestamp (or `65%` climax when untouched).
- **How to use:** Choose a track in **`Audio Track`**, scrub/pause the preview video at your kill frame (optional), click **`Snap Drop`** (offset badge updates, e.g., `+2.4s`), then click **`Render Short`**.

#### Cover / Thumbnail PNG Export (`Save 9:16 Cover` / `Save 16:9 Cover`)
- **What it does:** Exports a crisp still frame at the current preview timestamp (or `65%` climax) into `<library_dir>/covers/` as a full-res PNG (`1080×1920` blurred-backdrop Short cover with optional `@JNRGAMES1` top badge when in Short mode, or `1920×1080` enhanced stream thumbnail when in Raw mode).
- **How to use:** Pause the preview on your best frame and click **`Save 9:16 Cover`** (or **`Save 16:9 Cover`** when viewing `Raw`) right beneath the phone preview.

#### Short Import & Montage Auto-Split Recovery
- **What it does:** Imports existing edited YouTube Shorts (`yt-dlp` URL) or local `.mp4` paths, detects vertical crop bounds, and can automatically split multi-clip montages into individual clip records tagged `Recovered`.
- **How to use:** Click **`Import`** in the filter bar (or `Import Short` in the top bar), paste a YouTube Short URL or local `.mp4` path(s), keep **`Split montage cuts automatically`** checked for compilations, and submit.

#### Publish Metadata & `Open in Editor` / `Replay on Stream`
- **What it does:** Edit Shorts Title, Opponent Champion, and Play Tags (`Ult / Sniper`, `1v1 Solo`, `Low-HP Clutch`, `Multikill`, `Objective Steal`), 1-click **`Copy`** title + hashtags, trigger **`Replay on Stream`** onto the OBS Instant Replay PiP overlay, or launch multi-segment editing via **`Open in Editor`**.

---

### 2.2 Editor Tab — Studio Multi-Track Timeline (`StudioEditorView.tsx` & `editor.rs`)

#### Low-CPU `360p` Proxy Editing + Single-Pass Full-Res Export
- **What it does:** Generates cached silent `360p @ 30fps` H.264 scrubbing proxies (`libx264 -preset ultrafast -crf 28`) so weak CPUs scrub smoothly, while **`Export 9:16 Short`** runs a single-pass FFmpeg filter graph directly against the original full-res source files at **`1080×1920 @ 60fps`** (`192 kbps` stereo AAC `+faststart`).
- **How to use:** Leave **`Low-CPU 360p Proxy`** enabled while editing; toggle it off anytime to inspect full-resolution frames in the stage.

#### 3-Track Magnetic Timeline (`V1`, `A1`, `T1`)
- **`V1` (Video Segments):** Magnetic, gapless sequence of trimmed video segments (`0.25s` minimum segment length).
  - Append clips via **`+ Add Clip from Vault…`**.
  - Move playhead inside a segment and click **`Split (B)`** (or press `B`) to slice cleanly at `playheadSec`.
  - Reorder segments with **`←`** / **`→`**, or remove a segment (`Delete` / `Backspace` or Trash button when > 1 segment exists).
- **`A1` (Background Music Waveform):** Computes normalized `4 kHz` mono PCM peaks rendered as an inline SVG bar waveform aligned to **`Music Start Offset`**.
- **`T1` (Timed Text Hooks):** Displays clickable cyan-bordered pill blocks positioned linearly along the timeline; click any pill to jump to its start time and open **`Text Hooks`**.
- **Timeline Controls:** Click or pointer-drag the ruler/track area to scrub, toggle **`1×` / `2×`** horizontal zoom, nudge playback with **`-0.5s` / `+0.5s`**, and undo/redo up to **50 history states** (`Undo` / `Redo`, coalescing continuous slider drags into a single step).

#### `Clip` Inspector (Per-Segment Properties & Global Framing)
- **Playback Speed:** `0.5×`, `0.75×`, `1.0×`, `1.25×`, `1.5×`, `2.0×` — applies both `setpts=PTS/speed` video retiming and `atempo` audio pitch preservation (`[0.5..=2.0]`).
- **Impact FX (Live Stage Preview + Export Rendered):**
  - `None` — clean contrast/saturation punch (`contrast=1.05`, `saturation=1.10`).
  - `Flash Cut` — bright `0.16s` white entry flash fade (`fade=t=in:st=0:d=0.16:color=white`).
  - `Zoom Punch` — tighter `72%` vertical crop + subtle vignette (`vignette=PI/6`, `contrast=1.09`, `saturation=1.16`).
  - `Shake Impact` — procedural camera impact shake (`10*sin(t*44)`, `6*cos(t*38)` over `1120px` overscan crop).
  - `Vignette` — dramatic framing (`vignette=PI/5`).
- **Pan X Framing (`25%`–`75%`):** Slides the horizontal crop window left or right across `16:9` gameplay to keep Jhin / targets centered.
- **In Trim / Out Trim:** Fine-tune source in/out bounds in `0.05s` steps.
- **Aspect Framing:** **`Blur Backdrop`** (`84%` crop over `boxblur=20:2` background) vs **`Full-Bleed 9:16`**.
- **Top Watermark (`@jnrgames1`):** Toggles the top (`y = 72px`) handle badge overlay.

#### `Audio` Inspector & Undoable `Snap Drop`
- **Background Music Track:** Select any track from Audio Library (`-stream_loop -1` loops seamlessly if shorter than timeline).
- **Music Start Offset + `Snap Drop`:** Scrub offset in `0.2s` steps or park the playhead on your climax cut and click **`Snap Drop`** to compute `dropSec - playheadSec` (committed to undo history).
- **Mix Levels & Ending Fade:** Independent **`Game SFX %`** and **`Music %`** sliders (`0%–100%`), plus **`Fade Out Ending`** (`0.2s` fade-in + `1.2s` fade-out envelope).

#### `Text Hooks` Inspector
- **1-Click Jhin Quote Presets:** `In carnage, I bloom.`, `The stage is set.`, `Art requires cruelty.` — inserts a `2.2s` caption starting at the current `playheadSec`.
- **Custom Timed Captions:** Set caption text (rendered uppercase, max 36 characters via pure-Rust RGBA rounded pill PNG — works on Windows without `libfreetype`/`drawtext`), **`Start s`**, **`End s`**, and vertical placement (**`Top`** `y=230`, **`Center`** `y=890`, **`Bottom`** `y=1430`).
- **Inline Edit / Delete:** Update text, timestamps, or placement on any existing caption in **`Timed Captions`**, or delete it.

#### Editor Transport & Cover Export
- **`Save Cover`:** Exports a `1080×1920` PNG at the exact segment-local frame under `playheadSec` (accounting for segment `in_sec` and `speed`) directly from the full-res source video.
- **`YouTube UI`:** Toggles the translucent Shorts UI chrome overlay in the `9:16` stage preview.

---

### 2.3 Montages Tab (`SniperChamberView.tsx`)
- **4-Slot Storyboard:** Stage clips into **Slot 1 (Hook Opener)**, **Slot 2 (Momentum Cut)**, **Slot 3 (Setup / Outplay)**, and **Slot 4 (Climax Finisher)**.
- **Auto-Fill & Reordering:** Click **`Auto-Fill 4 Clips`** to populate unused clips automatically, reorder slots with `←` / `→`, set `Part #`, **`Custom Title`**, **`Music Track`**, and click **`Render Montage`** to compile all slots into one Short and increment `next_sniper_part_number`.

---

### 2.4 Audio Tab (`AudioLibraryView.tsx`) & Settings Multi-Track (`SettingsView.tsx`)
- **Extract from Short / URL or MP4:** Strips, normalizes (`MP3`), and auto-detects `beat_drop_offset_sec` from any YouTube Short URL or local video so the audio is reusable across **Clips**, **Editor**, and **Montages**. **`Use in Editor`** loads a track directly onto `A1`.
- **OBS Game Audio Track (`Track 1`–`Track 4`):** In **Settings → Default Audio Balance**, choosing `Track 2 — Clean Game Audio Only` routes OBS multi-track recordings (`-map 0:a:{idx}`) so background Discord/Spotify on Track 1 never pollutes Shorts, automatically falling back to stream `0` on single-track clips.

---

### 2.5 Studio Editor Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Space` | Play / Pause timeline preview |
| `B` | Split active `V1` segment at playhead |
| `Delete` / `Backspace` | Delete active `V1` segment (when > 1 segment) |
| `Ctrl+Z` / `Cmd+Z` | Undo last edit (50-step stack) |
| `Ctrl+Shift+Z` / `Cmd+Shift+Z` or `Ctrl/Cmd+Y` | Redo |

---

## 3. Gap Analysis: What's Missing From Video Editing Features

Comparing Clipper's current editor (`StudioEditorView.tsx`, `editor.rs`, `renderer.rs`) against CapCut / dedicated desktop Shorts editors reveals the following missing capabilities, grouped by creator impact.

### 3.1 High-Impact Gaps (Biggest Workflow / Quality Limits)

1. **No Synchronized Audio During Studio Editor Preview**
   - *Current state:* The `360p` edit proxy is generated with `-an` (silent), and clicking Play runs an `rAF` clock synced only to the `<video>` element. `A1` background music and game SFX mix levels (`Game SFX %`, `Music %`, `Music Start Offset`, `Snap Drop`) are **not audible during preview** — you only hear the final mix after running `Export 9:16 Short`.
   - *Missing:* Dual Web Audio / `<audio>` playback synchronized to `playheadSec`, `music_offset_sec`, segment `speed`, and live volume sliders.

2. **No Video Transitions Between `V1` Segments**
   - *Current state:* Segments are hard-cut concatenated via FFmpeg `concat=n=k:v=1:a=1`.
   - *Missing:* CapCut-style clip-to-clip transitions (`xfade` cross-dissolve, whip-pan/slide, glitch wipe, white flash bridge, zoom-through) with configurable duration (`0.15s–0.4s`).

3. **Bitmap-Only Captions (No Fonts, Styling, Animation, or Auto-Captions)**
   - *Current state:* `render_caption_png` draws a fixed `5×7` pixel uppercase bitmap font capped at 36 ASCII characters (`A-Z`, `0-9`, limited punctuation) inside a single dark Obsidian pill style.
   - *Missing:*
     - TrueType / `.ttf` bold display fonts, lowercase characters, multi-line wrapping, custom colors, thick black outlines/glows, and highlight color per word.
     - Word-by-word pop / bounce / karaoke captions timed to speech or Jhin voice lines.
     - Offline Whisper / speech-to-text auto-captioning.

4. **No Direct Mouse Manipulation on Timeline Tracks**
   - *Current state:* Trim (`In`/`Out`), reorder (`←`/`→`), and caption timing (`Start s`/`End s` number inputs) are controlled exclusively via Inspector forms.
   - *Missing:* Dragging left/right edges of `V1` blocks to trim directly on the timeline, dragging `V1` clips horizontally to reorder/swap, and dragging `T1` caption pills to reposition or resize duration.

5. **No Persistent Editor Project Saves / Drafts**
   - *Current state:* `EditorProject` state lives only in React memory (`useState` history). Switching tabs keeps state during one session, but restarting the app or clicking `Open in Editor` on another clip wipes the unsaved timeline (`seedClipRequest` replaces `segments` & clears `captions`).
   - *Missing:* SQLite/JSON project autosave & draft list (`editor_projects` table) so multi-clip edits can be reopened later.

6. **No Visual Beat Markers or Delayed Music Start (`adelay`)**
   - *Current state:* `MusicTrack.beat_drop_offset_sec` exists in metadata and `Snap Drop` calculates an offset, but the `A1` SVG waveform shows no beat markers or drop pin. Also, if `playheadSec > beat_drop_offset_sec` (e.g., placing a drop at `6.0s` using a song whose drop is at `2.5s`), `-ss` cannot go negative, so delaying music entry after timeline `0.0s` isn't supported yet.
   - *Missing:* Vertical beat-drop marker line on `A1`, multi-beat snapping grid, and FFmpeg `adelay` support when music starts mid-timeline.

---

### 3.2 Medium-Impact Gaps (Creative Control & Versatility)

7. **No Keyframed Motion / Vertical Framing (`Pan Y` & Scale Ramps)**
   - *Current state:* Each segment has one static `pan_x_norm` value (`0.25–0.75`), no vertical offset control, and no smooth start→end zoom/pan keyframes inside `StudioEditorView` (even though `ClipRecord` supports `pan_keyframes`).
   - *Missing:* Keyframe diamond pins on the timeline for smooth Ken Burns zoom-in, target tracking (`Pan X` + `Pan Y`), and scale curves.

8. **No Dedicated Sound Effects (`A2` SFX Track) or Auto-Ducking**
   - *Current state:* Only `V1` embedded game audio + one `A1` looping music track exist.
   - *Missing:* An `A2` SFX track for placing hitmarkers, whooshes, bass risers, or voice lines at specific timestamps, plus automatic sidechain/ducking (`sidechaincompress`) when a vocal clip or quote plays.

9. **No Smooth Speed Curves (Time Remapping)**
   - *Current state:* Speed is uniform per segment (`0.5×`–`2×`); ramping requires manually splitting a clip into multiple segments.
   - *Missing:* CapCut-style speed curve presets ("Hero Beat", "Bullet Time", "Flash Out") that ramp smoothly from `1× → 3× → 0.4× → 1×`.

10. **No Manual Color Grading Controls or `.cube` LUT Support**
    - *Current state:* Color adjustments are hardcoded per `fx` variant (`eq=contrast=1.06:saturation=1.12`).
    - *Missing:* Per-segment Exposure, Contrast, Saturation, Highlights/Shadows, Sharpen sliders, and `.cube` LUT presets matched to Jhin skins (High Noon warm sepia, Dark Cosmic violet, Blood Moon crimson).

11. **No Picture-in-Picture / Sticker / Facecam Overlay Track (`V2`)**
    - *Current state:* Only captions (`T1`) and watermark sit above `V1`.
    - *Missing:* A `V2` visual overlay track for positioning a webcam box (`top`/`circle` mask), PNG stickers, kill-counter badges, or end-screen follow cards.

12. **No Multi-Format Export Options in Studio Editor**
    - *Current state:* `StudioEditorEngine::render_editor_project` always outputs `1080×1920 @ 60fps` vertical MP4.
    - *Missing:* Export aspect/resolution picker (`1080×1920` Vertical Short, `1920×1080` Horizontal Highlight, `1080×1350` 4:5 Feed), FPS toggle (`30` vs `60`), and quality preset (Draft / Balanced / High).

13. **Timeline Precision & Keyboard Navigation Gaps**
    - *Current state:* Timeline zoom tops out at `2×`, nudge buttons jump by `0.5s`, and arrow keys don't step frames.
    - *Missing:* `←` / `→` frame-stepping (`±0.033s` or `±0.1s`), `J`/`K`/`L` shuttle playback, `4×`/`8×` zoom for long clips, and timeline snap-to-grid/snap-to-playhead toggles.

---

### 3.3 Recommended Priority Order to Build Next

If keeping the **5-minute editing workflow on modest Windows hardware** as the main goal:
1. **Synced Audio Preview in Studio Editor** (hear music + `Snap Drop` + game SFX before rendering).
2. **TrueType Fonts & Styled/Animated Captions** (replace the 5×7 bitmap cap pill with crisp `.ttf` outlines/word pops via FFmpeg `ass`/`subtitles` or `ab-glyph` in Rust).
3. **Auto-Saved Studio Project Drafts + Beat-Drop Waveform Pin** (never lose edits; see exact beat drops visually + `adelay` when drop < playhead).
4. **`V1` Segment Transitions (`xfade` Whip / Flash / Dissolve)** & **`A2` Hit/Whoosh SFX Layer**.
5. **`V2` Webcam PiP + Color/LUT Presets** (instant skin-matched visual polish and webcam-top Shorts formatting).
