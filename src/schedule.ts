import {
  ActiveWindowInfo,
  DayOfWeek,
  NextWindowInfo,
  ScheduleRule,
  SchedulerSettings,
} from "./types";

export const DAY_LABELS: Record<DayOfWeek, string> = {
  0: "Sun",
  1: "Mon",
  2: "Tue",
  3: "Wed",
  4: "Thu",
  5: "Fri",
  6: "Sat",
};

export const ALL_DAYS: DayOfWeek[] = [1, 2, 3, 4, 5, 6, 0]; // Mon..Sun display order

export function getLocalDateKey(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function parseTimeToMinutes(time: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function isValidTimeRange(startTime: string, endTime: string): boolean {
  const start = parseTimeToMinutes(startTime);
  const end = parseTimeToMinutes(endTime);
  return start !== null && end !== null && start < end;
}

export function formatMinutesAsTime(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

export function formatTimestampTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function formatDaysSummary(days: DayOfWeek[]): string {
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  const key = sorted.join(",");
  if (key === "1,2,3,4,5") return "Weekdays";
  if (key === "0,6") return "Weekends";
  if (key === "0,1,2,3,4,5,6") return "Every day";
  return ALL_DAYS.filter((d) => sorted.includes(d))
    .map((d) => DAY_LABELS[d])
    .join(", ");
}

export function formatDurationCompact(ms: number): string {
  const clamped = Math.max(0, ms);
  const totalSeconds = Math.ceil(clamped / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  if (minutes > 0) {
    return `${minutes}m`;
  }
  return `${seconds}s`;
}

export function isSkippedToday(
  settings: SchedulerSettings,
  now: Date = new Date(),
): boolean {
  return (
    settings.skipDate !== null && settings.skipDate === getLocalDateKey(now)
  );
}

/**
 * Returns the active scheduled focus window if `now` falls inside any enabled rule
 * (and scheduling is globally enabled and not skipped today).
 * If multiple rules overlap, returns the merged window ending at the latest end time.
 */
export function getActiveWindow(
  settings: SchedulerSettings,
  now: Date = new Date(),
): ActiveWindowInfo | null {
  if (!settings.enabled || isSkippedToday(settings, now)) {
    return null;
  }

  const dayOfWeek = now.getDay() as DayOfWeek;
  const nowMinutes =
    now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;

  const matching: Array<{
    rule: ScheduleRule;
    startMin: number;
    endMin: number;
  }> = [];

  for (const rule of settings.rules) {
    if (!rule.enabled || !rule.days.includes(dayOfWeek)) continue;
    const startMin = parseTimeToMinutes(rule.startTime);
    const endMin = parseTimeToMinutes(rule.endTime);
    if (startMin === null || endMin === null || startMin >= endMin) continue;

    if (nowMinutes >= startMin && nowMinutes < endMin) {
      matching.push({ rule, startMin, endMin });
    }
  }

  if (matching.length === 0) return null;

  const earliestStart = Math.min(...matching.map((m) => m.startMin));
  const latestEnd = Math.max(...matching.map((m) => m.endMin));

  const startDate = new Date(now);
  startDate.setHours(Math.floor(earliestStart / 60), earliestStart % 60, 0, 0);

  const endDate = new Date(now);
  endDate.setHours(Math.floor(latestEnd / 60), latestEnd % 60, 0, 0);

  return {
    ruleLabels: matching.map((m) => m.rule.label),
    startTimestamp: startDate.getTime(),
    endTimestamp: endDate.getTime(),
  };
}

/**
 * Finds the next upcoming scheduled focus window within the next 7 days.
 */
export function getNextWindow(
  settings: SchedulerSettings,
  now: Date = new Date(),
): NextWindowInfo | null {
  if (!settings.enabled) return null;

  const enabledRules = settings.rules.filter(
    (r) => r.enabled && r.days.length > 0,
  );
  if (enabledRules.length === 0) return null;

  const nowTs = now.getTime();
  let best: NextWindowInfo | null = null;

  for (let dayOffset = 0; dayOffset <= 7; dayOffset++) {
    const candidateDay = new Date(now);
    candidateDay.setHours(0, 0, 0, 0);
    candidateDay.setDate(candidateDay.getDate() + dayOffset);

    if (
      settings.skipDate &&
      getLocalDateKey(candidateDay) === settings.skipDate
    ) {
      continue;
    }

    const dow = candidateDay.getDay() as DayOfWeek;

    for (const rule of enabledRules) {
      if (!rule.days.includes(dow)) continue;
      const startMin = parseTimeToMinutes(rule.startTime);
      const endMin = parseTimeToMinutes(rule.endTime);
      if (startMin === null || endMin === null || startMin >= endMin) continue;

      const startDate = new Date(candidateDay);
      startDate.setHours(Math.floor(startMin / 60), startMin % 60, 0, 0);

      const endDate = new Date(candidateDay);
      endDate.setHours(Math.floor(endMin / 60), endMin % 60, 0, 0);

      const startTs = startDate.getTime();
      if (startTs <= nowTs) continue;

      if (!best || startTs < best.startTimestamp) {
        best = {
          ruleLabel: rule.label,
          startTimestamp: startTs,
          endTimestamp: endDate.getTime(),
        };
      }
    }

    if (best) return best;
  }

  return best;
}

/**
 * Returns whether editing settings/rules is currently locked by strict-edit mode.
 */
export function isEditingLocked(
  settings: SchedulerSettings,
  now: Date = new Date(),
): boolean {
  if (!settings.lockEditsDuringFocus) return false;
  return getActiveWindow(settings, now) !== null;
}
