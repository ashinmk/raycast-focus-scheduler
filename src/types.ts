export type DayOfWeek = 0 | 1 | 2 | 3 | 4 | 5 | 6; // 0 = Sunday ... 6 = Saturday

export type FocusMode = "block" | "allow";

export interface ScheduleRule {
  id: string;
  label: string;
  days: DayOfWeek[];
  /** 24-hour local time in "HH:MM" format */
  startTime: string;
  /** 24-hour local time in "HH:MM" format */
  endTime: string;
  enabled: boolean;
}

export interface FocusConfig {
  goal: string;
  mode: FocusMode;
  /** Comma-separated Raycast Focus category names/slugs, e.g. ["social", "news"] */
  categories: string[];
  /** Optional macOS application bundle IDs, e.g. ["com.microsoft.VSCode"] */
  apps?: string[];
  /** Optional website domains, e.g. ["github.com", "localhost"] */
  websites?: string[];
}

export interface AllowlistPreset {
  id: string;
  name: string;
  /** macOS application bundle IDs */
  apps: string[];
  /** Allowed website domains */
  websites: string[];
  /** Allowed Raycast Focus category names/slugs */
  categories: string[];
}

export interface PomodoroAllowlist {
  presetName?: string;
  apps: string[];
  websites: string[];
  categories: string[];
}

export interface SchedulerSettings {
  enabled: boolean;
  /** Local date string "YYYY-MM-DD" when user chooses "Skip Today" */
  skipDate: string | null;
  rules: ScheduleRule[];
  focus: FocusConfig;
  dailyUnblockLimit: number;
  breakDurationMinutes: number;
  dailyDeepWorkGoal: number;
  lockEditsDuringFocus: boolean;
  notificationsEnabled: boolean;
}

export interface ActiveBreak {
  startedAt: number;
  endsAt: number;
  reason: string;
  warningSent: boolean;
}

export interface BreakLogEntry {
  startedAt: number;
  endedAt?: number;
  reason: string;
  endedEarly?: boolean;
}

export type PomodoroKind = "sprint" | "rest";

export interface ActivePomodoro {
  id: string;
  kind: PomodoroKind;
  goal: string;
  tag?: string;
  plannedMinutes: number;
  startedAt: number;
  endsAt: number;
  pausedAt: number | null;
  remainingMsWhenPaused: number | null;
  pausedByUnblockBreak: boolean;
  accumulatedActiveMs: number;
  lastResumedAt: number;
  /** True if started outside a scheduled window with Raycast Focus enabled */
  startedFocusExternally: boolean;
  /** Optional strict allowlist active during this sprint (swaps Raycast Focus to mode=allow) */
  allowlist?: PomodoroAllowlist;
}

export interface PomodoroLogEntry {
  id: string;
  dateKey: string;
  goal: string;
  tag?: string;
  plannedMinutes: number;
  actualMinutes: number;
  startedAt: number;
  endedAt: number;
  status: "completed" | "completed-early";
}

export interface RuntimeState {
  /** Local date string "YYYY-MM-DD" for daily unblock budget tracking */
  dateKey: string;
  unblocksUsedToday: number;
  todayBreaks: BreakLogEntry[];
  /** Whether this extension currently considers a scheduled Focus session active */
  sessionActive: boolean;
  /** Timestamp (ms) of the active window's end time */
  currentWindowEnd: number | null;
  /** Label of the active schedule rule */
  currentRuleLabel: string | null;
  /** Currently active unblock break, if any */
  activeBreak: ActiveBreak | null;
  /** Currently active Pomodoro sprint or screen-away rest timer, if any */
  activePomodoro: ActivePomodoro | null;
}

export interface ActiveWindowInfo {
  ruleLabels: string[];
  startTimestamp: number;
  endTimestamp: number;
}

export interface NextWindowInfo {
  ruleLabel: string;
  startTimestamp: number;
  endTimestamp: number;
}
