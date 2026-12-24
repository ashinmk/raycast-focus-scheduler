import {
  Action,
  ActionPanel,
  Alert,
  Color,
  Form,
  Icon,
  LaunchType,
  List,
  Toast,
  confirmAlert,
  launchCommand,
  showToast,
  useNavigation,
} from "@raycast/api";
import { usePromise } from "@raycast/utils";
import { useState } from "react";
import { InstalledApp, loadInstalledApps, parseCommaList } from "./apps";
import { endBreakEarly, forceSyncFocus, reconcileSchedule } from "./engine";
import {
  ALL_DAYS,
  DAY_LABELS,
  formatDaysSummary,
  formatDurationCompact,
  formatTimestampTime,
  getLocalDateKey,
  getNextWindow,
  isEditingLocked,
  isSkippedToday,
  isValidTimeRange,
} from "./schedule";
import {
  deleteAllowlistPreset,
  loadAllowlistPresets,
  saveSettings,
  upsertAllowlistPreset,
} from "./storage";
import {
  AllowlistPreset,
  DayOfWeek,
  FocusMode,
  ScheduleRule,
  SchedulerSettings,
} from "./types";

export default function ManageScheduleCommand() {
  const { push } = useNavigation();
  const { data, isLoading, revalidate } = usePromise(async () => {
    const [reconciled, presets, installedApps] = await Promise.all([
      reconcileSchedule(new Date()),
      loadAllowlistPresets(),
      loadInstalledApps(),
    ]);
    return { ...reconciled, presets, installedApps };
  });

  if (isLoading || !data) {
    return <List isLoading searchBarPlaceholder="Loading Focus schedule..." />;
  }

  const now = new Date();
  const { settings, state, activeWindow, presets, installedApps } = data;
  const appNameByBundle = new Map(
    installedApps.map((a) => [a.bundleId, a.name]),
  );
  const skipped = isSkippedToday(settings, now);
  const locked = isEditingLocked(settings, now);
  const remainingUnblocks = Math.max(
    0,
    settings.dailyUnblockLimit - state.unblocksUsedToday,
  );
  const nextWindow = !activeWindow ? getNextWindow(settings, now) : null;

  async function guardEditLock(): Promise<boolean> {
    if (isEditingLocked(settings, new Date())) {
      await showToast({
        style: Toast.Style.Failure,
        title: "Editing is locked during active focus",
        message: activeWindow
          ? `Unlocks at ${formatTimestampTime(activeWindow.endTimestamp)}`
          : "Try again outside focus hours",
      });
      return false;
    }
    return true;
  }

  async function updateSettings(next: SchedulerSettings, toastTitle: string) {
    await saveSettings(next);
    await reconcileSchedule(new Date());
    await revalidate();
    await showToast({ style: Toast.Style.Success, title: toastTitle });
  }

  async function handleToggleMaster() {
    if (!(await guardEditLock())) return;
    await updateSettings(
      { ...settings, enabled: !settings.enabled },
      settings.enabled ? "Focus schedule disabled" : "Focus schedule enabled",
    );
  }

  async function handleToggleSkipToday() {
    const todayKey = getLocalDateKey(new Date());
    const nextSkip = settings.skipDate === todayKey ? null : todayKey;

    if (nextSkip && activeWindow) {
      const confirmed = await confirmAlert({
        title: "Call off Focus schedule for today?",
        message:
          "This will stop the active Raycast Focus session now. Your schedule will automatically resume tomorrow.",
        primaryAction: {
          title: "Call Off Today",
          style: Alert.ActionStyle.Destructive,
        },
      });
      if (!confirmed) return;
    }

    await updateSettings(
      { ...settings, skipDate: nextSkip },
      nextSkip ? "Schedule called off for today" : "Resumed schedule for today",
    );
  }

  async function handleToggleRule(rule: ScheduleRule) {
    if (!(await guardEditLock())) return;
    const updatedRules = settings.rules.map((r) =>
      r.id === rule.id ? { ...r, enabled: !r.enabled } : r,
    );
    await updateSettings(
      { ...settings, rules: updatedRules },
      rule.enabled ? `Disabled "${rule.label}"` : `Enabled "${rule.label}"`,
    );
  }

  async function handleDeleteRule(rule: ScheduleRule) {
    if (!(await guardEditLock())) return;
    const confirmed = await confirmAlert({
      title: `Delete "${rule.label}"?`,
      message: `${formatDaysSummary(rule.days)} • ${rule.startTime} – ${rule.endTime}`,
      primaryAction: {
        title: "Delete Rule",
        style: Alert.ActionStyle.Destructive,
      },
    });
    if (!confirmed) return;

    const updatedRules = settings.rules.filter((r) => r.id !== rule.id);
    await updateSettings(
      { ...settings, rules: updatedRules },
      `Deleted "${rule.label}"`,
    );
  }

  async function handleOpenAddRule() {
    if (!(await guardEditLock())) return;
    push(
      <RuleForm
        onSave={async (newRule) => {
          await updateSettings(
            { ...settings, rules: [...settings.rules, newRule] },
            `Added "${newRule.label}"`,
          );
        }}
      />,
    );
  }

  async function handleOpenEditRule(rule: ScheduleRule) {
    if (!(await guardEditLock())) return;
    push(
      <RuleForm
        initialRule={rule}
        onSave={async (updated) => {
          const updatedRules = settings.rules.map((r) =>
            r.id === updated.id ? updated : r,
          );
          await updateSettings(
            { ...settings, rules: updatedRules },
            `Updated "${updated.label}"`,
          );
        }}
      />,
    );
  }

  async function handleOpenSettingsForm() {
    if (!(await guardEditLock())) return;
    push(
      <SettingsForm
        settings={settings}
        onSave={async (updated) => {
          await updateSettings(updated, "Settings saved");
        }}
      />,
    );
  }

  // Build status summary item
  let statusTitle = "Idle";
  let statusSubtitle = nextWindow
    ? `Next: ${nextWindow.ruleLabel} at ${formatTimestampTime(nextWindow.startTimestamp)}`
    : "No upcoming rules";
  let statusIcon: { source: Icon; tintColor?: Color } = {
    source: Icon.Clock,
    tintColor: Color.SecondaryText,
  };

  if (!settings.enabled) {
    statusTitle = "Schedule Disabled";
    statusSubtitle = "Automatic focus sessions are turned off";
    statusIcon = { source: Icon.Pause, tintColor: Color.SecondaryText };
  } else if (skipped) {
    statusTitle = "Skipped Today";
    statusSubtitle = "Automatically resumes tomorrow";
    statusIcon = { source: Icon.Calendar, tintColor: Color.Orange };
  } else if (state.activeBreak && activeWindow) {
    const msLeft = Math.max(0, state.activeBreak.endsAt - now.getTime());
    statusTitle = `On Break (${formatDurationCompact(msLeft)} left)`;
    statusSubtitle = `Resumes at ${formatTimestampTime(state.activeBreak.endsAt)} • ${state.activeBreak.reason}`;
    statusIcon = { source: Icon.MugSteam, tintColor: Color.Yellow };
  } else if (activeWindow) {
    statusTitle = `Focus Active — ${activeWindow.ruleLabels.join(" + ")}`;
    statusSubtitle = `Until ${formatTimestampTime(activeWindow.endTimestamp)}${locked ? " • Edits locked" : ""}`;
    statusIcon = { source: Icon.EyeDisabled, tintColor: Color.Green };
  }

  return (
    <List searchBarPlaceholder="Search schedule rules or settings...">
      <List.Section title="Current Status">
        <List.Item
          icon={statusIcon}
          title={statusTitle}
          subtitle={statusSubtitle}
          accessories={[
            {
              tag: {
                value: `${remainingUnblocks}/${settings.dailyUnblockLimit} unblocks left`,
                color: remainingUnblocks > 0 ? Color.Blue : Color.Red,
              },
            },
          ]}
          actions={
            <ActionPanel>
              {activeWindow && state.activeBreak ? (
                <Action
                  title="End Break Early & Resume Focus"
                  icon={Icon.Play}
                  onAction={async () => {
                    await endBreakEarly(new Date());
                    await revalidate();
                    await showToast({
                      style: Toast.Style.Success,
                      title: "Focus resumed",
                    });
                  }}
                />
              ) : activeWindow && remainingUnblocks > 0 ? (
                <Action
                  title="Take Focus Break"
                  icon={Icon.MugSteam}
                  onAction={() =>
                    launchCommand({
                      name: "take-break",
                      type: LaunchType.UserInitiated,
                    })
                  }
                />
              ) : null}
              <Action
                title="Force Sync Focus Now"
                icon={Icon.ArrowClockwise}
                onAction={async () => {
                  await forceSyncFocus(new Date());
                  await revalidate();
                  await showToast({
                    style: Toast.Style.Success,
                    title: "Synced Raycast Focus",
                  });
                }}
              />
              <Action
                title={
                  skipped
                    ? "Resume Schedule Today"
                    : activeWindow
                      ? "Call Off Schedule Today"
                      : "Skip Today"
                }
                icon={Icon.Calendar}
                onAction={handleToggleSkipToday}
              />
              <Action
                title={
                  settings.enabled ? "Disable Schedule" : "Enable Schedule"
                }
                icon={
                  locked ? Icon.Lock : settings.enabled ? Icon.Pause : Icon.Play
                }
                onAction={handleToggleMaster}
              />
            </ActionPanel>
          }
        />

        {state.todayBreaks.length > 0 && (
          <List.Item
            icon={Icon.List}
            title={`Today's Unblocks (${state.todayBreaks.length})`}
            subtitle={state.todayBreaks
              .map((b) => `${formatTimestampTime(b.startedAt)} ${b.reason}`)
              .join(" • ")}
          />
        )}
      </List.Section>

      <List.Section
        title="Schedule Rules"
        subtitle={
          locked
            ? "Locked during active focus"
            : `${settings.rules.length} rule${settings.rules.length === 1 ? "" : "s"}`
        }
      >
        {settings.rules.map((rule) => (
          <List.Item
            key={rule.id}
            icon={{
              source: rule.enabled ? Icon.CheckCircle : Icon.Circle,
              tintColor: rule.enabled ? Color.Green : Color.SecondaryText,
            }}
            title={rule.label}
            subtitle={formatDaysSummary(rule.days)}
            accessories={[
              { text: `${rule.startTime} – ${rule.endTime}` },
              ...(locked
                ? [
                    {
                      icon: Icon.Lock,
                      tooltip: "Editing locked during focus",
                    },
                  ]
                : []),
            ]}
            actions={
              <ActionPanel>
                <Action
                  title="Edit Rule"
                  icon={locked ? Icon.Lock : Icon.Pencil}
                  onAction={() => handleOpenEditRule(rule)}
                />
                <Action
                  title={rule.enabled ? "Disable Rule" : "Enable Rule"}
                  icon={locked ? Icon.Lock : Icon.Switch}
                  onAction={() => handleToggleRule(rule)}
                />
                <Action
                  title="Add New Rule"
                  icon={locked ? Icon.Lock : Icon.Plus}
                  onAction={handleOpenAddRule}
                />
                <Action
                  title="Delete Rule"
                  icon={locked ? Icon.Lock : Icon.Trash}
                  style={Action.Style.Destructive}
                  onAction={() => handleDeleteRule(rule)}
                />
              </ActionPanel>
            }
          />
        ))}
        <List.Item
          icon={locked ? Icon.Lock : Icon.Plus}
          title="Add Schedule Rule"
          subtitle={
            locked
              ? "Available outside active focus hours"
              : "Add another day/time window"
          }
          actions={
            <ActionPanel>
              <Action
                title="Add Schedule Rule"
                icon={Icon.Plus}
                onAction={handleOpenAddRule}
              />
            </ActionPanel>
          }
        />
      </List.Section>

      <List.Section title="Focus & Break Configuration">
        <List.Item
          icon={Icon.Gear}
          title="Edit Focus & Break Settings"
          subtitle={`Goal: ${settings.focus.goal} • Mode: ${settings.focus.mode} • Categories: ${settings.focus.categories.join(", ") || "Default"}`}
          accessories={[
            {
              text: `${settings.dailyUnblockLimit}/day × ${settings.breakDurationMinutes}m`,
            },
            ...(locked
              ? [{ icon: Icon.Lock, tooltip: "Editing locked during focus" }]
              : []),
          ]}
          actions={
            <ActionPanel>
              <Action
                title="Edit Focus & Break Settings"
                icon={locked ? Icon.Lock : Icon.Pencil}
                onAction={handleOpenSettingsForm}
              />
            </ActionPanel>
          }
        />
        <List.Item
          icon={settings.lockEditsDuringFocus ? Icon.Lock : Icon.LockUnlocked}
          title="Strict Edit Lock"
          subtitle={
            settings.lockEditsDuringFocus
              ? "Schedule & limit changes are locked during active focus hours"
              : "Schedule & limits can be edited anytime"
          }
          accessories={[
            {
              tag: settings.notificationsEnabled
                ? "Notifications On"
                : "Notifications Off",
            },
          ]}
          actions={
            <ActionPanel>
              <Action
                title="Edit Focus & Break Settings"
                icon={locked ? Icon.Lock : Icon.Pencil}
                onAction={handleOpenSettingsForm}
              />
            </ActionPanel>
          }
        />
      </List.Section>

      <List.Section
        title="Pomodoro Allowlist Presets"
        subtitle={`${presets.length} preset${presets.length === 1 ? "" : "s"}`}
      >
        {presets.map((preset) => {
          const appNames = preset.apps.map(
            (id) => appNameByBundle.get(id) ?? id,
          );
          const parts = [
            appNames.length > 0 ? `Apps: ${appNames.join(", ")}` : null,
            preset.websites.length > 0
              ? `Sites: ${preset.websites.join(", ")}`
              : null,
            preset.categories.length > 0
              ? `Categories: ${preset.categories.join(", ")}`
              : null,
          ].filter(Boolean);

          return (
            <List.Item
              key={preset.id}
              icon={{ source: Icon.AppWindowList, tintColor: Color.Purple }}
              title={preset.name}
              subtitle={parts.join(" • ") || "Empty preset"}
              actions={
                <ActionPanel>
                  <Action
                    title="Edit Preset"
                    icon={Icon.Pencil}
                    onAction={() =>
                      push(
                        <AllowlistPresetForm
                          initialPreset={preset}
                          installedApps={installedApps}
                          onSave={async (updated) => {
                            await upsertAllowlistPreset(updated);
                            await revalidate();
                            await showToast({
                              style: Toast.Style.Success,
                              title: `Updated "${updated.name}"`,
                            });
                          }}
                        />,
                      )
                    }
                  />
                  <Action
                    title="Add New Preset"
                    icon={Icon.Plus}
                    onAction={() =>
                      push(
                        <AllowlistPresetForm
                          installedApps={installedApps}
                          onSave={async (created) => {
                            await upsertAllowlistPreset(created);
                            await revalidate();
                            await showToast({
                              style: Toast.Style.Success,
                              title: `Saved "${created.name}"`,
                            });
                          }}
                        />,
                      )
                    }
                  />
                  <Action
                    title="Delete Preset"
                    icon={Icon.Trash}
                    style={Action.Style.Destructive}
                    onAction={async () => {
                      const confirmed = await confirmAlert({
                        title: `Delete preset "${preset.name}"?`,
                        primaryAction: {
                          title: "Delete Preset",
                          style: Alert.ActionStyle.Destructive,
                        },
                      });
                      if (!confirmed) return;
                      await deleteAllowlistPreset(preset.id);
                      await revalidate();
                      await showToast({
                        style: Toast.Style.Success,
                        title: `Deleted "${preset.name}"`,
                      });
                    }}
                  />
                </ActionPanel>
              }
            />
          );
        })}
        <List.Item
          icon={Icon.Plus}
          title="Add Allowlist Preset"
          subtitle="Save reusable allowed apps, websites, and categories for Pomodoro sprints"
          actions={
            <ActionPanel>
              <Action
                title="Add Allowlist Preset"
                icon={Icon.Plus}
                onAction={() =>
                  push(
                    <AllowlistPresetForm
                      installedApps={installedApps}
                      onSave={async (created) => {
                        await upsertAllowlistPreset(created);
                        await revalidate();
                        await showToast({
                          style: Toast.Style.Success,
                          title: `Saved "${created.name}"`,
                        });
                      }}
                    />,
                  )
                }
              />
            </ActionPanel>
          }
        />
      </List.Section>
    </List>
  );
}

interface RuleFormProps {
  initialRule?: ScheduleRule;
  onSave: (rule: ScheduleRule) => Promise<void>;
}

function RuleForm({ initialRule, onSave }: RuleFormProps) {
  const { pop } = useNavigation();
  const [label, setLabel] = useState(initialRule?.label ?? "Workdays");
  const [startTime, setStartTime] = useState(initialRule?.startTime ?? "09:00");
  const [endTime, setEndTime] = useState(initialRule?.endTime ?? "17:00");
  const [days, setDays] = useState<string[]>(
    (initialRule?.days ?? [1, 2, 3, 4, 5]).map((d) => String(d)),
  );
  const [enabled, setEnabled] = useState(initialRule?.enabled ?? true);
  const [timeError, setTimeError] = useState<string | undefined>();

  async function handleSubmit() {
    if (!isValidTimeRange(startTime, endTime)) {
      setTimeError(
        "Use 24-hour HH:MM format with start time earlier than end time (e.g. 09:00 to 17:00).",
      );
      return;
    }
    if (days.length === 0) {
      await showToast({
        style: Toast.Style.Failure,
        title: "Select at least one day",
      });
      return;
    }

    const rule: ScheduleRule = {
      id: initialRule?.id ?? `rule-${Date.now()}`,
      label: label.trim() || "Scheduled Focus",
      days: days.map((d) => Number(d) as DayOfWeek),
      startTime: startTime.trim(),
      endTime: endTime.trim(),
      enabled,
    };

    await onSave(rule);
    pop();
  }

  return (
    <Form
      navigationTitle={initialRule ? "Edit Schedule Rule" : "Add Schedule Rule"}
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title="Save Rule"
            icon={Icon.Check}
            onSubmit={handleSubmit}
          />
        </ActionPanel>
      }
    >
      <Form.TextField
        id="label"
        title="Rule Name"
        value={label}
        onChange={setLabel}
        placeholder="e.g. Workdays"
      />
      <Form.TagPicker
        id="days"
        title="Active Days"
        value={days}
        onChange={setDays}
      >
        {ALL_DAYS.map((day) => (
          <Form.TagPicker.Item
            key={day}
            value={String(day)}
            title={DAY_LABELS[day]}
          />
        ))}
      </Form.TagPicker>
      <Form.TextField
        id="startTime"
        title="Start Time (24h)"
        placeholder="09:00"
        value={startTime}
        error={timeError}
        onChange={(v) => {
          setStartTime(v);
          setTimeError(undefined);
        }}
      />
      <Form.TextField
        id="endTime"
        title="End Time (24h)"
        placeholder="17:00"
        value={endTime}
        error={timeError}
        onChange={(v) => {
          setEndTime(v);
          setTimeError(undefined);
        }}
      />
      <Form.Checkbox
        id="enabled"
        label="Rule enabled"
        value={enabled}
        onChange={setEnabled}
      />
    </Form>
  );
}

interface SettingsFormProps {
  settings: SchedulerSettings;
  onSave: (settings: SchedulerSettings) => Promise<void>;
}

function SettingsForm({ settings, onSave }: SettingsFormProps) {
  const { pop } = useNavigation();
  const [goal, setGoal] = useState(settings.focus.goal);
  const [mode, setMode] = useState<FocusMode>(settings.focus.mode);
  const [categoriesText, setCategoriesText] = useState(
    settings.focus.categories.join(", "),
  );
  const [dailyLimit, setDailyLimit] = useState(
    String(settings.dailyUnblockLimit),
  );
  const [breakDuration, setBreakDuration] = useState(
    String(settings.breakDurationMinutes),
  );
  const [deepWorkGoal, setDeepWorkGoal] = useState(
    String(settings.dailyDeepWorkGoal ?? 2),
  );
  const [lockEdits, setLockEdits] = useState(settings.lockEditsDuringFocus);
  const [notifications, setNotifications] = useState(
    settings.notificationsEnabled,
  );

  async function handleSubmit() {
    const parsedLimit = Number.parseInt(dailyLimit, 10);
    const parsedDuration = Number.parseInt(breakDuration, 10);
    const parsedDeepWorkGoal = Number.parseInt(deepWorkGoal, 10);

    if (Number.isNaN(parsedLimit) || parsedLimit < 0 || parsedLimit > 50) {
      await showToast({
        style: Toast.Style.Failure,
        title: "Daily unblock limit must be between 0 and 50",
      });
      return;
    }
    if (
      Number.isNaN(parsedDuration) ||
      parsedDuration < 1 ||
      parsedDuration > 120
    ) {
      await showToast({
        style: Toast.Style.Failure,
        title: "Break duration must be between 1 and 120 minutes",
      });
      return;
    }
    if (
      Number.isNaN(parsedDeepWorkGoal) ||
      parsedDeepWorkGoal < 0 ||
      parsedDeepWorkGoal > 20
    ) {
      await showToast({
        style: Toast.Style.Failure,
        title: "Daily Deep Work goal must be between 0 and 20",
      });
      return;
    }

    const categories = categoriesText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    await onSave({
      ...settings,
      focus: {
        goal: goal.trim() || "Scheduled Focus",
        mode,
        categories,
      },
      dailyUnblockLimit: parsedLimit,
      breakDurationMinutes: parsedDuration,
      dailyDeepWorkGoal: parsedDeepWorkGoal,
      lockEditsDuringFocus: lockEdits,
      notificationsEnabled: notifications,
    });
    pop();
  }

  return (
    <Form
      navigationTitle="Focus & Break Settings"
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title="Save Settings"
            icon={Icon.Check}
            onSubmit={handleSubmit}
          />
        </ActionPanel>
      }
    >
      <Form.TextField
        id="goal"
        title="Focus Goal"
        placeholder="Scheduled Focus"
        value={goal}
        onChange={setGoal}
      />
      <Form.Dropdown
        id="mode"
        title="Focus Mode"
        value={mode}
        onChange={(v) => setMode(v as FocusMode)}
      >
        <Form.Dropdown.Item value="block" title="Block selected categories" />
        <Form.Dropdown.Item
          value="allow"
          title="Allow only selected categories"
        />
      </Form.Dropdown>
      <Form.TextField
        id="categories"
        title="Raycast Focus Categories"
        placeholder="social, news, gaming"
        info="Comma-separated Raycast Focus category names or slugs passed to raycast://focus/start. Leave blank to use your default Focus categories."
        value={categoriesText}
        onChange={setCategoriesText}
      />
      <Form.Separator />
      <Form.TextField
        id="dailyLimit"
        title="Daily Unblock Limit"
        placeholder="3"
        info="Maximum number of unblock breaks allowed per day (resets at midnight)."
        value={dailyLimit}
        onChange={setDailyLimit}
      />
      <Form.TextField
        id="breakDuration"
        title="Break Duration (minutes)"
        placeholder="10"
        info="How long Focus stays paused when you take an unblock break."
        value={breakDuration}
        onChange={setBreakDuration}
      />
      <Form.TextField
        id="deepWorkGoal"
        title="Daily Deep Work Goal (sprints)"
        placeholder="2"
        info="Target number of 'Deep Work' Pomodoro sprints per day (0 to hide)."
        value={deepWorkGoal}
        onChange={setDeepWorkGoal}
      />
      <Form.Separator />
      <Form.Checkbox
        id="lockEdits"
        label="Lock schedule & limit edits during active focus hours"
        value={lockEdits}
        onChange={setLockEdits}
      />
      <Form.Checkbox
        id="notifications"
        label="Show macOS notifications on focus start, end, and 1m break warning"
        value={notifications}
        onChange={setNotifications}
      />
    </Form>
  );
}

interface AllowlistPresetFormProps {
  initialPreset?: AllowlistPreset;
  installedApps: InstalledApp[];
  onSave: (preset: AllowlistPreset) => Promise<void>;
}

function AllowlistPresetForm({
  initialPreset,
  installedApps,
  onSave,
}: AllowlistPresetFormProps) {
  const { pop } = useNavigation();
  const [name, setName] = useState(initialPreset?.name ?? "");
  const [nameError, setNameError] = useState<string | undefined>();
  const [apps, setApps] = useState<string[]>(initialPreset?.apps ?? []);
  const [websitesText, setWebsitesText] = useState(
    (initialPreset?.websites ?? []).join(", "),
  );
  const [categoriesText, setCategoriesText] = useState(
    (initialPreset?.categories ?? []).join(", "),
  );

  async function handleSubmit() {
    const trimmedName = name.trim();
    if (!trimmedName) {
      setNameError("Enter a preset name (e.g. Coding, Writing).");
      return;
    }
    const websites = parseCommaList(websitesText);
    const categories = parseCommaList(categoriesText);
    if (apps.length === 0 && websites.length === 0 && categories.length === 0) {
      await showToast({
        style: Toast.Style.Failure,
        title: "Add at least one app, website, or category",
      });
      return;
    }

    await onSave({
      id: initialPreset?.id ?? `preset-${Date.now()}`,
      name: trimmedName,
      apps,
      websites,
      categories,
    });
    pop();
  }

  return (
    <Form
      navigationTitle={
        initialPreset ? "Edit Allowlist Preset" : "Add Allowlist Preset"
      }
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title="Save Preset"
            icon={Icon.Check}
            onSubmit={handleSubmit}
          />
        </ActionPanel>
      }
    >
      <Form.TextField
        id="name"
        title="Preset Name"
        placeholder="e.g. Coding, Writing, Deep Research"
        value={name}
        error={nameError}
        onChange={(v) => {
          setName(v);
          if (nameError) setNameError(undefined);
        }}
      />
      <Form.TagPicker
        id="apps"
        title="Allowed Apps"
        placeholder="Search installed macOS apps..."
        value={apps}
        onChange={setApps}
      >
        {installedApps.map((app) => (
          <Form.TagPicker.Item
            key={app.bundleId}
            value={app.bundleId}
            title={app.name}
            icon={{ fileIcon: app.path }}
          />
        ))}
      </Form.TagPicker>
      <Form.TextField
        id="websites"
        title="Allowed Websites"
        placeholder="github.com, localhost, docs.raycast.com"
        info="Optional comma-separated domains allowed during allowlist sprints."
        value={websitesText}
        onChange={setWebsitesText}
      />
      <Form.TextField
        id="categories"
        title="Allowed Focus Categories"
        placeholder="work, documentation"
        info="Optional comma-separated Raycast Focus category names."
        value={categoriesText}
        onChange={setCategoriesText}
      />
    </Form>
  );
}
