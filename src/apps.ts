import { Application, getApplications } from "@raycast/api";

export interface InstalledApp {
  bundleId: string;
  name: string;
  path: string;
}

/**
 * Loads installed macOS applications with valid bundle IDs, deduplicated and sorted by name.
 */
export async function loadInstalledApps(): Promise<InstalledApp[]> {
  const apps: Application[] = await getApplications();
  const byBundle = new Map<string, InstalledApp>();

  for (const app of apps) {
    if (!app.bundleId) continue;
    if (!byBundle.has(app.bundleId)) {
      byBundle.set(app.bundleId, {
        bundleId: app.bundleId,
        name: app.name,
        path: app.path,
      });
    }
  }

  return [...byBundle.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function parseCommaList(input: string): string[] {
  return input
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}
