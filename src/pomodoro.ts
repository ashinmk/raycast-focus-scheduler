import {
  completeFocusSession,
  sendSystemNotification,
  startFocusSession,
} from "./focus-control";
import {
  formatTimestampTime,
  getActiveWindow,
  getLocalDateKey,
} from "./schedule";
import {
  appendPomodoroLogEntry,
  loadRuntimeState,
  loadSettings,
  saveRuntimeState,
} from "./storage";
import {
  ActivePomodoro,
  ActiveWindowInfo,
  PomodoroAllowlist,
  PomodoroLogEntry,
  RuntimeState,
  SchedulerSettings,
} from "./types";

export function hasPomodoroAllowlist(
  pomo: ActivePomodoro | null | undefined,
): boolean {
  if (!pomo?.allowlist) return false;
  return (
    pomo.allowlist.apps.length > 0 ||
    pomo.allowlist.websites.length > 0 ||
    pomo.allowlist.categories.length > 0
  );
}

export async function startAllowlistFocusForPomodoro(
  pomo: ActivePomodoro,
  remainingSeconds: number,
): Promise<void> {
  if (!pomo.allowlist) return;
  await startFocusSession(
    {
      goal: pomo.goal,
      mode: "allow",
      categories: pomo.allowlist.categories,
      apps: pomo.allowlist.apps,
      websites: pomo.allowlist.websites,
    },
    Math.max(60, Math.round(remainingSeconds)),
  );
}

export async function restoreFocusAfterAllowlist(
  settings: SchedulerSettings,
  activeWindow: ActiveWindowInfo | null,
  nowMs: number,
): Promise<void> {
  if (activeWindow) {
    const remainingWindowSec = Math.max(
      60,
      Math.round((activeWindow.endTimestamp - nowMs) / 1000),
    );
    await startFocusSession(settings.focus, remainingWindowSec);
  } else {
    await completeFocusSession();
  }
}

export function getPomodoroRemainingMs(
  pomo: ActivePomodoro,
  nowMs: number = Date.now(),
): number {
  if (pomo.pausedAt !== null && pomo.remainingMsWhenPaused !== null) {
    return Math.max(0, pomo.remainingMsWhenPaused);
  }
  return Math.max(0, pomo.endsAt - nowMs);
}

export function getPomodoroElapsedMs(
  pomo: ActivePomodoro,
  nowMs: number = Date.now(),
): number {
  if (pomo.pausedAt !== null) {
    return Math.max(0, pomo.accumulatedActiveMs);
  }
  return Math.max(
    0,
    pomo.accumulatedActiveMs + Math.max(0, nowMs - pomo.lastResumedAt),
  );
}

export function pausePomodoroInPlace(
  pomo: ActivePomodoro,
  nowMs: number,
  byUnblockBreak: boolean,
): boolean {
  if (pomo.pausedAt !== null) return false;
  const elapsedThisSegment = Math.max(0, nowMs - pomo.lastResumedAt);
  pomo.accumulatedActiveMs += elapsedThisSegment;
  pomo.remainingMsWhenPaused = Math.max(0, pomo.endsAt - nowMs);
  pomo.pausedAt = nowMs;
  pomo.pausedByUnblockBreak = byUnblockBreak;
  return true;
}

export function resumePomodoroInPlace(
  pomo: ActivePomodoro,
  nowMs: number,
): boolean {
  if (pomo.pausedAt === null) return false;
  const remainingMs = pomo.remainingMsWhenPaused ?? 0;
  pomo.pausedAt = null;
  pomo.remainingMsWhenPaused = null;
  pomo.pausedByUnblockBreak = false;
  pomo.lastResumedAt = nowMs;
  pomo.endsAt = nowMs + remainingMs;
  return true;
}

export async function reconcilePomodoroInState(
  state: RuntimeState,
  settings: SchedulerSettings,
  activeWindow: ActiveWindowInfo | null,
  now: Date = new Date(),
): Promise<boolean> {
  const pomo = state.activePomodoro;
  if (!pomo || pomo.pausedAt !== null) return false;

  const nowMs = now.getTime();
  if (nowMs < pomo.endsAt) return false;

  state.activePomodoro = null;

  if (pomo.kind === "sprint") {
    const totalActiveMs =
      pomo.accumulatedActiveMs + Math.max(0, pomo.endsAt - pomo.lastResumedAt);
    const actualMinutes = Math.max(1, Math.round(totalActiveMs / 60_000));

    await appendPomodoroLogEntry({
      id: pomo.id,
      dateKey: getLocalDateKey(new Date(pomo.endsAt)),
      goal: pomo.goal,
      tag: pomo.tag,
      plannedMinutes: pomo.plannedMinutes,
      actualMinutes,
      startedAt: pomo.startedAt,
      endedAt: pomo.endsAt,
      status: "completed",
    });

    if (hasPomodoroAllowlist(pomo)) {
      await restoreFocusAfterAllowlist(settings, activeWindow, nowMs);
    } else if (pomo.startedFocusExternally && !activeWindow) {
      await completeFocusSession();
    }

    await sendSystemNotification(
      "Pomodoro Complete",
      hasPomodoroAllowlist(pomo) && activeWindow
        ? `Logged ${actualMinutes}m: ${pomo.goal}. Scheduled Focus restored.`
        : `Logged ${actualMinutes}m: ${pomo.goal}`,
      settings.notificationsEnabled,
    );
  } else {
    await sendSystemNotification(
      "Pomodoro Rest Over",
      "Screen-away rest finished. Ready for your next sprint!",
      settings.notificationsEnabled,
    );
  }

  return true;
}

export interface StartSprintOptions {
  goal: string;
  durationMinutes: number;
  tag?: string;
  startFocusOutsideSchedule: boolean;
  allowlist?: PomodoroAllowlist;
}

export async function startPomodoroSprint(
  options: StartSprintOptions,
  now: Date = new Date(),
): Promise<ActivePomodoro> {
  const settings = await loadSettings();
  const state = await loadRuntimeState(now);
  const activeWindow = getActiveWindow(settings, now);
  const nowMs = now.getTime();

  const durationMinutes = Math.max(
    1,
    Math.min(240, Math.round(options.durationMinutes)),
  );
  const goal = options.goal.trim() || "Focused Sprint";
  const tag = options.tag?.trim() || undefined;

  const cleanedAllowlist: PomodoroAllowlist | undefined =
    options.allowlist &&
    (options.allowlist.apps.length > 0 ||
      options.allowlist.websites.length > 0 ||
      options.allowlist.categories.length > 0)
      ? {
          presetName: options.allowlist.presetName,
          apps: options.allowlist.apps.map((a) => a.trim()).filter(Boolean),
          websites: options.allowlist.websites
            .map((w) => w.trim())
            .filter(Boolean),
          categories: options.allowlist.categories
            .map((c) => c.trim())
            .filter(Boolean),
        }
      : undefined;

  const shouldStartExternalFocus =
    !activeWindow &&
    (Boolean(cleanedAllowlist) || options.startFocusOutsideSchedule);

  const pomo: ActivePomodoro = {
    id: `pomo-${nowMs}`,
    kind: "sprint",
    goal,
    tag,
    plannedMinutes: durationMinutes,
    startedAt: nowMs,
    endsAt: nowMs + durationMinutes * 60_000,
    pausedAt: null,
    remainingMsWhenPaused: null,
    pausedByUnblockBreak: false,
    accumulatedActiveMs: 0,
    lastResumedAt: nowMs,
    startedFocusExternally: shouldStartExternalFocus,
    allowlist: cleanedAllowlist,
  };

  const onUnblockBreak = Boolean(state.activeBreak && activeWindow);
  if (onUnblockBreak) {
    pausePomodoroInPlace(pomo, nowMs, true);
  }

  state.activePomodoro = pomo;
  await saveRuntimeState(state);

  if (!onUnblockBreak) {
    if (cleanedAllowlist) {
      await startAllowlistFocusForPomodoro(pomo, durationMinutes * 60);
    } else if (shouldStartExternalFocus) {
      await startFocusSession(
        { ...settings.focus, goal },
        durationMinutes * 60,
      );
    }
  }

  await sendSystemNotification(
    "Pomodoro Sprint Started",
    cleanedAllowlist
      ? `${durationMinutes}m (Allowlist) — ${goal}`
      : `${durationMinutes}m — ${goal}`,
    settings.notificationsEnabled,
  );

  return pomo;
}

export async function startPomodoroRest(
  durationMinutes: number,
  now: Date = new Date(),
): Promise<ActivePomodoro> {
  const settings = await loadSettings();
  const state = await loadRuntimeState(now);
  const nowMs = now.getTime();
  const minutes = Math.max(1, Math.min(60, Math.round(durationMinutes)));

  const rest: ActivePomodoro = {
    id: `rest-${nowMs}`,
    kind: "rest",
    goal: "Screen-away Rest",
    plannedMinutes: minutes,
    startedAt: nowMs,
    endsAt: nowMs + minutes * 60_000,
    pausedAt: null,
    remainingMsWhenPaused: null,
    pausedByUnblockBreak: false,
    accumulatedActiveMs: 0,
    lastResumedAt: nowMs,
    startedFocusExternally: false,
  };

  state.activePomodoro = rest;
  await saveRuntimeState(state);

  await sendSystemNotification(
    "Pomodoro Rest Started",
    `${minutes}m screen-away rest (blocked sites stay blocked).`,
    settings.notificationsEnabled,
  );

  return rest;
}

export async function pauseActivePomodoro(
  now: Date = new Date(),
): Promise<void> {
  const settings = await loadSettings();
  const state = await loadRuntimeState(now);
  const activeWindow = getActiveWindow(settings, now);
  const nowMs = now.getTime();
  const pomo = state.activePomodoro;
  if (!pomo) return;

  if (pausePomodoroInPlace(pomo, nowMs, false)) {
    await saveRuntimeState(state);
    if (hasPomodoroAllowlist(pomo)) {
      if (activeWindow && !state.activeBreak) {
        // Restore scheduled 9-5 block Focus while the allowlist sprint is paused
        await restoreFocusAfterAllowlist(settings, activeWindow, nowMs);
      } else if (!activeWindow) {
        await completeFocusSession();
      }
    } else if (pomo.startedFocusExternally && !activeWindow) {
      await completeFocusSession();
    }
  }
}

export async function resumeActivePomodoro(
  now: Date = new Date(),
): Promise<void> {
  const settings = await loadSettings();
  const state = await loadRuntimeState(now);
  const activeWindow = getActiveWindow(settings, now);
  const nowMs = now.getTime();
  const pomo = state.activePomodoro;
  if (!pomo) return;

  if (resumePomodoroInPlace(pomo, nowMs)) {
    await saveRuntimeState(state);
    if (hasPomodoroAllowlist(pomo)) {
      if (!state.activeBreak) {
        const remainingSec = Math.max(
          60,
          Math.round(getPomodoroRemainingMs(pomo, nowMs) / 1000),
        );
        await startAllowlistFocusForPomodoro(pomo, remainingSec);
      }
    } else if (pomo.startedFocusExternally && !activeWindow) {
      const remainingSec = Math.max(
        60,
        Math.round(getPomodoroRemainingMs(pomo, nowMs) / 1000),
      );
      await startFocusSession(
        { ...settings.focus, goal: pomo.goal },
        remainingSec,
      );
    }
  }
}

export async function extendActivePomodoro(
  extraMinutes: number,
  now: Date = new Date(),
): Promise<void> {
  const state = await loadRuntimeState(now);
  const pomo = state.activePomodoro;
  if (!pomo) return;

  const nowMs = now.getTime();
  const extraMs = Math.max(1, extraMinutes) * 60_000;
  pomo.plannedMinutes += extraMinutes;
  if (pomo.pausedAt !== null && pomo.remainingMsWhenPaused !== null) {
    pomo.remainingMsWhenPaused += extraMs;
  } else {
    pomo.endsAt += extraMs;
  }
  await saveRuntimeState(state);

  if (
    pomo.pausedAt === null &&
    hasPomodoroAllowlist(pomo) &&
    !state.activeBreak
  ) {
    const remainingSec = Math.max(
      60,
      Math.round(getPomodoroRemainingMs(pomo, nowMs) / 1000),
    );
    await startAllowlistFocusForPomodoro(pomo, remainingSec);
  }
}

export async function finishPomodoroEarly(
  now: Date = new Date(),
): Promise<PomodoroLogEntry | null> {
  const settings = await loadSettings();
  const state = await loadRuntimeState(now);
  const activeWindow = getActiveWindow(settings, now);
  const pomo = state.activePomodoro;
  if (!pomo) return null;

  const nowMs = now.getTime();
  state.activePomodoro = null;
  await saveRuntimeState(state);

  if (hasPomodoroAllowlist(pomo)) {
    if (!state.activeBreak) {
      await restoreFocusAfterAllowlist(settings, activeWindow, nowMs);
    }
  } else if (pomo.startedFocusExternally && !activeWindow) {
    await completeFocusSession();
  }

  if (pomo.kind !== "sprint") {
    return null;
  }

  const elapsedMs = getPomodoroElapsedMs(pomo, nowMs);
  const actualMinutes = Math.max(1, Math.round(elapsedMs / 60_000));
  const entry: PomodoroLogEntry = {
    id: pomo.id,
    dateKey: getLocalDateKey(now),
    goal: pomo.goal,
    tag: pomo.tag,
    plannedMinutes: pomo.plannedMinutes,
    actualMinutes,
    startedAt: pomo.startedAt,
    endedAt: nowMs,
    status: "completed-early",
  };

  await appendPomodoroLogEntry(entry);
  await sendSystemNotification(
    "Pomodoro Logged",
    `Logged ${actualMinutes}m (early): ${pomo.goal}`,
    settings.notificationsEnabled,
  );

  return entry;
}

export async function discardActivePomodoro(
  now: Date = new Date(),
): Promise<void> {
  const settings = await loadSettings();
  const state = await loadRuntimeState(now);
  const activeWindow = getActiveWindow(settings, now);
  const pomo = state.activePomodoro;
  if (!pomo) return;

  const nowMs = now.getTime();
  state.activePomodoro = null;
  await saveRuntimeState(state);

  if (hasPomodoroAllowlist(pomo)) {
    if (!state.activeBreak) {
      await restoreFocusAfterAllowlist(settings, activeWindow, nowMs);
    }
  } else if (pomo.startedFocusExternally && !activeWindow) {
    await completeFocusSession();
  }
}

export function countTodayDeepWorkSprints(
  entries: PomodoroLogEntry[],
  todayKey: string = getLocalDateKey(),
): number {
  return entries.filter(
    (e) =>
      e.dateKey === todayKey &&
      (e.tag?.trim().toLowerCase() ?? "") === "deep work",
  ).length;
}

export function formatPomodoroLogMarkdown(
  entries: PomodoroLogEntry[],
  heading: string,
): string {
  const totalMinutes = entries.reduce((sum, e) => sum + e.actualMinutes, 0);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  const totalLabel = hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;

  const lines = [
    `# ${heading}`,
    ``,
    `**Sessions:** ${entries.length} • **Total Focus:** ${totalLabel}`,
    ``,
  ];

  const byDate = new Map<string, PomodoroLogEntry[]>();
  for (const entry of entries) {
    const list = byDate.get(entry.dateKey) ?? [];
    list.push(entry);
    byDate.set(entry.dateKey, list);
  }

  for (const [dateKey, dayEntries] of byDate.entries()) {
    const dayMins = dayEntries.reduce((sum, e) => sum + e.actualMinutes, 0);
    lines.push(`## ${dateKey} (${dayMins}m)`);
    for (const e of dayEntries) {
      const tagPart = e.tag ? ` \`${e.tag}\`` : "";
      const earlyPart =
        e.status === "completed-early"
          ? ` _(early, planned ${e.plannedMinutes}m)_`
          : "";
      lines.push(
        `- **${formatTimestampTime(e.startedAt)}–${formatTimestampTime(e.endedAt)}** (${e.actualMinutes}m) — ${e.goal}${tagPart}${earlyPart}`,
      );
    }
    lines.push(``);
  }

  return lines.join("\n").trim();
}

export function formatPomodoroLogCsv(entries: PomodoroLogEntry[]): string {
  const escapeCsv = (val: string) => {
    if (/[",\n]/.test(val)) {
      return `"${val.replace(/"/g, '""')}"`;
    }
    return val;
  };

  const header =
    "date,start_time,end_time,goal,tag,planned_minutes,actual_minutes,status";
  const rows = entries.map((e) =>
    [
      e.dateKey,
      formatTimestampTime(e.startedAt),
      formatTimestampTime(e.endedAt),
      escapeCsv(e.goal),
      escapeCsv(e.tag ?? ""),
      String(e.plannedMinutes),
      String(e.actualMinutes),
      e.status,
    ].join(","),
  );
  return [header, ...rows].join("\n");
}
