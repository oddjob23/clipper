# Clipper — Jhin Studio & OBS Companion (`@jnrgames1`)

A native **Rust + Tauri v2** desktop companion built for **League of Legends** Jhin YouTube Shorts & live streaming workflows — developed and verified on macOS, packaged for **Windows x64** with bundled `ffmpeg.exe` & `ffprobe.exe` (zero manual installs required).

---

## Architecture & Capabilities

| Crate / Directory | Responsibility |
| :--- | :--- |
| `crates/jnr-types` | Shared Rust DTOs (`ClipRecord`, `CandidateEvent`, `OverlayState`, `OverlaySkinTheme`, `AppSettings`, `EditorProject`, `RecoveredShortImportResult`), mirrored in `src/types/contracts.ts`. |
| `crates/jnr-riot` | Polls League's local Live Client Data API (`https://127.0.0.1:2999/liveclientdata/allgamedata`, zero login/cost), detects kills/multikills and `<20%` low-HP clutch duels, maps **all 14 Jhin Data Dragon skins** to overlay themes, records `.jsonl` Flight Recorder files, and includes a self-signed TLS `RiotSimulator`. |
| `crates/jnr-obs` | `obs-websocket` v5 controller (`obws 0.15`): `StartRecord`/`StopRecord`, `CreateRecordChapter`, `obs-source-record` vendor support, 1-click Browser Source injection, OBS scene enumeration & `trigger_scene_cut` switching, Windows NTFS file-unlock polling, and `MockObsServer`. |
| `crates/jnr-media` | Cross-platform `ffmpeg`/`ffprobe` sidecar (`CREATE_NO_WINDOW` on Windows, auto-selecting `h264_nvenc` / `h264_amf` / `h264_qsv` / `h264_videotoolbox` / `libx264`), pure-Rust RGB vision for Curtain Call (`R`) & pan tracking, 4 Shorts templates, **Low-CPU Studio Editor Engine** (`360p` ultrafast edit proxies, `4kHz` PCM waveform peaks, pure-Rust PNG captions, GPU EDL export), **Edited-Short Recovery** (`EditedShortExtractor`), and synthetic match generators. |
| `crates/jnr-storage` | Bundled SQLite library (`rusqlite`) + local Axum (`127.0.0.1:3844`) transparent OBS Browser Source `/overlay`, WebSocket `/ws`, 16 embedded Nano Banana skin theme PNG assets (`/overlay-assets/themes/*.png`), `#scene-stinger` skin curtain wipe, and HTTP `206 Partial Content` `/media/*` range server. |
| `src/` & `src-tauri/` | React 19 + TypeScript + Tailwind v4 UI (`DESIGN.md` Linear theme) across **5 workspace views**: **Clips**, **Editor**, **Montages**, **OBS & Overlays**, and **Audio & Settings**, orchestrated by `StudioCoordinator`. |

---

## Core Features

- **5 Studio Tabs:**
  - **Clips (`ClipVaultView`):** Filter captured/recovered plays (`Multi`, `Clutch`, `Ult`, `1v1`, `Clean`), edit champion/title/template metadata, render 9:16 Shorts (`BlurBackdrop` / `FullBleed`), **Recover From Edited Shorts**, or click **Open in Editor**.
  - **Editor (`StudioEditorView`):** Native multi-track magnetic timeline designed for modest PCs (`360p @ 30fps` edit proxies, `4kHz` mono PCM audio waveform, trim `I`/`O`, split `S`, duplicate `D`, `0.5x`–`2x` speed, `Pan X`, Flash Cut / Zoom Punch / Shake Impact / Vignette FX, timed PNG captions, `@jnrgames1` toggle, Undo/Redo, and single-pass GPU FFmpeg export).
  - **Montages (`SniperChamberView`):** Curate 4-act highlight reels synced to phonk/trap audio beats.
  - **OBS & Overlays (`ObsOverlaysView`):** Live OBS WebSocket telemetry, 1-click Browser Source injection, **9 Nano Banana Skin Themes** (`Default`, `High Noon`, `Dark Cosmic`, `Blood Moon`, `PROJECT`, `Shan Hai Scrolls`, `Empyrean`, `Soul Fighter`, `Mythmaker`), **OBS Scene Cuts & Last-Skin Stinger** (auto-switch `Game` <-> `Client/Lobby` scenes + full-screen skin curtain wipe in the last played skin), and authentic Jhin voice-line alerts.
  - **Audio & Settings (`AudioSettingsView`):** Background music library, target output directory, and Riot/OBS connection settings.

---

## Windows Friend Setup Guide

1. **Install Clipper:** Download `Clipper_x.x.x_x64-setup.exe` (NSIS installer) from GitHub Actions artifacts (`clipper-windows-x64-bundle`) or Releases and run it. `ffmpeg.exe` and `ffprobe.exe` are bundled automatically inside `<install_dir>\bin\`.
2. **Enable OBS WebSocket Server:**
   - Open OBS Studio -> **Tools -> WebSocket Server Settings**.
   - Check **Enable WebSocket server** on port **`4455`** (set or clear password to match Clipper's **OBS & Overlays** settings).
3. **Add the Skin-Synced Stream Overlay:**
   - Open Clipper -> **OBS & Overlays** -> click **Connect OBS** -> click **1-Click Inject Overlay into OBS** (adds transparent Browser Source `http://127.0.0.1:3844/overlay`).
4. **Configure Automatic Game <-> Client Scene Cuts (Optional):**
   - In **OBS & Overlays -> OBS Scene Cuts & Last-Skin Stinger**, pick your **Game Scene** (e.g., League gameplay capture) and **Lobby / Client Scene** (e.g., League client capture), then enable **Auto Switch Scenes**.
   - Between matches, OBS cuts cleanly behind a full-screen curtain wipe themed in Jhin's **last played skin**.
5. **Play League of Legends:**
   - Leave Clipper running beside OBS — no Riot API key or Riot login is needed (`https://127.0.0.1:2999/liveclientdata/allgamedata` runs locally inside League). Kills, clutches, skins, and candidate Shorts populate automatically after each match.

---

## Local Development on macOS (Without League Installed)

1. **Install & launch:**
   ```bash
   pnpm install
   PATH="$HOME/.cargo/bin:/opt/homebrew/bin:$PATH" pnpm tauri dev
   ```
2. **Run a full offline match simulation:** Click **Simulate Match** in the top bar to start the self-signed TLS `RiotSimulator`, synthesize a `1080p60` Jhin duel & Curtain Call match, capture via `MockObsServer`, and populate **Clips** and **Montages**.
3. **Connect local OBS Studio (`/Applications/OBS.app`):** Enable **Tools -> WebSocket Server Settings** (`127.0.0.1:4455`), then click **Connect OBS** and **1-Click Inject Overlay into OBS**.

---

## Windows Release Packaging (Bundled `ffmpeg.exe`)

The GitHub Actions workflow at `.github/workflows/windows-release.yml` runs on `windows-latest`:
1. Downloads static Windows x64 `ffmpeg.exe` and `ffprobe.exe` into `src-tauri/bin/` via `scripts/fetch-ffmpeg-windows.ps1`.
2. Verifies `pnpm run build` and runs the full `cargo test --workspace` suite on Windows (including NTFS file-lock waits, `CREATE_NO_WINDOW`, and `ffmpeg.exe` rendering).
3. Bundles `bin/ffmpeg.exe` and `bin/ffprobe.exe` via `src-tauri/tauri.windows.conf.json` into the NSIS `.exe` and `.msi` installers (`pnpm tauri build --target x86_64-pc-windows-msvc`).

---

## Verification Commands

```bash
# Frontend TypeScript + Vite build
pnpm run build

# Full workspace Rust unit, integration, and E2E pipeline tests
cargo test --workspace --offline

# Live OBS Studio smoke test (requires OBS running on 127.0.0.1:4455)
cargo test -p clipper --test e2e_pipeline -- --ignored --nocapture
```
