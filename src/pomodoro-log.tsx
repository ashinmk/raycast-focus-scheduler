import {
  Action,
  ActionPanel,
  Alert,
  Clipboard,
  Color,
  Icon,
  LaunchType,
  List,
  Toast,
  confirmAlert,
  launchCommand,
  showToast,
} from "@raycast/api";
import { usePromise } from "@raycast/utils";
import { useMemo, useState } from "react";
import {
  countTodayDeepWorkSprints,
  formatPomodoroLogCsv,
  formatPomodoroLogMarkdown,
} from "./pomodoro";
import { formatTimestampTime, getLocalDateKey } from "./schedule";
import {
  deletePomodoroLogEntry,
  loadPomodoroLog,
  loadSettings,
} from "./storage";
import { PomodoroLogEntry } from "./types";

function formatTotalMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  return `${mins}m`;
}

function getStartOfWeekDateKey(now: Date): string {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  const day = d.getDay(); // 0 = Sun, 1 = Mon ...
  const diffToMonday = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diffToMonday);
  return getLocalDateKey(d);
}

export default function PomodoroLogCommand() {
  const { data, isLoading, revalidate } = usePromise(async () => {
    const [entries, settings] = await Promise.all([
      loadPomodoroLog(),
      loadSettings(),
    ]);
    return { entries, settings };
  });
  const entries = data?.entries ?? [];
  const deepWorkGoal = data?.settings.dailyDeepWorkGoal ?? 2;
  const [selectedTag, setSelectedTag] = useState<string>("all");

  const now = new Date();
  const todayKey = getLocalDateKey(now);
  const weekStartKey = getStartOfWeekDateKey(now);
  const todayDeepWorkCount = countTodayDeepWorkSprints(entries, todayKey);
  const deepWorkGoalMet =
    deepWorkGoal > 0 && todayDeepWorkCount >= deepWorkGoal;

  const distinctTags = useMemo(() => {
    const set = new Set<string>();
    for (const e of entries) {
      if (e.tag) set.add(e.tag);
    }
    return [...set].sort();
  }, [entries]);

  const filteredEntries = useMemo(() => {
    if (selectedTag === "all") return entries;
    if (selectedTag === "__untagged__") return entries.filter((e) => !e.tag);
    return entries.filter((e) => e.tag === selectedTag);
  }, [entries, selectedTag]);

  const todayEntries = useMemo(
    () => filteredEntries.filter((e) => e.dateKey === todayKey),
    [filteredEntries, todayKey],
  );
  const weekEntries = useMemo(
    () => filteredEntries.filter((e) => e.dateKey >= weekStartKey),
    [filteredEntries, weekStartKey],
  );

  const todayMins = todayEntries.reduce((sum, e) => sum + e.actualMinutes, 0);
  const weekMins = weekEntries.reduce((sum, e) => sum + e.actualMinutes, 0);
  const allTimeMins = filteredEntries.reduce(
    (sum, e) => sum + e.actualMinutes,
    0,
  );

  const groupedByDate = useMemo(() => {
    const map = new Map<string, PomodoroLogEntry[]>();
    for (const entry of filteredEntries) {
      const list = map.get(entry.dateKey) ?? [];
      list.push(entry);
      map.set(entry.dateKey, list);
    }
    return [...map.entries()];
  }, [filteredEntries]);

  async function copyMarkdown(subset: PomodoroLogEntry[], heading: string) {
    const md = formatPomodoroLogMarkdown(subset, heading);
    await Clipboard.copy(md);
    await showToast({
      style: Toast.Style.Success,
      title: `Copied ${heading} as Markdown`,
    });
  }

  async function copyCsv(subset: PomodoroLogEntry[]) {
    const csv = formatPomodoroLogCsv(subset);
    await Clipboard.copy(csv);
    await showToast({
      style: Toast.Style.Success,
      title: `Copied ${subset.length} sessions as CSV`,
    });
  }

  async function handleDelete(entry: PomodoroLogEntry) {
    const confirmed = await confirmAlert({
      title: `Delete "${entry.goal}"?`,
      message: `${entry.dateKey} • ${entry.actualMinutes}m`,
      primaryAction: {
        title: "Delete Entry",
        style: Alert.ActionStyle.Destructive,
      },
    });
    if (!confirmed) return;

    await deletePomodoroLogEntry(entry.id);
    await revalidate();
    await showToast({ style: Toast.Style.Success, title: "Entry deleted" });
  }

  return (
    <List
      isLoading={isLoading}
      searchBarPlaceholder="Search completed Pomodoro sprints..."
      searchBarAccessory={
        <List.Dropdown
          tooltip="Filter by Tag"
          value={selectedTag}
          onChange={setSelectedTag}
        >
          <List.Dropdown.Item title="All Tags" value="all" />
          <List.Dropdown.Item title="Untagged" value="__untagged__" />
          {distinctTags.map((tag) => (
            <List.Dropdown.Item key={tag} title={tag} value={tag} />
          ))}
        </List.Dropdown>
      }
    >
      {filteredEntries.length === 0 ? (
        <List.EmptyView
          icon={Icon.Clock}
          title="No Pomodoro Sprints Logged Yet"
          description="Start a focused Pomodoro sprint to log your sessions here."
          actions={
            <ActionPanel>
              <Action
                title="Start Pomodoro Sprint"
                icon={Icon.Play}
                onAction={() =>
                  launchCommand({
                    name: "start-pomodoro",
                    type: LaunchType.UserInitiated,
                  })
                }
              />
            </ActionPanel>
          }
        />
      ) : (
        <>
          <List.Section title="Summary">
            <List.Item
              icon={{ source: Icon.BarChart, tintColor: Color.Green }}
              title={`Today: ${formatTotalMinutes(todayMins)} (${todayEntries.length} sprint${todayEntries.length === 1 ? "" : "s"})`}
              subtitle={`This Week: ${formatTotalMinutes(weekMins)} (${weekEntries.length}) • All Time: ${formatTotalMinutes(allTimeMins)} (${filteredEntries.length})`}
              accessories={
                deepWorkGoal > 0
                  ? [
                      {
                        tag: {
                          value: `Deep Work ${todayDeepWorkCount}/${deepWorkGoal}${deepWorkGoalMet ? " ✓" : ""}`,
                          color: deepWorkGoalMet ? Color.Green : Color.Purple,
                        },
                      },
                    ]
                  : undefined
              }
              actions={
                <ActionPanel>
                  <Action
                    title="Copy Today as Markdown"
                    icon={Icon.Clipboard}
                    onAction={() =>
                      copyMarkdown(todayEntries, `Pomodoro Log — ${todayKey}`)
                    }
                  />
                  <Action
                    title="Copy This Week as Markdown"
                    icon={Icon.Clipboard}
                    onAction={() =>
                      copyMarkdown(
                        weekEntries,
                        `Pomodoro Log — Week of ${weekStartKey}`,
                      )
                    }
                  />
                  <Action
                    title="Copy All as Markdown"
                    icon={Icon.Document}
                    onAction={() =>
                      copyMarkdown(filteredEntries, "Pomodoro Log — All Time")
                    }
                  />
                  <Action
                    title="Copy All as CSV"
                    icon={Icon.Download}
                    onAction={() => copyCsv(filteredEntries)}
                  />
                  <Action
                    title="Start New Pomodoro Sprint"
                    icon={Icon.Play}
                    onAction={() =>
                      launchCommand({
                        name: "start-pomodoro",
                        type: LaunchType.UserInitiated,
                      })
                    }
                  />
                </ActionPanel>
              }
            />
          </List.Section>

          {groupedByDate.map(([dateKey, dayEntries]) => {
            const dayMins = dayEntries.reduce(
              (sum, e) => sum + e.actualMinutes,
              0,
            );
            const sectionTitle =
              dateKey === todayKey ? `Today (${dateKey})` : dateKey;
            return (
              <List.Section
                key={dateKey}
                title={sectionTitle}
                subtitle={`${dayEntries.length} sprint${dayEntries.length === 1 ? "" : "s"} • ${formatTotalMinutes(dayMins)}`}
              >
                {dayEntries.map((entry) => (
                  <List.Item
                    key={entry.id}
                    icon={{
                      source:
                        entry.status === "completed"
                          ? Icon.CheckCircle
                          : Icon.Clock,
                      tintColor:
                        entry.status === "completed"
                          ? Color.Green
                          : Color.Yellow,
                    }}
                    title={entry.goal}
                    subtitle={`${formatTimestampTime(entry.startedAt)} – ${formatTimestampTime(entry.endedAt)}`}
                    accessories={[
                      ...(entry.tag
                        ? [{ tag: { value: entry.tag, color: Color.Blue } }]
                        : []),
                      ...(entry.status === "completed-early"
                        ? [{ tag: { value: "Early", color: Color.Orange } }]
                        : []),
                      { text: `${entry.actualMinutes}m` },
                    ]}
                    actions={
                      <ActionPanel>
                        <Action
                          title="Copy Day as Markdown"
                          icon={Icon.Clipboard}
                          onAction={() =>
                            copyMarkdown(
                              dayEntries,
                              `Pomodoro Log — ${dateKey}`,
                            )
                          }
                        />
                        <Action
                          title="Copy All as CSV"
                          icon={Icon.Download}
                          onAction={() => copyCsv(filteredEntries)}
                        />
                        <Action
                          title="Start New Pomodoro Sprint"
                          icon={Icon.Play}
                          onAction={() =>
                            launchCommand({
                              name: "start-pomodoro",
                              type: LaunchType.UserInitiated,
                            })
                          }
                        />
                        <Action
                          title="Delete Entry"
                          icon={Icon.Trash}
                          style={Action.Style.Destructive}
                          onAction={() => handleDelete(entry)}
                        />
                      </ActionPanel>
                    }
                  />
                ))}
              </List.Section>
            );
          })}
        </>
      )}
    </List>
  );
}
