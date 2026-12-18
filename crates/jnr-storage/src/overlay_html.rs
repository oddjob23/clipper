/// Self-contained 60fps transparent OBS Browser Source HTML/CSS/JS page served at `GET /overlay`.
pub const OVERLAY_HTML: &str = r##"<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="color-scheme" content="dark" />
  <title>Clipper — Broadcast OBS Overlay (@jnrgames1)</title>
  <style>
    :root {
      --obsidian-bg: rgba(8, 11, 20, 0.84);
      --obsidian-deep: rgba(5, 7, 14, 0.94);
      --glass-border: rgba(148, 163, 255, 0.24);
      --indigo: #6366f1;
      --cyan: #22d3ee;
      --crimson: #f43f5e;
      --emerald: #22c55e;
      --text-primary: #f8fafc;
      --text-secondary: #cbd5e1;
      --text-muted: #94a3b8;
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
      font-family: "Inter", "Segoe UI", system-ui, -apple-system, sans-serif;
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

    /* 1. Top-Left Chamfered Obsidian-Glass Live Telemetry Pill */
    .hud-shell {
      position: absolute;
      top: 22px;
      left: 24px;
      filter: drop-shadow(0 14px 30px rgba(0, 0, 0, 0.65));
      transform: translateZ(0);
    }

    .hud-pill {
      position: relative;
      display: inline-flex;
      align-items: center;
      gap: 12px;
      padding: 8px 18px 8px 12px;
      background: linear-gradient(135deg, rgba(13, 18, 32, 0.9), rgba(7, 10, 19, 0.86));
      backdrop-filter: blur(14px) saturate(145%);
      -webkit-backdrop-filter: blur(14px) saturate(145%);
      clip-path: polygon(
        12px 0%,
        calc(100% - 10px) 0%,
        100% 10px,
        100% calc(100% - 12px),
        calc(100% - 12px) 100%,
        10px 100%,
        0% calc(100% - 10px),
        0% 12px
      );
      font-variant-numeric: tabular-nums;
      letter-spacing: 0.04em;
      overflow: hidden;
    }

    /* Prismatic border rim + subtle travelling edge sheen */
    .hud-pill::before {
      content: "";
      position: absolute;
      inset: 0;
      padding: 1px;
      background: linear-gradient(
        120deg,
        rgba(34, 211, 238, 0.55),
        rgba(99, 102, 241, 0.45) 45%,
        rgba(244, 63, 94, 0.35) 80%,
        rgba(34, 211, 238, 0.55)
      );
      -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
      -webkit-mask-composite: xor;
      mask-composite: exclude;
      pointer-events: none;
    }

    .hud-pill::after {
      content: "";
      position: absolute;
      top: 0;
      left: -60%;
      width: 45%;
      height: 100%;
      background: linear-gradient(
        105deg,
        transparent,
        rgba(34, 211, 238, 0.14) 50%,
        transparent
      );
      transform: skewX(-18deg);
      animation: prismaticSheen 7s ease-in-out infinite;
      pointer-events: none;
    }

    @keyframes prismaticSheen {
      0%, 72% { left: -60%; opacity: 0; }
      82% { opacity: 1; }
      100% { left: 135%; opacity: 0; }
    }

    .hud-emblem-wrap {
      width: 30px;
      height: 30px;
      display: grid;
      place-items: center;
      border-radius: 6px;
      background: radial-gradient(circle, rgba(99, 102, 241, 0.22), rgba(8, 11, 20, 0.4));
      flex-shrink: 0;
    }

    .hud-emblem-img {
      width: 28px;
      height: 28px;
      object-fit: contain;
      mix-blend-mode: screen;
      display: block;
    }

    @keyframes recPulse {
      0%, 100% { opacity: 1; transform: scale(1); }
      50% { opacity: 0.42; transform: scale(0.82); }
    }

    .hud-text {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      font-size: 13px;
      font-weight: 700;
      color: var(--text-primary);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }

    .hud-champ {
      display: inline-flex;
      align-items: center;
      padding: 2px 9px;
      border-radius: 4px;
      background: linear-gradient(90deg, rgba(99, 102, 241, 0.26), rgba(34, 211, 238, 0.2));
      border: 1px solid rgba(34, 211, 238, 0.48);
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.1em;
      text-transform: uppercase;
      color: #e0f2fe;
      text-shadow: 0 0 10px rgba(34, 211, 238, 0.45);
    }

    .hud-sep {
      width: 1px;
      height: 14px;
      background: rgba(148, 163, 255, 0.22);
    }

    .hud-metric {
      display: inline-flex;
      align-items: baseline;
      gap: 5px;
      font-variant-numeric: tabular-nums;
    }

    .hud-metric-label {
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.1em;
      color: var(--text-muted);
      text-transform: uppercase;
    }

    .hud-metric-val {
      font-size: 13px;
      font-weight: 800;
      color: var(--text-primary);
    }

    .hud-metric-val.cyan {
      color: #67e8f9;
    }

    /* 2. Top-Center Kinetic Milestone Alert Banner */
    .alert-wrapper {
      position: absolute;
      top: 72px;
      left: 50%;
      transform: translateX(-50%) translateY(-22px) scale(0.88);
      opacity: 0;
      pointer-events: none;
      filter: drop-shadow(0 18px 42px rgba(0, 0, 0, 0.78));
      transition:
        opacity 0.34s cubic-bezier(0.16, 1, 0.3, 1),
        transform 0.46s cubic-bezier(0.16, 1, 0.3, 1);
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
      gap: 18px;
      min-width: 340px;
      padding: 14px 32px 14px 20px;
      background: linear-gradient(
        135deg,
        rgba(14, 18, 36, 0.94),
        rgba(28, 11, 28, 0.9) 55%,
        rgba(9, 13, 24, 0.95)
      );
      backdrop-filter: blur(16px) saturate(150%);
      -webkit-backdrop-filter: blur(16px) saturate(150%);
      clip-path: polygon(
        16px 0%,
        calc(100% - 16px) 0%,
        100% 50%,
        calc(100% - 16px) 100%,
        16px 100%,
        0% 50%
      );
      overflow: hidden;
    }

    .alert-card::before {
      content: "";
      position: absolute;
      inset: 0;
      padding: 1.5px;
      background: linear-gradient(
        90deg,
        rgba(34, 211, 238, 0.85),
        rgba(99, 102, 241, 0.9) 45%,
        rgba(244, 63, 94, 0.9) 75%,
        rgba(34, 211, 238, 0.85)
      );
      -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
      -webkit-mask-composite: xor;
      mask-composite: exclude;
      pointer-events: none;
    }

    .alert-card::after {
      content: "";
      position: absolute;
      inset: 0;
      background: linear-gradient(
        112deg,
        transparent 22%,
        rgba(255, 255, 255, 0.22) 48%,
        rgba(34, 211, 238, 0.18) 54%,
        transparent 74%
      );
      transform: translateX(-130%);
      pointer-events: none;
    }

    .alert-wrapper.active .alert-card::after {
      animation: kineticSweep 1.05s cubic-bezier(0.22, 1, 0.36, 1) 0.08s forwards;
    }

    @keyframes kineticSweep {
      to { transform: translateX(135%); }
    }

    .alert-crest-wrap {
      width: 62px;
      height: 62px;
      display: grid;
      place-items: center;
      flex-shrink: 0;
      position: relative;
    }

    .alert-crest-img {
      width: 62px;
      height: 62px;
      object-fit: contain;
      mix-blend-mode: screen;
      display: block;
      filter: drop-shadow(0 0 14px rgba(99, 102, 241, 0.65));
      transform: scale(0.92);
      transition: transform 0.55s cubic-bezier(0.16, 1, 0.3, 1);
    }

    .alert-wrapper.active .alert-crest-img {
      transform: scale(1.04);
    }

    .alert-body {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .alert-title {
      font-size: 24px;
      font-weight: 900;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      line-height: 1.05;
      background: linear-gradient(90deg, #ffffff 15%, #a5f3fc 65%, #fda4af 100%);
      -webkit-background-clip: text;
      background-clip: text;
      color: transparent;
      filter: drop-shadow(0 2px 12px rgba(99, 102, 241, 0.55));
    }

    .alert-sublabel {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: #cbd5e1;
    }

    .alert-sublabel::before {
      content: "";
      width: 14px;
      height: 2px;
      border-radius: 2px;
      background: linear-gradient(90deg, var(--cyan), var(--crimson));
    }

    /* 3. Bottom-Right Tactical Holographic Minimap Shield (278x278) */
    .minimap-cover {
      position: absolute;
      right: 20px;
      bottom: 20px;
      width: 278px;
      height: 278px;
      border-radius: 14px;
      overflow: hidden;
      background: var(--obsidian-deep);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      border: 1px solid rgba(34, 211, 238, 0.36);
      box-shadow:
        0 18px 42px rgba(0, 0, 0, 0.8),
        0 0 28px rgba(99, 102, 241, 0.24),
        inset 0 1px 0 rgba(255, 255, 255, 0.12);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: flex-end;
      padding: 14px;
      opacity: 0;
      transform: scale(0.94) translateY(10px);
      transition:
        opacity 0.35s cubic-bezier(0.22, 1, 0.36, 1),
        transform 0.38s cubic-bezier(0.22, 1, 0.36, 1);
      will-change: transform, opacity;
    }

    .minimap-cover.visible {
      opacity: 1;
      transform: scale(1) translateY(0);
    }

    .minimap-bg {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      object-fit: cover;
      opacity: 0.94;
      pointer-events: none;
    }

    .minimap-radar-sweep {
      position: absolute;
      inset: 28px;
      border-radius: 50%;
      background: conic-gradient(
        from 0deg,
        rgba(34, 211, 238, 0.24) 0deg,
        rgba(99, 102, 241, 0.08) 42deg,
        transparent 75deg,
        transparent 360deg
      );
      mask-image: radial-gradient(circle, transparent 14%, #000 16%, #000 72%, transparent 74%);
      -webkit-mask-image: radial-gradient(circle, transparent 14%, #000 16%, #000 72%, transparent 74%);
      animation: radarSpin 4.8s linear infinite;
      pointer-events: none;
    }

    @keyframes radarSpin {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }

    .minimap-badge {
      position: relative;
      z-index: 2;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 2px;
      padding: 6px 14px;
      border-radius: 8px;
      background: rgba(6, 9, 18, 0.86);
      border: 1px solid rgba(99, 102, 241, 0.45);
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.65);
    }

    .minimap-handle {
      font-size: 13px;
      font-weight: 800;
      letter-spacing: 0.06em;
      color: #e0f2fe;
    }

    .minimap-tagline {
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 0.16em;
      text-transform: uppercase;
      color: var(--cyan);
    }

    /* 4. Queue / Lobby 9:16 Vertical Highlights Reel Dock */
    .queue-reel {
      position: absolute;
      right: 24px;
      bottom: 24px;
      width: 236px;
      display: flex;
      flex-direction: column;
      border-radius: 14px;
      overflow: hidden;
      background: rgba(8, 11, 20, 0.9);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      border: 1px solid rgba(34, 211, 238, 0.34);
      box-shadow:
        0 22px 46px rgba(0, 0, 0, 0.8),
        0 0 26px rgba(99, 102, 241, 0.24),
        inset 0 1px 0 rgba(255, 255, 255, 0.1);
      opacity: 0;
      transform: translateY(16px) scale(0.96);
      transition:
        opacity 0.42s cubic-bezier(0.22, 1, 0.36, 1),
        transform 0.42s cubic-bezier(0.22, 1, 0.36, 1);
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
      padding: 9px 12px;
      background: linear-gradient(90deg, rgba(99, 102, 241, 0.24), rgba(10, 14, 26, 0.96));
      border-bottom: 1px solid rgba(148, 163, 255, 0.22);
      font-size: 10px;
      font-weight: 800;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: #e0f2fe;
    }

    .reel-dot {
      width: 6px;
      height: 6px;
      border-radius: 999px;
      background: var(--cyan);
      box-shadow: 0 0 10px var(--cyan);
      animation: recPulse 1.6s ease-in-out infinite;
    }

    .reel-frame {
      position: relative;
      width: 100%;
      aspect-ratio: 9 / 16;
      background: #04060c;
      overflow: hidden;
    }

    .reel-frame video {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }

    .reel-footer {
      padding: 7px 12px;
      font-size: 11px;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      color: var(--text-secondary);
      display: flex;
      justify-content: space-between;
      align-items: center;
      background: rgba(7, 10, 18, 0.96);
      border-top: 1px solid rgba(148, 163, 255, 0.14);
    }

    .reel-counter {
      color: var(--cyan);
      font-weight: 800;
    }

    /* 5. League Skin-Mapped Theme Overrides */
    html[data-theme="high_noon"] .hud-pill {
      background: linear-gradient(135deg, rgba(26, 15, 10, 0.92), rgba(14, 8, 6, 0.88));
      box-shadow: 0 0 24px rgba(245, 158, 11, 0.22);
    }
    html[data-theme="high_noon"] .hud-pill::before {
      background: linear-gradient(120deg, rgba(251, 146, 60, 0.75), rgba(217, 119, 6, 0.58) 45%, rgba(239, 68, 68, 0.48) 80%, rgba(251, 191, 36, 0.68));
    }
    html[data-theme="high_noon"] .hud-pill::after {
      background: linear-gradient(105deg, transparent, rgba(251, 191, 36, 0.2) 50%, transparent);
    }
    html[data-theme="high_noon"] .hud-emblem-wrap {
      background: radial-gradient(circle, rgba(245, 158, 11, 0.26), rgba(18, 10, 6, 0.45));
    }
    html[data-theme="high_noon"] .hud-champ {
      background: linear-gradient(90deg, rgba(180, 83, 9, 0.36), rgba(245, 158, 11, 0.24));
      border-color: rgba(251, 191, 36, 0.56);
      color: #fef3c7;
      text-shadow: 0 0 10px rgba(245, 158, 11, 0.55);
    }
    html[data-theme="high_noon"] .hud-metric-val.cyan {
      color: #fcd34d;
    }
    html[data-theme="high_noon"] .alert-card {
      background: linear-gradient(135deg, rgba(28, 14, 9, 0.94), rgba(45, 16, 10, 0.9) 55%, rgba(15, 8, 6, 0.95));
      box-shadow: 0 0 32px rgba(245, 158, 11, 0.26);
    }
    html[data-theme="high_noon"] .alert-card::before {
      background: linear-gradient(90deg, rgba(251, 191, 36, 0.9), rgba(249, 115, 22, 0.9) 45%, rgba(220, 38, 38, 0.9) 75%, rgba(251, 191, 36, 0.9));
    }
    html[data-theme="high_noon"] .alert-card::after {
      background: linear-gradient(112deg, transparent 22%, rgba(255, 244, 214, 0.24) 48%, rgba(251, 146, 60, 0.2) 54%, transparent 74%);
    }
    html[data-theme="high_noon"] .alert-title {
      background: linear-gradient(90deg, #fffbeb 15%, #fde68a 60%, #fb923c 100%);
      -webkit-background-clip: text;
      background-clip: text;
      filter: drop-shadow(0 2px 12px rgba(245, 158, 11, 0.6));
    }
    html[data-theme="high_noon"] .alert-crest-img {
      filter: drop-shadow(0 0 14px rgba(245, 158, 11, 0.72));
    }
    html[data-theme="high_noon"] .alert-sublabel::before {
      background: linear-gradient(90deg, #fbbf24, #ea580c);
    }
    html[data-theme="high_noon"] .minimap-cover {
      border-color: rgba(245, 158, 11, 0.48);
      box-shadow: 0 18px 42px rgba(0, 0, 0, 0.82), 0 0 28px rgba(234, 88, 12, 0.28), inset 0 1px 0 rgba(253, 230, 138, 0.16);
    }
    html[data-theme="high_noon"] .minimap-radar-sweep {
      background: conic-gradient(from 0deg, rgba(251, 191, 36, 0.26) 0deg, rgba(234, 88, 12, 0.1) 42deg, transparent 75deg, transparent 360deg);
    }
    html[data-theme="high_noon"] .minimap-badge {
      border-color: rgba(245, 158, 11, 0.5);
    }
    html[data-theme="high_noon"] .minimap-handle {
      color: #fef3c7;
    }
    html[data-theme="high_noon"] .minimap-tagline,
    html[data-theme="high_noon"] .reel-counter {
      color: #fbbf24;
    }
    html[data-theme="high_noon"] .queue-reel {
      border-color: rgba(245, 158, 11, 0.42);
      box-shadow: 0 22px 46px rgba(0, 0, 0, 0.82), 0 0 26px rgba(234, 88, 12, 0.26), inset 0 1px 0 rgba(253, 230, 138, 0.12);
    }
    html[data-theme="high_noon"] .reel-header {
      background: linear-gradient(90deg, rgba(180, 83, 9, 0.34), rgba(18, 10, 7, 0.96));
      border-bottom-color: rgba(245, 158, 11, 0.28);
      color: #fef3c7;
    }
    html[data-theme="high_noon"] .reel-dot {
      background: #fbbf24;
      box-shadow: 0 0 10px #f59e0b;
    }

    html[data-theme="dark_cosmic"] .hud-pill {
      background: linear-gradient(135deg, rgba(16, 10, 34, 0.92), rgba(7, 6, 18, 0.88));
      box-shadow: 0 0 26px rgba(168, 85, 247, 0.24);
    }
    html[data-theme="dark_cosmic"] .hud-pill::before {
      background: linear-gradient(120deg, rgba(168, 85, 247, 0.74), rgba(56, 189, 248, 0.56) 45%, rgba(232, 121, 249, 0.56) 80%, rgba(168, 85, 247, 0.74));
    }
    html[data-theme="dark_cosmic"] .hud-pill::after {
      background: linear-gradient(105deg, transparent, rgba(192, 132, 252, 0.2) 50%, transparent);
    }
    html[data-theme="dark_cosmic"] .hud-emblem-wrap {
      background: radial-gradient(circle, rgba(168, 85, 247, 0.28), rgba(10, 7, 22, 0.45));
    }
    html[data-theme="dark_cosmic"] .hud-champ {
      background: linear-gradient(90deg, rgba(126, 34, 206, 0.38), rgba(34, 211, 238, 0.22));
      border-color: rgba(192, 132, 252, 0.56);
      color: #f3e8ff;
      text-shadow: 0 0 10px rgba(168, 85, 247, 0.6);
    }
    html[data-theme="dark_cosmic"] .hud-metric-val.cyan {
      color: #67e8f9;
    }
    html[data-theme="dark_cosmic"] .alert-card {
      background: linear-gradient(135deg, rgba(19, 11, 40, 0.94), rgba(38, 12, 54, 0.9) 55%, rgba(8, 8, 22, 0.95));
      box-shadow: 0 0 34px rgba(168, 85, 247, 0.28);
    }
    html[data-theme="dark_cosmic"] .alert-card::before {
      background: linear-gradient(90deg, rgba(56, 189, 248, 0.88), rgba(168, 85, 247, 0.92) 45%, rgba(232, 121, 249, 0.9) 75%, rgba(56, 189, 248, 0.88));
    }
    html[data-theme="dark_cosmic"] .alert-card::after {
      background: linear-gradient(112deg, transparent 22%, rgba(233, 213, 255, 0.24) 48%, rgba(56, 189, 248, 0.2) 54%, transparent 74%);
    }
    html[data-theme="dark_cosmic"] .alert-title {
      background: linear-gradient(90deg, #faf5ff 15%, #d8b4fe 58%, #67e8f9 100%);
      -webkit-background-clip: text;
      background-clip: text;
      filter: drop-shadow(0 2px 12px rgba(168, 85, 247, 0.65));
    }
    html[data-theme="dark_cosmic"] .alert-crest-img {
      filter: drop-shadow(0 0 14px rgba(168, 85, 247, 0.72));
    }
    html[data-theme="dark_cosmic"] .alert-sublabel::before {
      background: linear-gradient(90deg, #c084fc, #22d3ee);
    }
    html[data-theme="dark_cosmic"] .minimap-cover {
      border-color: rgba(168, 85, 247, 0.48);
      box-shadow: 0 18px 42px rgba(0, 0, 0, 0.82), 0 0 30px rgba(147, 51, 234, 0.3), inset 0 1px 0 rgba(216, 180, 254, 0.16);
    }
    html[data-theme="dark_cosmic"] .minimap-radar-sweep {
      background: conic-gradient(from 0deg, rgba(192, 132, 252, 0.28) 0deg, rgba(34, 211, 238, 0.12) 42deg, transparent 75deg, transparent 360deg);
    }
    html[data-theme="dark_cosmic"] .minimap-badge {
      border-color: rgba(168, 85, 247, 0.52);
    }
    html[data-theme="dark_cosmic"] .minimap-handle {
      color: #f3e8ff;
    }
    html[data-theme="dark_cosmic"] .minimap-tagline,
    html[data-theme="dark_cosmic"] .reel-counter {
      color: #c084fc;
    }
    html[data-theme="dark_cosmic"] .queue-reel {
      border-color: rgba(168, 85, 247, 0.44);
      box-shadow: 0 22px 46px rgba(0, 0, 0, 0.82), 0 0 28px rgba(147, 51, 234, 0.28), inset 0 1px 0 rgba(216, 180, 254, 0.12);
    }
    html[data-theme="dark_cosmic"] .reel-header {
      background: linear-gradient(90deg, rgba(126, 34, 206, 0.34), rgba(10, 8, 24, 0.96));
      border-bottom-color: rgba(168, 85, 247, 0.3);
      color: #f3e8ff;
    }
    html[data-theme="dark_cosmic"] .reel-dot {
      background: #c084fc;
      box-shadow: 0 0 10px #a855f7;
    }

    html[data-theme="blood_moon"] .hud-pill {
      background: linear-gradient(135deg, rgba(24, 8, 12, 0.92), rgba(11, 5, 8, 0.88));
      box-shadow: 0 0 26px rgba(225, 29, 72, 0.25);
    }
    html[data-theme="blood_moon"] .hud-pill::before {
      background: linear-gradient(120deg, rgba(244, 63, 94, 0.74), rgba(220, 38, 38, 0.6) 45%, rgba(234, 179, 8, 0.54) 80%, rgba(244, 63, 94, 0.74));
    }
    html[data-theme="blood_moon"] .hud-pill::after {
      background: linear-gradient(105deg, transparent, rgba(251, 113, 133, 0.2) 50%, transparent);
    }
    html[data-theme="blood_moon"] .hud-emblem-wrap {
      background: radial-gradient(circle, rgba(225, 29, 72, 0.28), rgba(14, 5, 8, 0.45));
    }
    html[data-theme="blood_moon"] .hud-champ {
      background: linear-gradient(90deg, rgba(190, 18, 60, 0.38), rgba(234, 179, 8, 0.18));
      border-color: rgba(251, 113, 133, 0.56);
      color: #ffe4e6;
      text-shadow: 0 0 10px rgba(244, 63, 94, 0.6);
    }
    html[data-theme="blood_moon"] .hud-metric-val.cyan {
      color: #fda4af;
    }
    html[data-theme="blood_moon"] .alert-card {
      background: linear-gradient(135deg, rgba(28, 7, 12, 0.94), rgba(48, 9, 16, 0.9) 55%, rgba(12, 4, 7, 0.95));
      box-shadow: 0 0 34px rgba(225, 29, 72, 0.3);
    }
    html[data-theme="blood_moon"] .alert-card::before {
      background: linear-gradient(90deg, rgba(251, 113, 133, 0.9), rgba(225, 29, 72, 0.95) 45%, rgba(250, 204, 21, 0.8) 75%, rgba(251, 113, 133, 0.9));
    }
    html[data-theme="blood_moon"] .alert-card::after {
      background: linear-gradient(112deg, transparent 22%, rgba(255, 228, 230, 0.22) 48%, rgba(244, 63, 94, 0.22) 54%, transparent 74%);
    }
    html[data-theme="blood_moon"] .alert-title {
      background: linear-gradient(90deg, #fff1f2 15%, #fda4af 58%, #fde047 100%);
      -webkit-background-clip: text;
      background-clip: text;
      filter: drop-shadow(0 2px 12px rgba(225, 29, 72, 0.65));
    }
    html[data-theme="blood_moon"] .alert-crest-img {
      filter: drop-shadow(0 0 14px rgba(244, 63, 94, 0.72));
    }
    html[data-theme="blood_moon"] .alert-sublabel::before {
      background: linear-gradient(90deg, #f43f5e, #eab308);
    }
    html[data-theme="blood_moon"] .minimap-cover {
      border-color: rgba(244, 63, 94, 0.48);
      box-shadow: 0 18px 42px rgba(0, 0, 0, 0.82), 0 0 30px rgba(225, 29, 72, 0.3), inset 0 1px 0 rgba(254, 205, 211, 0.14);
    }
    html[data-theme="blood_moon"] .minimap-radar-sweep {
      background: conic-gradient(from 0deg, rgba(244, 63, 94, 0.28) 0deg, rgba(234, 179, 8, 0.1) 42deg, transparent 75deg, transparent 360deg);
    }
    html[data-theme="blood_moon"] .minimap-badge {
      border-color: rgba(244, 63, 94, 0.52);
    }
    html[data-theme="blood_moon"] .minimap-handle {
      color: #ffe4e6;
    }
    html[data-theme="blood_moon"] .minimap-tagline,
    html[data-theme="blood_moon"] .reel-counter {
      color: #fda4af;
    }
    html[data-theme="blood_moon"] .queue-reel {
      border-color: rgba(244, 63, 94, 0.44);
      box-shadow: 0 22px 46px rgba(0, 0, 0, 0.82), 0 0 28px rgba(225, 29, 72, 0.28), inset 0 1px 0 rgba(254, 205, 211, 0.12);
    }
    html[data-theme="blood_moon"] .reel-header {
      background: linear-gradient(90deg, rgba(190, 18, 60, 0.36), rgba(14, 5, 8, 0.96));
      border-bottom-color: rgba(244, 63, 94, 0.3);
      color: #ffe4e6;
    }
    html[data-theme="blood_moon"] .reel-dot {
      background: #fb7185;
      box-shadow: 0 0 10px #f43f5e;
    }

    html[data-theme="project"] .hud-pill {
      background: linear-gradient(135deg, rgba(14, 17, 24, 0.92), rgba(7, 9, 14, 0.88));
      box-shadow: 0 0 24px rgba(249, 115, 22, 0.24);
    }
    html[data-theme="project"] .hud-pill::before {
      background: linear-gradient(120deg, rgba(249, 115, 22, 0.78), rgba(6, 182, 212, 0.62) 50%, rgba(249, 115, 22, 0.78));
    }
    html[data-theme="project"] .hud-pill::after {
      background: linear-gradient(105deg, transparent, rgba(251, 146, 60, 0.22) 50%, transparent);
    }
    html[data-theme="project"] .hud-emblem-wrap {
      background: radial-gradient(circle, rgba(249, 115, 22, 0.26), rgba(10, 12, 18, 0.45));
    }
    html[data-theme="project"] .hud-champ {
      background: linear-gradient(90deg, rgba(234, 88, 12, 0.36), rgba(6, 182, 212, 0.22));
      border-color: rgba(251, 146, 60, 0.6);
      color: #ffedd5;
      text-shadow: 0 0 10px rgba(249, 115, 22, 0.58);
    }
    html[data-theme="project"] .hud-metric-val.cyan {
      color: #22d3ee;
    }
    html[data-theme="project"] .alert-card {
      background: linear-gradient(135deg, rgba(16, 18, 26, 0.94), rgba(32, 17, 12, 0.9) 55%, rgba(8, 11, 16, 0.95));
      box-shadow: 0 0 32px rgba(249, 115, 22, 0.26);
    }
    html[data-theme="project"] .alert-card::before {
      background: linear-gradient(90deg, rgba(249, 115, 22, 0.92), rgba(34, 211, 238, 0.85) 50%, rgba(249, 115, 22, 0.92));
    }
    html[data-theme="project"] .alert-card::after {
      background: linear-gradient(112deg, transparent 22%, rgba(255, 237, 213, 0.24) 48%, rgba(34, 211, 238, 0.22) 54%, transparent 74%);
    }
    html[data-theme="project"] .alert-title {
      background: linear-gradient(90deg, #ffffff 15%, #fdba74 55%, #22d3ee 100%);
      -webkit-background-clip: text;
      background-clip: text;
      filter: drop-shadow(0 2px 12px rgba(249, 115, 22, 0.62));
    }
    html[data-theme="project"] .alert-crest-img {
      filter: drop-shadow(0 0 14px rgba(249, 115, 22, 0.72));
    }
    html[data-theme="project"] .alert-sublabel::before {
      background: linear-gradient(90deg, #f97316, #22d3ee);
    }
    html[data-theme="project"] .minimap-cover {
      border-color: rgba(249, 115, 22, 0.5);
      box-shadow: 0 18px 42px rgba(0, 0, 0, 0.82), 0 0 28px rgba(249, 115, 22, 0.26), inset 0 1px 0 rgba(253, 186, 116, 0.14);
    }
    html[data-theme="project"] .minimap-radar-sweep {
      background: conic-gradient(from 0deg, rgba(249, 115, 22, 0.26) 0deg, rgba(34, 211, 238, 0.14) 42deg, transparent 75deg, transparent 360deg);
    }
    html[data-theme="project"] .minimap-badge {
      border-color: rgba(249, 115, 22, 0.52);
    }
    html[data-theme="project"] .minimap-handle {
      color: #ffedd5;
    }
    html[data-theme="project"] .minimap-tagline,
    html[data-theme="project"] .reel-counter {
      color: #fb923c;
    }
    html[data-theme="project"] .queue-reel {
      border-color: rgba(249, 115, 22, 0.44);
      box-shadow: 0 22px 46px rgba(0, 0, 0, 0.82), 0 0 26px rgba(249, 115, 22, 0.24), inset 0 1px 0 rgba(253, 186, 116, 0.12);
    }
    html[data-theme="project"] .reel-header {
      background: linear-gradient(90deg, rgba(234, 88, 12, 0.34), rgba(10, 13, 20, 0.96));
      border-bottom-color: rgba(249, 115, 22, 0.3);
      color: #ffedd5;
    }
    html[data-theme="project"] .reel-dot {
      background: #fb923c;
      box-shadow: 0 0 10px #f97316;
    }
  </style>
</head>
<body>
  <div class="stage">
    <!-- 1. Top-Left Live Telemetry Pill -->
    <div class="hud-shell">
      <div class="hud-pill" id="hud-pill">
        <div class="hud-emblem-wrap">
          <img id="hud-emblem-img" class="hud-emblem-img" src="/overlay-assets/hud-emblem.png" alt="HUD Emblem" />
        </div>
        <div class="hud-text" id="hud-text">
          <span class="hud-champ">LIVE</span>
          <span class="hud-sep"></span>
          <span class="hud-metric"><span class="hud-metric-label">KDA</span><span class="hud-metric-val">0 / 0 / 0</span></span>
          <span class="hud-sep"></span>
          <span class="hud-metric"><span class="hud-metric-label">W-L</span><span class="hud-metric-val cyan">0W - 0L</span></span>
        </div>
      </div>
    </div>

    <!-- 2. Top-Center Kinetic Milestone Alert Banner -->
    <div class="alert-wrapper" id="alert-wrapper" aria-live="polite">
      <div class="alert-card">
        <div class="alert-crest-wrap">
          <img class="alert-crest-img" src="/overlay-assets/alert-crest.png" alt="Milestone Crest" />
        </div>
        <div class="alert-body">
          <div class="alert-title" id="alert-title">IV — FOUR!</div>
          <div class="alert-sublabel" id="alert-sublabel">CLUTCH SURVIVAL</div>
        </div>
      </div>
    </div>

    <!-- 3. Bottom-Right Tactical Holographic Minimap Shield -->
    <div class="minimap-cover" id="minimap-cover">
      <img id="minimap-bg" class="minimap-bg" src="/overlay-assets/minimap-shield.png" alt="Minimap Tactical Shield" />
      <div class="minimap-radar-sweep"></div>
      <div class="minimap-badge">
        <div class="minimap-handle">@jnrgames1</div>
        <div class="minimap-tagline">Map Shield Active</div>
      </div>
    </div>

    <!-- 4. Queue / Lobby 9:16 Vertical Highlights Reel Dock -->
    <div class="queue-reel" id="queue-reel">
      <div class="reel-header">
        <span>QUEUE HIGHLIGHTS REEL</span>
        <span class="reel-dot"></span>
      </div>
      <div class="reel-frame">
        <video id="reel-video" autoplay muted playsinline></video>
      </div>
      <div class="reel-footer">
        <span>@jnrgames1</span>
        <span class="reel-counter">HIGHLIGHTS</span>
      </div>
    </div>
  </div>

  <script>
    (function () {
      const hudTextEl = document.getElementById("hud-text");
      const hudEmblemImg = document.getElementById("hud-emblem-img");
      const minimapBgImg = document.getElementById("minimap-bg");
      const alertWrapper = document.getElementById("alert-wrapper");
      const alertTitle = document.getElementById("alert-title");
      const alertSublabel = document.getElementById("alert-sublabel");
      const minimapCover = document.getElementById("minimap-cover");
      const queueReel = document.getElementById("queue-reel");
      const reelVideo = document.getElementById("reel-video");

      const KNOWN_THEMES = {
        high_noon: true,
        dark_cosmic: true,
        blood_moon: true,
        project: true,
      };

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
        alertSublabel.textContent = alert.sublabel || "CLUTCH SURVIVAL";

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
        const rawTheme = typeof state.overlay_theme === "string" ? state.overlay_theme.trim() : "";
        const theme = KNOWN_THEMES[rawTheme] ? rawTheme : "default";
        if (document.documentElement.dataset.theme !== theme) {
          document.documentElement.dataset.theme = theme;
        }
        const emblemSrc =
          theme === "default"
            ? "/overlay-assets/hud-emblem.png"
            : "/overlay-assets/themes/" + theme + "-emblem.png";
        const shieldSrc =
          theme === "default"
            ? "/overlay-assets/minimap-shield.png"
            : "/overlay-assets/themes/" + theme + "-shield.png";
        if (hudEmblemImg && hudEmblemImg.getAttribute("src") !== emblemSrc) {
          hudEmblemImg.setAttribute("src", emblemSrc);
        }
        if (minimapBgImg && minimapBgImg.getAttribute("src") !== shieldSrc) {
          minimapBgImg.setAttribute("src", shieldSrc);
        }

        const rawChamp = typeof state.active_champion === "string" ? state.active_champion.trim() : "";
        const champ = escapeHtml((rawChamp || "LIVE").toUpperCase());
        const wins = Number(state.session_wins || 0);
        const losses = Number(state.session_losses || 0);
        const k = Number(state.current_kills || 0);
        const d = Number(state.current_deaths || 0);
        const a = Number(state.current_assists || 0);

        hudTextEl.innerHTML =
          '<span class="hud-champ">' + champ + '</span>' +
          '<span class="hud-sep"></span>' +
          '<span class="hud-metric"><span class="hud-metric-label">KDA</span><span class="hud-metric-val">' + k + ' / ' + d + ' / ' + a + '</span></span>' +
          '<span class="hud-sep"></span>' +
          '<span class="hud-metric"><span class="hud-metric-label">W-L</span><span class="hud-metric-val cyan">' + wins + 'W - ' + losses + 'L</span></span>';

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
