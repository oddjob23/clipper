/// Self-contained 60fps transparent OBS Browser Source HTML/CSS/JS page served at `GET /overlay`.
pub const OVERLAY_HTML: &str = r##"<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Clipper — Jhin OBS Overlay (@jnrgames1)</title>
  <style>
    :root {
      --gold-bright: #f5d882;
      --gold-mid: #c89b3c;
      --gold-dim: rgba(200, 155, 60, 0.35);
      --crimson-bright: #ef4444;
      --crimson-mid: #991b1b;
      --crimson-deep: #450a0a;
      --obsidian: rgba(11, 10, 16, 0.86);
      --obsidian-solid: #0b0a10;
      --text-primary: #faf5e8;
      --text-muted: #c7bba0;
    }

    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }

    html,
    body {
      width: 100vw;
      height: 100vh;
      overflow: hidden;
      background: transparent !important;
      font-family: "Cinzel", "Inter", "Segoe UI", system-ui, -apple-system, sans-serif;
      color: var(--text-primary);
      -webkit-font-smoothing: antialiased;
      user-select: none;
    }

    .stage {
      position: relative;
      width: 100%;
      height: 100%;
      pointer-events: none;
    }

    /* 1. Top-left Session & Snipe HUD */
    .hud-pill {
      position: absolute;
      top: 22px;
      left: 24px;
      display: inline-flex;
      align-items: center;
      gap: 12px;
      padding: 10px 18px;
      border-radius: 10px;
      background: linear-gradient(135deg, rgba(16, 12, 20, 0.92), rgba(32, 11, 16, 0.88));
      border: 1px solid var(--gold-mid);
      box-shadow:
        0 10px 28px rgba(0, 0, 0, 0.55),
        inset 0 1px 0 rgba(245, 216, 130, 0.25);
      font-variant-numeric: tabular-nums;
      letter-spacing: 0.04em;
      transform: translateZ(0);
    }

    .hud-crest {
      width: 24px;
      height: 24px;
      display: grid;
      place-items: center;
      background: linear-gradient(145deg, var(--crimson-mid), var(--crimson-deep));
      border: 1px solid var(--gold-bright);
      transform: rotate(45deg);
      flex-shrink: 0;
      box-shadow: 0 0 12px rgba(239, 68, 68, 0.45);
    }

    .hud-crest span {
      transform: rotate(-45deg);
      font-size: 11px;
      font-weight: 800;
      color: var(--gold-bright);
      line-height: 1;
    }

    .hud-text {
      font-family: "Inter", "Segoe UI", system-ui, sans-serif;
      font-size: 14px;
      font-weight: 700;
      color: var(--text-primary);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      text-shadow: 0 1px 2px rgba(0, 0, 0, 0.8);
    }

    .hud-text .gold {
      color: var(--gold-bright);
    }

    .hud-text .crimson {
      color: #fca5a5;
    }

    .hud-status {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding-left: 10px;
      border-left: 1px solid rgba(200, 155, 60, 0.35);
    }

    .status-dot {
      width: 8px;
      height: 8px;
      border-radius: 999px;
      background: #52525b;
      transition: background-color 0.25s ease, box-shadow 0.25s ease;
    }

    .status-dot.connected {
      background: #22c55e;
      box-shadow: 0 0 8px rgba(34, 197, 94, 0.7);
    }

    .status-dot.recording {
      background: #ef4444;
      box-shadow: 0 0 10px rgba(239, 68, 68, 0.9);
      animation: recPulse 1.4s ease-in-out infinite;
    }

    @keyframes recPulse {
      0%, 100% { opacity: 1; transform: scale(1); }
      50% { opacity: 0.45; transform: scale(0.85); }
    }

    /* 2. "IV — FOUR!" Animated Crimson/Gold Alert Crest */
    .alert-wrapper {
      position: absolute;
      top: 86px;
      left: 50%;
      transform: translateX(-50%) translateY(-14px) scale(0.92);
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.32s cubic-bezier(0.22, 1, 0.36, 1),
                  transform 0.38s cubic-bezier(0.22, 1, 0.36, 1);
      will-change: transform, opacity;
    }

    .alert-wrapper.active {
      opacity: 1;
      transform: translateX(-50%) translateY(0) scale(1);
    }

    .alert-card {
      position: relative;
      display: flex;
      align-items: center;
      gap: 16px;
      padding: 14px 28px;
      border-radius: 12px;
      background: linear-gradient(135deg, rgba(48, 8, 14, 0.95), rgba(14, 11, 18, 0.95));
      border: 1.5px solid var(--gold-bright);
      box-shadow:
        0 0 36px rgba(220, 38, 38, 0.48),
        0 14px 32px rgba(0, 0, 0, 0.7),
        inset 0 0 24px rgba(200, 155, 60, 0.16);
      overflow: hidden;
    }

    .alert-card::after {
      content: "";
      position: absolute;
      inset: 0;
      background: linear-gradient(
        110deg,
        transparent 25%,
        rgba(245, 216, 130, 0.24) 48%,
        transparent 70%
      );
      transform: translateX(-120%);
    }

    .alert-wrapper.active .alert-card::after {
      animation: goldSweep 1.1s ease-out 0.15s forwards;
    }

    @keyframes goldSweep {
      to { transform: translateX(130%); }
    }

    .alert-diamond {
      width: 44px;
      height: 44px;
      display: grid;
      place-items: center;
      background: radial-gradient(circle, var(--crimson-bright), var(--crimson-deep));
      border: 2px solid var(--gold-bright);
      transform: rotate(45deg);
      box-shadow: 0 0 20px rgba(239, 68, 68, 0.7);
      flex-shrink: 0;
    }

    .alert-diamond span {
      transform: rotate(-45deg);
      font-size: 18px;
      font-weight: 900;
      color: var(--gold-bright);
      letter-spacing: 0.04em;
    }

    .alert-body {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }

    .alert-title {
      font-size: 22px;
      font-weight: 900;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: var(--gold-bright);
      text-shadow: 0 2px 10px rgba(220, 38, 38, 0.75);
    }

    .alert-sublabel {
      font-family: "Inter", "Segoe UI", system-ui, sans-serif;
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #fca5a5;
    }

    /* 3. Bottom-right Auto-Toggling Minimap Cover */
    .minimap-cover {
      position: absolute;
      right: 20px;
      bottom: 20px;
      width: 278px;
      height: 278px;
      border-radius: 12px;
      background:
        radial-gradient(circle at 50% 42%, rgba(153, 27, 27, 0.42), rgba(10, 9, 15, 0.98) 72%),
        var(--obsidian-solid);
      border: 1.5px solid var(--gold-mid);
      box-shadow:
        0 14px 36px rgba(0, 0, 0, 0.75),
        inset 0 0 28px rgba(200, 155, 60, 0.14);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 12px;
      opacity: 0;
      transform: scale(0.95) translateY(8px);
      transition: opacity 0.35s ease, transform 0.35s ease;
      will-change: transform, opacity;
    }

    .minimap-cover.visible {
      opacity: 1;
      transform: scale(1) translateY(0);
    }

    .minimap-emblem {
      width: 58px;
      height: 58px;
      display: grid;
      place-items: center;
      border: 2px solid var(--gold-bright);
      background: linear-gradient(145deg, var(--crimson-mid), var(--crimson-deep));
      transform: rotate(45deg);
      box-shadow: 0 0 24px rgba(220, 38, 38, 0.45);
      margin-bottom: 6px;
    }

    .minimap-emblem span {
      transform: rotate(-45deg);
      font-size: 24px;
      font-weight: 900;
      color: var(--gold-bright);
    }

    .minimap-handle {
      font-family: "Inter", "Segoe UI", system-ui, sans-serif;
      font-size: 14px;
      font-weight: 800;
      letter-spacing: 0.04em;
      color: var(--gold-bright);
    }

    .minimap-tagline {
      font-family: "Inter", "Segoe UI", system-ui, sans-serif;
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: var(--text-muted);
    }

    /* 4. Queue / Lobby Auto-Shorts Reel (9:16 Corner Player) */
    .queue-reel {
      position: absolute;
      right: 28px;
      bottom: 28px;
      width: 240px;
      display: flex;
      flex-direction: column;
      border-radius: 14px;
      overflow: hidden;
      background: rgba(10, 9, 14, 0.94);
      border: 1.5px solid var(--gold-mid);
      box-shadow:
        0 20px 44px rgba(0, 0, 0, 0.78),
        0 0 24px rgba(153, 27, 27, 0.35);
      opacity: 0;
      transform: translateY(16px) scale(0.96);
      transition: opacity 0.45s ease, transform 0.45s ease;
      will-change: transform, opacity;
    }

    .queue-reel.visible {
      opacity: 1;
      transform: translateY(0) scale(1);
    }

    .reel-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 8px 12px;
      background: linear-gradient(90deg, rgba(127, 29, 29, 0.9), rgba(20, 16, 26, 0.95));
      border-bottom: 1px solid rgba(200, 155, 60, 0.45);
      font-family: "Inter", "Segoe UI", system-ui, sans-serif;
      font-size: 10px;
      font-weight: 800;
      letter-spacing: 0.1em;
      text-transform: uppercase;
      color: var(--gold-bright);
    }

    .reel-dot {
      width: 6px;
      height: 6px;
      border-radius: 999px;
      background: var(--crimson-bright);
      box-shadow: 0 0 8px var(--crimson-bright);
    }

    .reel-frame {
      position: relative;
      width: 100%;
      aspect-ratio: 9 / 16;
      background: #050508;
      overflow: hidden;
    }

    .reel-frame video {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }

    .reel-footer {
      padding: 6px 10px;
      font-family: "Inter", "Segoe UI", system-ui, sans-serif;
      font-size: 11px;
      font-weight: 600;
      color: var(--text-muted);
      display: flex;
      justify-content: space-between;
      align-items: center;
      background: rgba(12, 10, 16, 0.96);
    }
  </style>
</head>
<body>
  <div class="stage">
    <!-- 1. Top-left Session & Snipe HUD -->
    <div class="hud-pill" id="hud-pill">
      <div class="hud-crest"><span>IV</span></div>
      <div class="hud-text" id="hud-text">
        <span class="gold">JHIN OTP</span> • 0W-0L • KDA 0/0/0 • <span class="crimson">SNIPES: 0 🎯</span>
      </div>
      <div class="hud-status">
        <span class="status-dot" id="dot-riot" title="Riot Live Client"></span>
        <span class="status-dot" id="dot-obs" title="OBS Recording"></span>
      </div>
    </div>

    <!-- 2. "IV — FOUR!" Alert Crest -->
    <div class="alert-wrapper" id="alert-wrapper" aria-live="polite">
      <div class="alert-card">
        <div class="alert-diamond"><span>IV</span></div>
        <div class="alert-body">
          <div class="alert-title" id="alert-title">IV — FOUR!</div>
          <div class="alert-sublabel" id="alert-sublabel">CURTAIN CALL SNIPE</div>
        </div>
      </div>
    </div>

    <!-- 3. Bottom-right Auto-Toggling Minimap Cover -->
    <div class="minimap-cover" id="minimap-cover">
      <div class="minimap-emblem"><span>IV</span></div>
      <div class="minimap-handle">@jnrgames1 • Daily Jhin Shorts</div>
      <div class="minimap-tagline">Map Protected • Curtain Call</div>
    </div>

    <!-- 4. Queue / Lobby Auto-Shorts Reel -->
    <div class="queue-reel" id="queue-reel">
      <div class="reel-header">
        <span>IN QUEUE — JHIN HIGHLIGHTS</span>
        <span class="reel-dot"></span>
      </div>
      <div class="reel-frame">
        <video id="reel-video" autoplay muted playsinline></video>
      </div>
      <div class="reel-footer">
        <span>@jnrgames1</span>
        <span id="reel-counter">1 / 1</span>
      </div>
    </div>
  </div>

  <script>
    (function () {
      const hudTextEl = document.getElementById("hud-text");
      const dotRiot = document.getElementById("dot-riot");
      const dotObs = document.getElementById("dot-obs");
      const alertWrapper = document.getElementById("alert-wrapper");
      const alertTitle = document.getElementById("alert-title");
      const alertSublabel = document.getElementById("alert-sublabel");
      const minimapCover = document.getElementById("minimap-cover");
      const queueReel = document.getElementById("queue-reel");
      const reelVideo = document.getElementById("reel-video");
      const reelCounter = document.getElementById("reel-counter");

      let lastAlertId = null;
      let alertTimer = null;
      let currentUrls = [];
      let currentIndex = 0;
      let reelActive = false;

      function escapeHtml(str) {
        return String(str)
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;");
      }

      function arraysEqual(a, b) {
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) {
          if (a[i] !== b[i]) return false;
        }
        return true;
      }

      function loadReelIndex(idx) {
        if (!currentUrls.length) return;
        currentIndex = ((idx % currentUrls.length) + currentUrls.length) % currentUrls.length;
        const url = currentUrls[currentIndex];
        reelCounter.textContent = (currentIndex + 1) + " / " + currentUrls.length;
        if (reelVideo.getAttribute("data-src") !== url || currentUrls.length === 1) {
          reelVideo.setAttribute("data-src", url);
          reelVideo.src = url;
        }
        const p = reelVideo.play();
        if (p && typeof p.catch === "function") {
          p.catch(function () {});
        }
      }

      reelVideo.addEventListener("ended", function () {
        if (!reelActive || !currentUrls.length) return;
        loadReelIndex(currentIndex + 1);
      });

      reelVideo.addEventListener("error", function () {
        if (!reelActive || currentUrls.length <= 1) return;
        setTimeout(function () {
          if (reelActive) loadReelIndex(currentIndex + 1);
        }, 750);
      });

      function triggerAlert(alert) {
        alertTitle.textContent = alert.label || "IV — FOUR!";
        alertSublabel.textContent = alert.sublabel || "CURTAIN CALL";

        alertWrapper.classList.remove("active");
        void alertWrapper.offsetWidth;
        alertWrapper.classList.add("active");

        if (alertTimer) clearTimeout(alertTimer);
        alertTimer = setTimeout(function () {
          alertWrapper.classList.remove("active");
        }, 4200);
      }

      function applyState(state) {
        if (!state) return;
        const champ = escapeHtml((state.active_champion || "Jhin").toUpperCase());
        const wins = Number(state.session_wins || 0);
        const losses = Number(state.session_losses || 0);
        const k = Number(state.current_kills || 0);
        const d = Number(state.current_deaths || 0);
        const a = Number(state.current_assists || 0);
        const snipes = Number(state.curtain_call_snipes_today || 0);

        hudTextEl.innerHTML =
          '<span class="gold">' + champ + ' OTP</span> • ' +
          wins + 'W-' + losses + 'L • KDA ' + k + '/' + d + '/' + a +
          ' • <span class="crimson">SNIPES: ' + snipes + ' 🎯</span>';

        dotRiot.classList.toggle("connected", Boolean(state.riot_connected));
        dotObs.classList.toggle("recording", Boolean(state.obs_recording));
        dotObs.classList.toggle("connected", Boolean(state.obs_connected) && !state.obs_recording);

        const showMinimap = Boolean(state.in_active_match) && Boolean(state.show_minimap_cover);
        minimapCover.classList.toggle("visible", showMinimap);

        const urls = Array.isArray(state.queue_reel_urls) ? state.queue_reel_urls : [];
        const shouldShowReel = !state.in_active_match && urls.length > 0;

        if (shouldShowReel) {
          const changed = !arraysEqual(currentUrls, urls);
          currentUrls = urls.slice();
          if (!reelActive || changed) {
            reelActive = true;
            queueReel.classList.add("visible");
            loadReelIndex(changed ? 0 : currentIndex);
          }
        } else {
          if (reelActive) {
            reelActive = false;
            queueReel.classList.remove("visible");
            setTimeout(function () {
              if (!reelActive) {
                reelVideo.pause();
                reelVideo.removeAttribute("src");
                reelVideo.removeAttribute("data-src");
                reelVideo.load();
              }
            }, 460);
          }
          currentUrls = urls.slice();
        }

        if (state.last_alert && state.last_alert.id && state.last_alert.id !== lastAlertId) {
          lastAlertId = state.last_alert.id;
          triggerAlert(state.last_alert);
        }
      }

      function fetchInitial() {
        fetch("/api/state")
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (data) { if (data) applyState(data); })
          .catch(function () {});
      }

      function connectWs() {
        const proto = location.protocol === "https:" ? "wss://" : "ws://";
        const ws = new WebSocket(proto + location.host + "/ws");
        ws.onmessage = function (ev) {
          try {
            const parsed = JSON.parse(ev.data);
            applyState(parsed);
          } catch (_) {}
        };
        ws.onclose = function () {
          setTimeout(connectWs, 1200);
        };
        ws.onerror = function () {
          try { ws.close(); } catch (_) {}
        };
      }

      fetchInitial();
      connectWs();
    })();
  </script>
</body>
</html>
"##;
