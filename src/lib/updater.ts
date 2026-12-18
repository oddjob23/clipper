import { getVersion } from "@tauri-apps/api/app";
import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";
import { isTauriRuntime } from "./bridge";

export interface AvailableAppUpdate {
  version: string;
  currentVersion: string;
  notes: string;
  install: (onProgress?: (percent: number | null) => void) => Promise<void>;
}

export async function getCurrentAppVersion(): Promise<string> {
  if (!isTauriRuntime()) {
    return "0.1.0";
  }
  try {
    return await getVersion();
  } catch {
    return "0.1.0";
  }
}

export async function checkForAppUpdate(): Promise<AvailableAppUpdate | null> {
  if (!isTauriRuntime()) {
    return null;
  }

  const update = await check();
  if (!update) {
    return null;
  }

  return {
    version: update.version,
    currentVersion: update.currentVersion,
    notes: update.body ?? "",
    install: async (onProgress) => {
      let totalBytes = 0;
      let downloadedBytes = 0;
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") {
          totalBytes = event.data.contentLength ?? 0;
          downloadedBytes = 0;
          onProgress?.(totalBytes > 0 ? 0 : null);
        } else if (event.event === "Progress") {
          downloadedBytes += event.data.chunkLength;
          if (totalBytes > 0) {
            const pct = Math.min(
              100,
              Math.round((downloadedBytes / totalBytes) * 100)
            );
            onProgress?.(pct);
          }
        } else if (event.event === "Finished") {
          onProgress?.(100);
        }
      });
      await relaunch();
    },
  };
}
