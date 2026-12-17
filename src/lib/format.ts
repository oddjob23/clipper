import type { PlayTag } from "../types/contracts";

export const PLAY_TAG_LABELS: Record<PlayTag, string> = {
  curtain_call: "Curtain Call",
  solo1v1: "1v1 Solo",
  multikill: "Multikill",
  clutch_low_hp: "Clutch <20%",
  objective_steal: "Objective Steal",
  manual_bookmark: "Bookmarked",
  recovered: "Recovered",
};

export function formatSeconds(sec: number): string {
  const safe = Math.max(0, sec);
  return `${safe.toFixed(1)}s`;
}

export function formatClockDuration(sec: number): string {
  const total = Math.max(0, Math.round(sec));
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${mins}:${rem.toString().padStart(2, "0")}`;
}

export function formatTagLabel(tag: PlayTag): string {
  return PLAY_TAG_LABELS[tag] ?? tag;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }
  try {
    const el = document.createElement("textarea");
    el.value = text;
    el.setAttribute("readonly", "");
    el.style.position = "fixed";
    el.style.opacity = "0";
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}
