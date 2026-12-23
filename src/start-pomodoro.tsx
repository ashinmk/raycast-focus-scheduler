import {
  Action,
  ActionPanel,
  Alert,
  Detail,
  Form,
  Icon,
  Toast,
  confirmAlert,
  popToRoot,
  showToast,
} from "@raycast/api";
import { usePromise } from "@raycast/utils";
import { useState } from "react";
import { loadInstalledApps, parseCommaList } from "./apps";
import { reconcileSchedule } from "./engine";
import {
  discardActivePomodoro,
  extendActivePomodoro,
  finishPomodoroEarly,
  getPomodoroElapsedMs,
  getPomodoroRemainingMs,
  hasPomodoroAllowlist,
  pauseActivePomodoro,
  resumeActivePomodoro,
  startPomodoroRest,
  startPomodoroSprint,
} from "./pomodoro";
import { formatDurationCompact, formatTimestampTime } from "./schedule";
import { loadAllowlistPresets, upsertAllowlistPreset } from "./storage";
import { PomodoroAllowlist } from "./types";

const DURATION_PRESETS = [
  { value: "25", title: "25 minutes (Classic)" },
  { value: "45", title: "45 minutes (Deep Work)" },
  { value: "60", title: "60 minutes (Long Sprint)" },
  { value: "custom", title: "Custom duration..." },
];

const TAG_PRESETS = [
  "None",
  "Deep Work",
  "Coding",
  "Writing",
  "Planning",
  "Learning",
  "Custom...",
];

export default function StartPomodoroCommand() {
  const { data, isLoading, revalidate } = usePromise(async () => {
    const [reconciled, presets, installedApps] = await Promise.all([
      reconcileSchedule(new Date()),
      loadAllowlistPresets(),
      loadInstalledApps(),
    ]);
    return { ...reconciled, presets, installedApps };
  });

  const [goal, setGoal] = useState("");
  const [goalError, setGoalError] = useState<string | undefined>();
  const [durationPreset, setDurationPreset] = useState("45");
  const [customMinutes, setCustomMinutes] = useState("30");
  const [durationError, setDurationError] = useState<string | undefined>();
  const [tagPreset, setTagPreset] = useState("Deep Work");
  const [customTag, setCustomTag] = useState("");
  const [startFocusOutside, setStartFocusOutside] = useState(true);

  const [allowlistSelection, setAllowlistSelection] = useState<string>("none");
  const [selectedApps, setSelectedApps] = useState<string[]>([]);
  const [websitesText, setWebsitesText] = useState("");
  const [categoriesText, setCategoriesText] = useState("");
  const [savePresetName, setSavePresetName] = useState("");

  if (isLoading || !data) {
    return <Detail isLoading markdown="Loading Pomodoro status..." />;
  }

  const now = new Date();
  const nowMs = now.getTime();
  const { state, activeWindow, presets, installedApps } = data;
  const activePomo = state.activePomodoro;

  function handleAllowlistSelectionChange(value: string) {
    setAllowlistSelection(value);
    if (value === "none") {
      setSelectedApps([]);
      setWebsitesText("");
      setCategoriesText("");
      setSavePresetName("");
      return;
    }
    if (value === "custom") {
      return;
    }
    const preset = presets.find((p) => p.id === value);
    if (preset) {
      setSelectedApps(preset.apps);
      setWebsitesText(preset.websites.join(", "));
      setCategoriesText(preset.categories.join(", "));
      setSavePresetName("");
    }
  }

  // If a sprint or rest timer is currently active, show live controls
  if (activePomo) {
    const remainingMs = getPomodoroRemainingMs(activePomo, nowMs);
    const elapsedMs = getPomodoroElapsedMs(activePomo, nowMs);
    const isPaused = activePomo.pausedAt !== null;
    const isRest = activePomo.kind === "rest";
    const usingAllowlist = hasPomodoroAllowlist(activePomo);

    const statusLine = activePomo.pausedByUnblockBreak
      ? "Paused automatically during your unblock break (will auto-resume)"
      : isPaused
        ? usingAllowlist && activeWindow
          ? "Paused (scheduled Focus block temporarily restored)"
          : "Paused"
        : `Running — ends at ${formatTimestampTime(activePomo.endsAt)}`;

    const appNameByBundle = new Map(
      installedApps.map((a) => [a.bundleId, a.name]),
    );
    const allowlistLines: string[] = [];
    if (usingAllowlist && activePomo.allowlist) {
      const appNames = activePomo.allowlist.apps.map(
        (id) => appNameByBundle.get(id) ?? id,
      );
      allowlistLines.push(
        ``,
        `### Strict Allowlist Active${activePomo.allowlist.presetName ? ` (${activePomo.allowlist.presetName})` : ""}`,
        ...(appNames.length > 0 ? [`- **Apps:** ${appNames.join(", ")}`] : []),
        ...(activePomo.allowlist.websites.length > 0
          ? [`- **Websites:** ${activePomo.allowlist.websites.join(", ")}`]
          : []),
        ...(activePomo.allowlist.categories.length > 0
          ? [`- **Categories:** ${activePomo.allowlist.categories.join(", ")}`]
          : []),
      );
    }

    const markdown = [
      `# ${isRest ? "Pomodoro Rest" : activePomo.goal}`,
      ``,
      `- **Status:** ${statusLine}`,
      `- **Time Remaining:** ${formatDurationCompact(remainingMs)}`,
      `- **Elapsed Active Time:** ${formatDurationCompact(elapsedMs)} (planned ${activePomo.plannedMinutes}m)`,
      ...(activePomo.tag ? [`- **Tag:** \`${activePomo.tag}\``] : []),
      ...allowlistLines,
      ...(isRest
        ? [
            ``,
            `_Screen-away rest timer — blocked sites remain blocked to protect your daily unblock budget._`,
          ]
        : usingAllowlist && activeWindow
          ? [
              ``,
              `_When this sprint finishes or pauses, your scheduled Focus window (until ${formatTimestampTime(activeWindow.endTimestamp)}) is automatically restored._`,
            ]
          : activeWindow
            ? [
                ``,
                `_Layered on top of your scheduled Focus window (until ${formatTimestampTime(activeWindow.endTimestamp)})._`,
              ]
            : activePomo.startedFocusExternally
              ? [``, `_Raycast Focus was also started for this sprint._`]
              : []),
    ].join("\n");

    return (
      <Detail
        navigationTitle={isRest ? "Pomodoro Rest" : "Active Pomodoro Sprint"}
        markdown={markdown}
        actions={
          <ActionPanel>
            {isPaused ? (
              <Action
                title="Resume Timer"
                icon={Icon.Play}
                onAction={async () => {
                  await resumeActivePomodoro(new Date());
                  await revalidate();
                  await showToast({
                    style: Toast.Style.Success,
                    title: "Pomodoro resumed",
                  });
                }}
              />
            ) : (
              <Action
                title="Pause Timer"
                icon={Icon.Pause}
                onAction={async () => {
                  await pauseActivePomodoro(new Date());
                  await revalidate();
                  await showToast({
                    style: Toast.Style.Success,
                    title: "Pomodoro paused",
                  });
                }}
              />
            )}

            {!isRest && (
              <Action
                title="Finish Early & Log Sprint"
                icon={Icon.CheckCircle}
                onAction={async () => {
                  const logged = await finishPomodoroEarly(new Date());
                  await revalidate();
                  await showToast({
                    style: Toast.Style.Success,
                    title: logged
                      ? `Logged ${logged.actualMinutes}m sprint`
                      : "Sprint finished",
                  });
                  await popToRoot();
                }}
              />
            )}

            <Action
              title="Extend by 5 Minutes"
              icon={Icon.PlusCircle}
              onAction={async () => {
                await extendActivePomodoro(5, new Date());
                await revalidate();
                await showToast({
                  style: Toast.Style.Success,
                  title: "Extended by 5 minutes",
                });
              }}
            />
            <Action
              title="Extend by 10 Minutes"
              icon={Icon.PlusCircle}
              onAction={async () => {
                await extendActivePomodoro(10, new Date());
                await revalidate();
                await showToast({
                  style: Toast.Style.Success,
                  title: "Extended by 10 minutes",
                });
              }}
            />

            <Action
              title={isRest ? "End Rest Early" : "Discard Sprint"}
              icon={Icon.Trash}
              style={Action.Style.Destructive}
              onAction={async () => {
                if (!isRest) {
                  const confirmed = await confirmAlert({
                    title: "Discard active sprint?",
                    message:
                      "This sprint will not be saved to your Pomodoro Log.",
                    primaryAction: {
                      title: "Discard",
                      style: Alert.ActionStyle.Destructive,
                    },
                  });
                  if (!confirmed) return;
                }
                await discardActivePomodoro(new Date());
                await revalidate();
                await showToast({
                  style: Toast.Style.Success,
                  title: isRest ? "Rest ended" : "Sprint discarded",
                });
                await popToRoot();
              }}
            />
          </ActionPanel>
        }
      />
    );
  }

  const showAllowlistFields = allowlistSelection !== "none";

  async function handleStartSprint() {
    const trimmedGoal = goal.trim();
    if (!trimmedGoal) {
      setGoalError("Enter a specific goal for this sprint.");
      return;
    }

    const parsedMinutes =
      durationPreset === "custom"
        ? Number.parseInt(customMinutes, 10)
        : Number.parseInt(durationPreset, 10);
    if (
      Number.isNaN(parsedMinutes) ||
      parsedMinutes < 1 ||
      parsedMinutes > 240
    ) {
      setDurationError("Duration must be between 1 and 240 minutes.");
      return;
    }

    const resolvedTag =
      tagPreset === "None"
        ? undefined
        : tagPreset === "Custom..."
          ? customTag.trim() || undefined
          : tagPreset;

    let allowlist: PomodoroAllowlist | undefined;
    if (showAllowlistFields) {
      const websites = parseCommaList(websitesText);
      const categories = parseCommaList(categoriesText);
      if (
        selectedApps.length === 0 &&
        websites.length === 0 &&
        categories.length === 0
      ) {
        await showToast({
          style: Toast.Style.Failure,
          title: "Allowlist is empty",
          message:
            "Pick at least one app, website, or category — or switch Allowlist to None.",
        });
        return;
      }

      const matchedPreset = presets.find((p) => p.id === allowlistSelection);
      const trimmedNewPresetName = savePresetName.trim();
      if (trimmedNewPresetName) {
        await upsertAllowlistPreset({
          id: `preset-${Date.now()}`,
          name: trimmedNewPresetName,
          apps: selectedApps,
          websites,
          categories,
        });
      }

      allowlist = {
        presetName: trimmedNewPresetName || matchedPreset?.name,
        apps: selectedApps,
        websites,
        categories,
      };
    }

    await startPomodoroSprint(
      {
        goal: trimmedGoal,
        durationMinutes: parsedMinutes,
        tag: resolvedTag,
        startFocusOutsideSchedule: startFocusOutside,
        allowlist,
      },
      new Date(),
    );

    await showToast({
      style: Toast.Style.Success,
      title: allowlist
        ? `Started ${parsedMinutes}m allowlist sprint`
        : `Started ${parsedMinutes}m sprint`,
      message: trimmedGoal,
    });
    await popToRoot();
  }

  async function handleStartRest(minutes: number) {
    await startPomodoroRest(minutes, new Date());
    await showToast({
      style: Toast.Style.Success,
      title: `Started ${minutes}m screen-away rest`,
    });
    await popToRoot();
  }

  return (
    <Form
      navigationTitle="Start Pomodoro Sprint"
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title="Start Pomodoro Sprint"
            icon={Icon.Play}
            onSubmit={handleStartSprint}
          />
          <Action
            title="Start 5M Screen-Away Rest"
            icon={Icon.MugSteam}
            onAction={() => handleStartRest(5)}
          />
          <Action
            title="Start 10M Screen-Away Rest"
            icon={Icon.MugSteam}
            onAction={() => handleStartRest(10)}
          />
        </ActionPanel>
      }
    >
      <Form.Description
        title="Schedule Context"
        text={
          showAllowlistFields && activeWindow
            ? `Allowlist mode will temporarily switch Raycast Focus to allow ONLY your selected items, then restore your scheduled Focus (until ${formatTimestampTime(activeWindow.endTimestamp)}) when the sprint ends or pauses.`
            : activeWindow
              ? `Running on top of your active Focus window (until ${formatTimestampTime(activeWindow.endTimestamp)}). Your 9–5 Focus stays uninterrupted.`
              : "Outside scheduled Focus hours. You can optionally start Raycast Focus or use a strict allowlist for this sprint."
        }
      />
      <Form.TextField
        id="goal"
        title="Sprint Goal"
        placeholder="e.g. Finish auth refactor, draft Q1 spec"
        value={goal}
        error={goalError}
        onChange={(v) => {
          setGoal(v);
          if (goalError) setGoalError(undefined);
        }}
      />
      <Form.Dropdown
        id="durationPreset"
        title="Duration"
        value={durationPreset}
        onChange={(v) => {
          setDurationPreset(v);
          setDurationError(undefined);
        }}
      >
        {DURATION_PRESETS.map((p) => (
          <Form.Dropdown.Item key={p.value} value={p.value} title={p.title} />
        ))}
      </Form.Dropdown>

      {durationPreset === "custom" && (
        <Form.TextField
          id="customMinutes"
          title="Custom Minutes"
          placeholder="45"
          value={customMinutes}
          error={durationError}
          onChange={(v) => {
            setCustomMinutes(v);
            setDurationError(undefined);
          }}
        />
      )}

      <Form.Dropdown
        id="tagPreset"
        title="Project / Tag"
        value={tagPreset}
        onChange={setTagPreset}
      >
        {TAG_PRESETS.map((t) => (
          <Form.Dropdown.Item key={t} value={t} title={t} />
        ))}
      </Form.Dropdown>

      {tagPreset === "Custom..." && (
        <Form.TextField
          id="customTag"
          title="Custom Tag"
          placeholder="e.g. Client Project"
          value={customTag}
          onChange={setCustomTag}
        />
      )}

      <Form.Separator />

      <Form.Dropdown
        id="allowlistSelection"
        title="Strict Allowlist"
        value={allowlistSelection}
        onChange={handleAllowlistSelectionChange}
        info="Optionally restrict macOS to only specific apps, websites, and Focus categories during this sprint."
      >
        <Form.Dropdown.Item value="none" title="None (Keep Current Focus)" />
        {presets.map((preset) => (
          <Form.Dropdown.Item
            key={preset.id}
            value={preset.id}
            title={`Preset: ${preset.name} (${preset.apps.length} apps)`}
          />
        ))}
        <Form.Dropdown.Item value="custom" title="Custom Allowlist..." />
      </Form.Dropdown>

      {showAllowlistFields && (
        <>
          <Form.TagPicker
            id="allowedApps"
            title="Allowed Apps"
            placeholder="Search installed macOS apps..."
            value={selectedApps}
            onChange={setSelectedApps}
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
            id="allowedWebsites"
            title="Allowed Websites"
            placeholder="github.com, localhost, docs.raycast.com"
            info="Optional comma-separated domains allowed in your browser during this sprint."
            value={websitesText}
            onChange={setWebsitesText}
          />
          <Form.TextField
            id="allowedCategories"
            title="Allowed Focus Categories"
            placeholder="work, documentation"
            info="Optional comma-separated Raycast Focus category names."
            value={categoriesText}
            onChange={setCategoriesText}
          />
          <Form.TextField
            id="savePresetName"
            title="Save as Preset (Optional)"
            placeholder="e.g. Deep Coding"
            info="Enter a name to save this allowlist for future sprints."
            value={savePresetName}
            onChange={setSavePresetName}
          />
        </>
      )}

      {!activeWindow && !showAllowlistFields && (
        <Form.Checkbox
          id="startFocusOutside"
          label="Also start Raycast Focus for this sprint"
          value={startFocusOutside}
          onChange={setStartFocusOutside}
        />
      )}
    </Form>
  );
}
