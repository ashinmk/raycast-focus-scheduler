import {
  completeFocusSession,
  sendSystemNotification,
  startFocusSession,
} from "./focus-control";
import {
  getPomodoroRemainingMs,
  hasPomodoroAllowlist,
  pausePomodoroInPlace,
  reconcilePomodoroInState,
  resumePomodoroInPlace,
  startAllowlistFocusForPomodoro,
} from "./pomodoro";
import { formatTimestampTime, getActiveWindow } from "./schedule";
import { loadRuntimeState, loadSettings, saveRuntimeState } from "./storage";
import { ActiveWindowInfo, RuntimeState, SchedulerSettings } from "./types";

export interface ReconcileResult {
  settings: SchedulerSettings;
  state: RuntimeState;
  activeWindow: ActiveWindowInfo | null;
}

/**
 * Reconciles the persisted schedule state with the current clock time and triggers
 * Raycast Focus deeplinks + notifications when transitioning between states.
 */
export async function reconcileSchedule(
  now: Date = new Date(),
): Promise<ReconcileResult> {
  const settings = await loadSettings();
  const state = await loadRuntimeState(now);
  const activeWindow = getActiveWindow(settings, now);
  const nowMs = now.getTime();

  let changed = false;

  if (state.activeBreak) {
    const breakEnded = nowMs >= state.activeBreak.endsAt;

    if (!activeWindow) {
      finalizeLatestBreak(state, nowMs, false);
      state.activeBreak = null;
      if (state.activePomodoro?.pausedByUnblockBreak) {
        resumePomodoroInPlace(state.activePomodoro, nowMs);
      }
      state.sessionActive = false;
      state.currentWindowEnd = null;
      state.currentRuleLabel = null;
      changed = true;
      await completeFocusSession();
      await sendSystemNotification(
        "Focus Window Complete",
        "Your scheduled focus window has ended.",
        settings.notificationsEnabled,
      );
    } else if (breakEnded) {
      finalizeLatestBreak(state, nowMs, false);
      state.activeBreak = null;
      if (state.activePomodoro?.pausedByUnblockBreak) {
        resumePomodoroInPlace(state.activePomodoro, nowMs);
      }
      const remainingSeconds = Math.max(
        60,
        Math.round((activeWindow.endTimestamp - nowMs) / 1000),
      );
      state.sessionActive = true;
      state.currentWindowEnd = activeWindow.endTimestamp;
      state.currentRuleLabel = activeWindow.ruleLabels.join(" + ");
      changed = true;

      if (
        state.activePomodoro &&
        state.activePomodoro.pausedAt === null &&
        hasPomodoroAllowlist(state.activePomodoro)
      ) {
        const pomoSec = Math.max(
          60,
          Math.round(
            getPomodoroRemainingMs(state.activePomodoro, nowMs) / 1000,
          ),
        );
        await startAllowlistFocusForPomodoro(state.activePomodoro, pomoSec);
      } else {
        await startFocusSession(settings.focus, remainingSeconds);
      }

      await sendSystemNotification(
        "Break Ended — Focus Resumed",
        `Focus is back on until ${formatTimestampTime(activeWindow.endTimestamp)}.`,
        settings.notificationsEnabled,
      );
    } else if (
      !state.activeBreak.warningSent &&
      state.activeBreak.endsAt - nowMs <= 75_000
    ) {
      state.activeBreak.warningSent = true;
      changed = true;
      await sendSystemNotification(
        "Break Ending Soon",
        "Focus will resume in about 1 minute.",
        settings.notificationsEnabled,
      );
    }
  } else if (activeWindow) {
    const remainingSeconds = Math.max(
      60,
      Math.round((activeWindow.endTimestamp - nowMs) / 1000),
    );
    const label = activeWindow.ruleLabels.join(" + ");
    const inAllowlistPomo = Boolean(
      state.activePomodoro &&
      state.activePomodoro.pausedAt === null &&
      hasPomodoroAllowlist(state.activePomodoro),
    );

    if (!state.sessionActive) {
      state.sessionActive = true;
      state.currentWindowEnd = activeWindow.endTimestamp;
      state.currentRuleLabel = label;
      changed = true;

      if (!inAllowlistPomo) {
        await startFocusSession(settings.focus, remainingSeconds);
      }
      await sendSystemNotification(
        "Focus Started",
        `${label} is active until ${formatTimestampTime(activeWindow.endTimestamp)}.`,
        settings.notificationsEnabled,
      );
    } else if (
      state.currentWindowEnd !== null &&
      activeWindow.endTimestamp > state.currentWindowEnd
    ) {
      state.currentWindowEnd = activeWindow.endTimestamp;
      state.currentRuleLabel = label;
      changed = true;
      if (!inAllowlistPomo) {
        await startFocusSession(settings.focus, remainingSeconds);
      }
    }
  } else if (state.sessionActive) {
    state.sessionActive = false;
    state.currentWindowEnd = null;
    state.currentRuleLabel = null;
    changed = true;

    await completeFocusSession();
    await sendSystemNotification(
      "Focus Window Complete",
      "Your scheduled focus window has ended.",
      settings.notificationsEnabled,
    );
  }

  const pomoChanged = await reconcilePomodoroInState(
    state,
    settings,
    activeWindow,
    now,
  );

  if (changed || pomoChanged) {
    await saveRuntimeState(state);
  }

  return { settings, state, activeWindow };
}

export async function startUnblockBreak(
  reason: string,
  now: Date = new Date(),
): Promise<ReconcileResult> {
  const { settings, state, activeWindow } = await reconcileSchedule(now);

  if (!activeWindow) {
    throw new Error("No scheduled focus window is active right now.");
  }
  if (state.activeBreak) {
    throw new Error("You are already on an unblock break.");
  }
  const remaining = settings.dailyUnblockLimit - state.unblocksUsedToday;
  if (remaining <= 0) {
    throw new Error(
      `Daily unblock limit reached (${settings.dailyUnblockLimit}/${settings.dailyUnblockLimit}).`,
    );
  }

  const nowMs = now.getTime();
  const durationMs = Math.max(1, settings.breakDurationMinutes) * 60_000;
  const endsAt = Math.min(nowMs + durationMs, activeWindow.endTimestamp);
  const cleanedReason = reason.trim() || "Quick break";

  state.unblocksUsedToday += 1;
  state.activeBreak = {
    startedAt: nowMs,
    endsAt,
    reason: cleanedReason,
    warningSent: endsAt - nowMs <= 75_000,
  };
  state.todayBreaks.push({
    startedAt: nowMs,
    reason: cleanedReason,
  });

  if (
    state.activePomodoro &&
    state.activePomodoro.kind === "sprint" &&
    state.activePomodoro.pausedAt === null
  ) {
    pausePomodoroInPlace(state.activePomodoro, nowMs, true);
  }

  await saveRuntimeState(state);
  await completeFocusSession();

  const remainingAfter = Math.max(
    0,
    settings.dailyUnblockLimit - state.unblocksUsedToday,
  );
  await sendSystemNotification(
    "Focus Paused for Break",
    `Unblocked until ${formatTimestampTime(endsAt)} (${remainingAfter} left today).`,
    settings.notificationsEnabled,
  );

  return { settings, state, activeWindow };
}

export async function endBreakEarly(
  now: Date = new Date(),
): Promise<ReconcileResult> {
  const settings = await loadSettings();
  const state = await loadRuntimeState(now);
  const activeWindow = getActiveWindow(settings, now);
  const nowMs = now.getTime();

  if (!state.activeBreak) {
    return { settings, state, activeWindow };
  }

  finalizeLatestBreak(state, nowMs, true);
  state.activeBreak = null;
  if (state.activePomodoro?.pausedByUnblockBreak) {
    resumePomodoroInPlace(state.activePomodoro, nowMs);
  }

  if (activeWindow) {
    const remainingSeconds = Math.max(
      60,
      Math.round((activeWindow.endTimestamp - nowMs) / 1000),
    );
    state.sessionActive = true;
    state.currentWindowEnd = activeWindow.endTimestamp;
    state.currentRuleLabel = activeWindow.ruleLabels.join(" + ");
    await saveRuntimeState(state);

    if (
      state.activePomodoro &&
      state.activePomodoro.pausedAt === null &&
      hasPomodoroAllowlist(state.activePomodoro)
    ) {
      const pomoSec = Math.max(
        60,
        Math.round(getPomodoroRemainingMs(state.activePomodoro, nowMs) / 1000),
      );
      await startAllowlistFocusForPomodoro(state.activePomodoro, pomoSec);
    } else {
      await startFocusSession(settings.focus, remainingSeconds);
    }

    await sendSystemNotification(
      "Focus Resumed Early",
      `Back in focus until ${formatTimestampTime(activeWindow.endTimestamp)}.`,
      settings.notificationsEnabled,
    );
  } else {
    state.sessionActive = false;
    state.currentWindowEnd = null;
    state.currentRuleLabel = null;
    await saveRuntimeState(state);
    await completeFocusSession();
  }

  return { settings, state, activeWindow };
}

export async function forceSyncFocus(
  now: Date = new Date(),
): Promise<ReconcileResult> {
  const settings = await loadSettings();
  const state = await loadRuntimeState(now);
  const activeWindow = getActiveWindow(settings, now);
  const nowMs = now.getTime();

  if (state.activeBreak && nowMs < state.activeBreak.endsAt && activeWindow) {
    await completeFocusSession();
    return { settings, state, activeWindow };
  }

  if (activeWindow) {
    const remainingSeconds = Math.max(
      60,
      Math.round((activeWindow.endTimestamp - nowMs) / 1000),
    );
    state.activeBreak = null;
    state.sessionActive = true;
    state.currentWindowEnd = activeWindow.endTimestamp;
    state.currentRuleLabel = activeWindow.ruleLabels.join(" + ");
    await saveRuntimeState(state);
    if (
      state.activePomodoro &&
      state.activePomodoro.pausedAt === null &&
      hasPomodoroAllowlist(state.activePomodoro)
    ) {
      const pomoSec = Math.max(
        60,
        Math.round(getPomodoroRemainingMs(state.activePomodoro, nowMs) / 1000),
      );
      await startAllowlistFocusForPomodoro(state.activePomodoro, pomoSec);
    } else {
      await startFocusSession(settings.focus, remainingSeconds);
    }
  } else {
    state.activeBreak = null;
    state.sessionActive = false;
    state.currentWindowEnd = null;
    state.currentRuleLabel = null;
    await saveRuntimeState(state);
    await completeFocusSession();
  }

  return { settings, state, activeWindow };
}

function finalizeLatestBreak(
  state: RuntimeState,
  endedAt: number,
  endedEarly: boolean,
): void {
  const latest = state.todayBreaks[state.todayBreaks.length - 1];
  if (latest && latest.endedAt === undefined) {
    latest.endedAt = endedAt;
    latest.endedEarly = endedEarly;
  }
}
