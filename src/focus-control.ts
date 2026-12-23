import { open } from "@raycast/api";
import { execFile } from "child_process";
import { promisify } from "util";
import { FocusConfig } from "./types";

const execFileAsync = promisify(execFile);

/**
 * Opens a Raycast deeplink in the background (`open -g`) so scheduled transitions
 * do not steal keyboard focus from the active macOS app.
 */
async function openDeeplinkSilently(url: string): Promise<void> {
  try {
    await execFileAsync("/usr/bin/open", ["-g", url]);
  } catch {
    await open(url);
  }
}

export function buildStartFocusUrl(
  config: FocusConfig,
  durationSeconds: number,
): string {
  const params = new URLSearchParams();
  const goal = config.goal.trim() || "Scheduled Focus";
  params.set("goal", goal);
  params.set("mode", config.mode);
  params.set("duration", String(Math.max(60, Math.round(durationSeconds))));

  const cleanedCategories = config.categories
    .map((c) => c.trim())
    .filter(Boolean);
  if (cleanedCategories.length > 0) {
    params.set("categories", cleanedCategories.join(","));
  }

  const cleanedApps = (config.apps ?? []).map((a) => a.trim()).filter(Boolean);
  if (cleanedApps.length > 0) {
    params.set("apps", cleanedApps.join(","));
  }

  const cleanedWebsites = (config.websites ?? [])
    .map((w) => w.trim())
    .filter(Boolean);
  if (cleanedWebsites.length > 0) {
    params.set("websites", cleanedWebsites.join(","));
  }

  return `raycast://focus/start?${params.toString()}`;
}

export async function startFocusSession(
  config: FocusConfig,
  durationSeconds: number,
): Promise<void> {
  const url = buildStartFocusUrl(config, durationSeconds);
  await openDeeplinkSilently(url);
}

export async function completeFocusSession(): Promise<void> {
  await openDeeplinkSilently("raycast://focus/complete");
}

/**
 * Displays a native macOS notification using osascript with argv arguments
 * (avoids shell escaping issues and works during background menu-bar refreshes).
 */
export async function sendSystemNotification(
  title: string,
  message: string,
  enabled: boolean,
): Promise<void> {
  if (!enabled) return;
  try {
    await execFileAsync("/usr/bin/osascript", [
      "-e",
      "on run argv\ndisplay notification (item 2 of argv) with title (item 1 of argv)\nend run",
      title,
      message,
    ]);
  } catch {
    // Notification delivery is best-effort; never fail state transitions if osascript errors.
  }
}
