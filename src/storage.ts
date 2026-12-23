import { LocalStorage } from "@raycast/api";
import { getLocalDateKey } from "./schedule";
import {
  AllowlistPreset,
  PomodoroLogEntry,
  RuntimeState,
  SchedulerSettings,
} from "./types";

const SETTINGS_KEY = "focus-scheduler:settings:v1";
const STATE_KEY = "focus-scheduler:state:v1";
const POMODORO_LOG_KEY = "focus-scheduler:pomodoro-log:v1";
const ALLOWLIST_PRESETS_KEY = "focus-scheduler:allowlist-presets:v1";
const POC_TEST_SEEDED_KEY = "focus-scheduler:poc-test-seeded:v1";

export function createDefaultSettings(): SchedulerSettings {
  return {
    enabled: true,
    skipDate: null,
    rules: [
      {
        id: "default-workdays",
        label: "Workdays",
        days: [1, 2, 3, 4, 5],
        startTime: "09:00",
        endTime: "17:00",
        enabled: true,
      },
    ],
    focus: {
      goal: "Scheduled Focus",
      mode: "block",
      categories: ["social", "news"],
    },
    dailyUnblockLimit: 3,
    breakDurationMinutes: 10,
    dailyDeepWorkGoal: 2,
    lockEditsDuringFocus: true,
    notificationsEnabled: true,
  };
}

export function createDefaultRuntimeState(
  dateKey: string = getLocalDateKey(),
): RuntimeState {
  return {
    dateKey,
    unblocksUsedToday: 0,
    todayBreaks: [],
    sessionActive: false,
    currentWindowEnd: null,
    currentRuleLabel: null,
    activeBreak: null,
    activePomodoro: null,
  };
}

export async function loadSettings(): Promise<SchedulerSettings> {
  const raw = await LocalStorage.getItem<string>(SETTINGS_KEY);
  if (!raw) {
    const defaults = createDefaultSettings();
    await saveSettings(defaults);
    return defaults;
  }

  try {
    const parsed = JSON.parse(raw) as Partial<SchedulerSettings>;
    const defaults = createDefaultSettings();
    const loadedRules = Array.isArray(parsed.rules)
      ? parsed.rules
      : defaults.rules;
    const cleanedRules = loadedRules.filter(
      (r) => !r.id.startsWith("poc-test-"),
    );

    const settings: SchedulerSettings = {
      ...defaults,
      ...parsed,
      focus: {
        ...defaults.focus,
        ...(parsed.focus ?? {}),
        categories: Array.isArray(parsed.focus?.categories)
          ? parsed.focus.categories
          : defaults.focus.categories,
      },
      rules: cleanedRules,
    };

    // Clean up any leftover PoC test rules automatically
    if (cleanedRules.length !== loadedRules.length) {
      await saveSettings(settings);
      await LocalStorage.removeItem(POC_TEST_SEEDED_KEY);
    }

    return settings;
  } catch {
    const defaults = createDefaultSettings();
    await saveSettings(defaults);
    return defaults;
  }
}

export async function saveSettings(settings: SchedulerSettings): Promise<void> {
  await LocalStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

export async function loadRuntimeState(
  now: Date = new Date(),
): Promise<RuntimeState> {
  const todayKey = getLocalDateKey(now);
  const raw = await LocalStorage.getItem<string>(STATE_KEY);
  if (!raw) {
    const fresh = createDefaultRuntimeState(todayKey);
    await saveRuntimeState(fresh);
    return fresh;
  }

  try {
    const parsed = JSON.parse(raw) as Partial<RuntimeState>;
    const base = createDefaultRuntimeState(todayKey);
    const state: RuntimeState = {
      ...base,
      ...parsed,
      todayBreaks: Array.isArray(parsed.todayBreaks) ? parsed.todayBreaks : [],
    };

    // Rollover daily unblock counter at local midnight
    if (state.dateKey !== todayKey) {
      state.dateKey = todayKey;
      state.unblocksUsedToday = 0;
      state.todayBreaks = [];
      await saveRuntimeState(state);
    }

    return state;
  } catch {
    const fresh = createDefaultRuntimeState(todayKey);
    await saveRuntimeState(fresh);
    return fresh;
  }
}

export async function saveRuntimeState(state: RuntimeState): Promise<void> {
  await LocalStorage.setItem(STATE_KEY, JSON.stringify(state));
}

export async function loadPomodoroLog(): Promise<PomodoroLogEntry[]> {
  const raw = await LocalStorage.getItem<string>(POMODORO_LOG_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PomodoroLogEntry[]) : [];
  } catch {
    return [];
  }
}

export async function savePomodoroLog(
  entries: PomodoroLogEntry[],
): Promise<void> {
  await LocalStorage.setItem(POMODORO_LOG_KEY, JSON.stringify(entries));
}

export async function appendPomodoroLogEntry(
  entry: PomodoroLogEntry,
): Promise<PomodoroLogEntry[]> {
  const existing = await loadPomodoroLog();
  const updated = [entry, ...existing];
  await savePomodoroLog(updated);
  return updated;
}

export async function deletePomodoroLogEntry(
  id: string,
): Promise<PomodoroLogEntry[]> {
  const existing = await loadPomodoroLog();
  const updated = existing.filter((e) => e.id !== id);
  await savePomodoroLog(updated);
  return updated;
}

export async function loadAllowlistPresets(): Promise<AllowlistPreset[]> {
  const raw = await LocalStorage.getItem<string>(ALLOWLIST_PRESETS_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AllowlistPreset[]) : [];
  } catch {
    return [];
  }
}

export async function saveAllowlistPresets(
  presets: AllowlistPreset[],
): Promise<void> {
  await LocalStorage.setItem(ALLOWLIST_PRESETS_KEY, JSON.stringify(presets));
}

export async function upsertAllowlistPreset(
  preset: AllowlistPreset,
): Promise<AllowlistPreset[]> {
  const existing = await loadAllowlistPresets();
  const idx = existing.findIndex((p) => p.id === preset.id);
  const updated =
    idx >= 0
      ? existing.map((p) => (p.id === preset.id ? preset : p))
      : [...existing, preset];
  await saveAllowlistPresets(updated);
  return updated;
}

export async function deleteAllowlistPreset(
  id: string,
): Promise<AllowlistPreset[]> {
  const existing = await loadAllowlistPresets();
  const updated = existing.filter((p) => p.id !== id);
  await saveAllowlistPresets(updated);
  return updated;
}
