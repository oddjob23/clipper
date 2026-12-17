# Clipper — Jhin Studio & OBS Companion (`@jnrgames1`)

A native **Rust + Tauri v2** desktop companion built for **League of Legends** Jhin Shorts & live streaming workflows (developed/tested on macOS, packaged for Windows x64 with bundled `ffmpeg.exe`).

---

## Architecture

| Crate / Directory | Responsibility |
| :--- | :--- |
| `crates/jnr-types` | Shared Rust DTOs (`ClipRecord`, `CandidateEvent`, `OverlayState`, `AppSettings`, `RecoveredShortImportResult`), mirrored in `src/types/contracts.ts`. |
| `crates/jnr-riot` | Polls League's local Live Client Data API (`https://127.0.0.1:2999/liveclientdata/allgamedata`, zero login/cost), tracks a 12s rolling HP window for `<20%` clutch detections, logs compact `.jsonl` Flight Recorder files, and includes a self-signed TLS `RiotSimulator`. |
| `crates/jnr-obs` | `obs-websocket` v5.5+ controller (`obws 0.15`): `StartRecord`/`StopRecord` (`outputPath`), `CreateRecordChapter`, `obs-source-record` vendor calls, 1-click Browser Source injection, Windows NTFS file-unlock waiter, and a `MockObsServer` for automated tests. |
| `crates/jnr-media` | Cross-platform `ffmpeg`/`ffprobe` sidecar (`CREATE_NO_WINDOW` on Windows), pure-Rust RGB vision for Curtain Call (`R`) cast-bar detection & self-HP horizontal pan keyframes, 9:16 `@jnrgames1` blurred-letterbox renderer, 4-clip Sniper Montage stitcher, **Fried-HDD Edited-Short Recovery** (`EditedShortExtractor`), and synthetic match/audio fixture generators. |
| `crates/jnr-storage` | Bundled SQLite library (`rusqlite`) + local Axum (`127.0.0.1:3844`) transparent OBS Browser Source `/overlay`, WebSocket `/ws`, and HTTP `206 Partial Content` `/media/*` range server. |
| `src/` & `src-tauri/` | React 19 + TypeScript + Tailwind v4 Virtuoso UI + `StudioCoordinator` wiring all 16 Tauri IPC commands. |

---

## Running Locally on macOS (Without League Installed)

1. **Build & launch the desktop app:**
   ```bash
   pnpm install
   pnpm tauri dev
   ```
   *(Ensure `~/.cargo/bin` is on your `PATH`, e.g. `export PATH="$HOME/.cargo/bin:$PATH"`.)*
2. **Test the entire pipeline in 1 click:**
   Click **Simulate Jhin Match** in the top bar. Clipper starts a real self-signed TLS `RiotSimulator`, records via `MockObsServer` against a synthesized `1080p60` Jhin match fixture, detects the `<20% HP` 1v1 duel vs. Caitlyn (with rightward pan keyframes) and Curtain Call (`R`) kills, renders `1080x1920@60fps` Shorts, and populates the **Clip Vault** and **Sniper Chamber**.
3. **Connect Local OBS Studio (`/Applications/OBS.app`):**
   - Open OBS Studio once to complete its first-run setup, then open **Tools → WebSocket Server Settings** and enable the server on port `4455`.
   - Click **Connect OBS** → **1-Click Inject Overlay into OBS** in the **OBS & Overlays** tab.
   - To run the live OBS smoke test directly:
     ```bash
     cargo test -p clipper --test e2e_pipeline -- --ignored --nocapture
     ```
4. **Replay a Friend's Flight Recorder Telemetry (`.jsonl`):**
   Every live match writes a ~50 KB `.jsonl` telemetry file under `~/Movies/ClipperJhinLibrary/flights/`. Load any `.jsonl` file in **OBS & Overlays → Replay Flight Recording** to reproduce an exact match timeline locally.

---

## Recovering From Edited Shorts (Fried-HDD Workflow)

If raw 16:9 match recordings were lost and only exported `9:16` Shorts remain:
- Open **Clip Vault → Recover From Edited Shorts** (or test immediately via **Test Recovery on Sample Edited Montage**).
- **What `EditedShortExtractor` recovers automatically:**
  - Measures row-wise gradient sharpness to strip the blurred top/bottom letterbox bands (`crop=iw:crop_h:0:crop_y`) back down to the crisp center gameplay + Jhin HUD.
  - Detects hard cuts (`Best SNIPER Part 1..19` montages) and splits multi-clip Shorts back into individual plays tagged `Recovered` (plus `CurtainCall` when detected).
  - Preserves original audio (`preserve_original_audio: true`) so baked-in music isn't double-mixed, and immediately feeds recovered Shorts into the **OBS Queue Highlight Reel**.
- **What cannot be recovered from a 9:16 Short:** The outer ~25% left/right screen edges (minimap/scoreboard) that were originally cropped out before blurring. *(Tip: download full 16:9 VODs from the channel's YouTube Live streams to recover uncropped 1080p60 matches.)*

---

## Windows Release Packaging (Bundled `ffmpeg.exe`)

The GitHub Actions workflow at `.github/workflows/windows-release.yml` runs on `windows-latest`:
1. Downloads static Windows x64 `ffmpeg.exe` and `ffprobe.exe` into `src-tauri/bin/` via `scripts/fetch-ffmpeg-windows.ps1`.
2. Runs the full `cargo test --workspace` suite on real Windows (verifying NTFS file-lock waits, `CREATE_NO_WINDOW`, Windows paths, and `ffmpeg.exe` rendering).
3. Builds the self-contained Windows Tauri installer (`pnpm tauri build --target x86_64-pc-windows-msvc`).

---

## Verification Commands

```bash
# Frontend TypeScript + Vite build
pnpm run build

# Full workspace Rust unit, integration, and E2E pipeline tests
cargo test --workspace

# Release binary build
cargo build --release -p clipper
```
