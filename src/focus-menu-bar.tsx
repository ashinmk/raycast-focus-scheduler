import {
  Icon,
  LaunchType,
  MenuBarExtra,
  launchCommand,
  showHUD,
} from "@raycast/api";
import { useCachedPromise } from "@raycast/utils";
import { endBreakEarly, forceSyncFocus, reconcileSchedule } from "./engine";
import {
  countTodayDeepWorkSprints,
  discardActivePomodoro,
  extendActivePomodoro,
  finishPomodoroEarly,
  getPomodoroRemainingMs,
  pauseActivePomodoro,
  resumeActivePomodoro,
  startPomodoroRest,
} from "./pomodoro";
import {
  formatDurationCompact,
  formatTimestampTime,
  getLocalDateKey,
  getNextWindow,
  isEditingLocked,
  isSkippedToday,
} from "./schedule";
import { loadPomodoroLog, saveSettings } from "./storage";

export default function FocusMenuBarCommand() {
  const { data, isLoading, revalidate } = useCachedPromise(async () => {
    const [reconciled, logEntries] = await Promise.all([
      reconcileSchedule(new Date()),
      loadPomodoroLog(),
    ]);
    return { ...reconciled, logEntries };
  });

  const now = new Date();
  const nowMs = now.getTime();
  const settings = data?.settings;
  const state = data?.state;
  const activeWindow = data?.activeWindow ?? null;
  const activePomo = state?.activePomodoro ?? null;
  const todayDeepWorkCount = data
    ? countTodayDeepWorkSprints(data.logEntries, getLocalDateKey(now))
    : 0;
  const deepWorkGoal = settings?.dailyDeepWorkGoal ?? 2;
  const deepWorkGoalMet =
    deepWorkGoal > 0 && todayDeepWorkCount >= deepWorkGoal;

  const skipped = settings ? isSkippedToday(settings, now) : false;
  const locked = settings ? isEditingLocked(settings, now) : false;
  const remainingUnblocks =
    settings && state
      ? Math.max(0, settings.dailyUnblockLimit - state.unblocksUsedToday)
      : 0;

  let menuTitle: string | undefined = undefined;
  let menuIcon = Icon.Clock;
  let tooltip = "Focus Scheduler";

  if (settings && state) {
    if (state.activeBreak && activeWindow) {
      const msLeft = Math.max(0, state.activeBreak.endsAt - nowMs);
      menuTitle = `Break ${formatDurationCompact(msLeft)}`;
      menuIcon = Icon.MugSteam;
      tooltip = `Unblock break until ${formatTimestampTime(state.activeBreak.endsAt)}`;
    } else if (activePomo) {
      const pomoLeft = formatDurationCompact(
        getPomodoroRemainingMs(activePomo, nowMs),
      );
      const isPaused = activePomo.pausedAt !== null;
      if (activePomo.kind === "rest") {
        menuTitle = isPaused ? `Rest ${pomoLeft} (P)` : `Rest ${pomoLeft}`;
        menuIcon = Icon.MugSteam;
        tooltip = `Screen-away rest (${pomoLeft} left)`;
      } else {
        const budgetSuffix = activeWindow
          ? ` • ${remainingUnblocks}/${settings.dailyUnblockLimit}`
          : "";
        menuTitle = isPaused
          ? `${pomoLeft} (P)${budgetSuffix}`
          : `${pomoLeft}${budgetSuffix}`;
        menuIcon = Icon.Stopwatch;
        tooltip = `Pomodoro: ${activePomo.goal} (${pomoLeft} left)`;
      }
    } else if (!settings.enabled) {
      menuIcon = Icon.Pause;
      tooltip = "Focus Scheduler (Disabled)";
    } else if (skipped) {
      menuIcon = Icon.Calendar;
      tooltip = "Focus Scheduler (Skipped Today)";
    } else if (activeWindow) {
      menuTitle = `${remainingUnblocks}/${settings.dailyUnblockLimit}${deepWorkGoalMet ? " ✓" : ""}`;
      menuIcon = Icon.EyeDisabled;
      tooltip = `Focus active until ${formatTimestampTime(activeWindow.endTimestamp)} (${remainingUnblocks} unblocks left${deepWorkGoal > 0 ? ` • Deep Work ${todayDeepWorkCount}/${deepWorkGoal}` : ""})`;
    } else {
      const next = getNextWindow(settings, now);
      menuIcon = Icon.Clock;
      tooltip = next
        ? `Next focus: ${next.ruleLabel} at ${formatTimestampTime(next.startTimestamp)}`
        : "Focus Scheduler (Idle)";
    }
  }

  const nextWindow =
    settings && !activeWindow ? getNextWindow(settings, now) : null;

  async function handleEndBreakEarly() {
    await endBreakEarly(new Date());
    await revalidate();
    await showHUD("Focus resumed");
  }

  async function handleForceSync() {
    await forceSyncFocus(new Date());
    await revalidate();
    await showHUD("Synced Raycast Focus");
  }

  async function handleToggleSkipToday() {
    if (!settings) return;
    if (isEditingLocked(settings, new Date())) {
      await showHUD("Locked during active focus hours");
      return;
    }
    const todayKey = getLocalDateKey(new Date());
    const nextSkipped = settings.skipDate === todayKey ? null : todayKey;
    await saveSettings({ ...settings, skipDate: nextSkipped });
    await reconcileSchedule(new Date());
    await revalidate();
    await showHUD(
      nextSkipped
        ? "Skipping focus schedule for today"
        : "Resumed schedule for today",
    );
  }

  async function handleToggleEnabled() {
    if (!settings) return;
    if (isEditingLocked(settings, new Date())) {
      await showHUD("Locked during active focus hours");
      return;
    }
    await saveSettings({ ...settings, enabled: !settings.enabled });
    await reconcileSchedule(new Date());
    await revalidate();
    await showHUD(
      settings.enabled ? "Focus schedule disabled" : "Focus schedule enabled",
    );
  }

  return (
    <MenuBarExtra
      icon={menuIcon}
      title={menuTitle}
      tooltip={tooltip}
      isLoading={isLoading}
    >
      <MenuBarExtra.Section title="Schedule Status">
        {!settings || !state ? (
          <MenuBarExtra.Item title="Loading schedule..." />
        ) : !settings.enabled ? (
          <MenuBarExtra.Item icon={Icon.Pause} title="Schedule Disabled" />
        ) : skipped ? (
          <MenuBarExtra.Item icon={Icon.Calendar} title="Skipped for Today" />
        ) : state.activeBreak && activeWindow ? (
          <>
            <MenuBarExtra.Item
              icon={Icon.MugSteam}
              title={`On Break until ${formatTimestampTime(state.activeBreak.endsAt)}`}
            />
            <MenuBarExtra.Item
              icon={Icon.Bubble}
              title={`Reason: ${state.activeBreak.reason}`}
            />
            <MenuBarExtra.Item
              icon={Icon.Gauge}
              title={`Unblocks left today: ${remainingUnblocks}/${settings.dailyUnblockLimit}`}
            />
          </>
        ) : activeWindow ? (
          <>
            <MenuBarExtra.Item
              icon={Icon.EyeDisabled}
              title={`Focus Active until ${formatTimestampTime(activeWindow.endTimestamp)}`}
            />
            <MenuBarExtra.Item
              icon={Icon.Gauge}
              title={`Unblocks left today: ${remainingUnblocks}/${settings.dailyUnblockLimit}`}
            />
          </>
        ) : (
          <MenuBarExtra.Item
            icon={Icon.CheckCircle}
            title={
              nextWindow
                ? `Next: ${nextWindow.ruleLabel} at ${formatTimestampTime(nextWindow.startTimestamp)}`
                : "No upcoming schedule rules"
            }
          />
        )}
      </MenuBarExtra.Section>

      {settings && state && (
        <MenuBarExtra.Section title="Pomodoro">
          {deepWorkGoal > 0 && (
            <MenuBarExtra.Item
              icon={deepWorkGoalMet ? Icon.CheckCircle : Icon.BullsEye}
              title={`Deep Work Today: ${todayDeepWorkCount}/${deepWorkGoal}${deepWorkGoalMet ? " ✓" : ""}`}
            />
          )}
          {activePomo ? (
            <>
              <MenuBarExtra.Item
                icon={
                  activePomo.kind === "rest" ? Icon.MugSteam : Icon.Stopwatch
                }
                title={`${activePomo.goal} (${formatDurationCompact(getPomodoroRemainingMs(activePomo, nowMs))} left)`}
              />
              {activePomo.pausedAt !== null ? (
                <MenuBarExtra.Item
                  icon={Icon.Play}
                  title={
                    activePomo.pausedByUnblockBreak
                      ? "Resume Sprint (Paused by Break)"
                      : "Resume Sprint"
                  }
                  onAction={async () => {
                    await resumeActivePomodoro(new Date());
                    await revalidate();
                    await showHUD("Pomodoro resumed");
                  }}
                />
              ) : (
                <MenuBarExtra.Item
                  icon={Icon.Pause}
                  title="Pause Timer"
                  onAction={async () => {
                    await pauseActivePomodoro(new Date());
                    await revalidate();
                    await showHUD("Pomodoro paused");
                  }}
                />
              )}
              <MenuBarExtra.Item
                icon={Icon.PlusCircle}
                title="Extend +5 Minutes"
                onAction={async () => {
                  await extendActivePomodoro(5, new Date());
                  await revalidate();
                  await showHUD("Extended by 5m");
                }}
              />
              {activePomo.kind === "sprint" ? (
                <>
                  <MenuBarExtra.Item
                    icon={Icon.CheckCircle}
                    title="Finish Early & Log"
                    onAction={async () => {
                      const entry = await finishPomodoroEarly(new Date());
                      await revalidate();
                      await showHUD(
                        entry
                          ? `Logged ${entry.actualMinutes}m sprint`
                          : "Sprint logged",
                      );
                    }}
                  />
                  <MenuBarExtra.Item
                    icon={Icon.Trash}
                    title="Discard Sprint"
                    onAction={async () => {
                      await discardActivePomodoro(new Date());
                      await revalidate();
                      await showHUD("Sprint discarded");
                    }}
                  />
                </>
              ) : (
                <MenuBarExtra.Item
                  icon={Icon.Stop}
                  title="End Rest Early"
                  onAction={async () => {
                    await discardActivePomodoro(new Date());
                    await revalidate();
                    await showHUD("Rest ended");
                  }}
                />
              )}
            </>
          ) : (
            <>
              <MenuBarExtra.Item
                icon={Icon.Stopwatch}
                title="Start Pomodoro Sprint..."
                onAction={() =>
                  launchCommand({
                    name: "start-pomodoro",
                    type: LaunchType.UserInitiated,
                  })
                }
              />
              <MenuBarExtra.Item
                icon={Icon.MugSteam}
                title="Start 5m Screen-Away Rest"
                onAction={async () => {
                  await startPomodoroRest(5, new Date());
                  await revalidate();
                  await showHUD("Started 5m screen-away rest");
                }}
              />
            </>
          )}
          <MenuBarExtra.Item
            icon={Icon.BarChart}
            title="View Pomodoro Log..."
            onAction={() =>
              launchCommand({
                name: "pomodoro-log",
                type: LaunchType.UserInitiated,
              })
            }
          />
        </MenuBarExtra.Section>
      )}

      {settings && state && activeWindow && (
        <MenuBarExtra.Section title="Focus Controls">
          {state.activeBreak ? (
            <MenuBarExtra.Item
              icon={Icon.Play}
              title="End Break Early & Resume Focus"
              onAction={handleEndBreakEarly}
            />
          ) : remainingUnblocks > 0 ? (
            <MenuBarExtra.Item
              icon={Icon.MugSteam}
              title={`Take ${settings.breakDurationMinutes}m Unblock Break (${remainingUnblocks} left)`}
              onAction={() =>
                launchCommand({
                  name: "take-break",
                  type: LaunchType.UserInitiated,
                })
              }
            />
          ) : (
            <MenuBarExtra.Item
              icon={Icon.Lock}
              title="No Unblocks Remaining Today"
            />
          )}
          <MenuBarExtra.Item
            icon={Icon.ArrowClockwise}
            title="Force Sync Focus Now"
            onAction={handleForceSync}
          />
        </MenuBarExtra.Section>
      )}

      {settings && (
        <MenuBarExtra.Section title="Schedule">
          <MenuBarExtra.Item
            icon={locked ? Icon.Lock : Icon.Calendar}
            title={
              locked
                ? "Skip Today (Locked during focus)"
                : skipped
                  ? "Cancel Skip Today"
                  : "Skip Today"
            }
            onAction={locked ? undefined : handleToggleSkipToday}
          />
          <MenuBarExtra.Item
            icon={
              locked ? Icon.Lock : settings.enabled ? Icon.Pause : Icon.Play
            }
            title={
              locked
                ? "Disable Schedule (Locked during focus)"
                : settings.enabled
                  ? "Disable Schedule"
                  : "Enable Schedule"
            }
            onAction={locked ? undefined : handleToggleEnabled}
          />
          <MenuBarExtra.Item
            icon={Icon.Gear}
            title="Manage Focus Schedule..."
            onAction={() =>
              launchCommand({
                name: "manage-schedule",
                type: LaunchType.UserInitiated,
              })
            }
          />
        </MenuBarExtra.Section>
      )}
    </MenuBarExtra>
  );
}
