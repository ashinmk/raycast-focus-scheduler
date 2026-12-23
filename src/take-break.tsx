import {
  Action,
  ActionPanel,
  Detail,
  Form,
  Icon,
  Toast,
  popToRoot,
  showToast,
} from "@raycast/api";
import { usePromise } from "@raycast/utils";
import { useState } from "react";
import { endBreakEarly, reconcileSchedule, startUnblockBreak } from "./engine";
import {
  formatDurationCompact,
  formatTimestampTime,
  getNextWindow,
} from "./schedule";

const PRESET_REASONS = [
  "Urgent message / Slack",
  "Quick docs / work lookup",
  "Short mental reset",
  "Personal errand",
  "Custom reason...",
];

export default function TakeBreakCommand() {
  const { data, isLoading, revalidate } = usePromise(async () => {
    return await reconcileSchedule(new Date());
  });

  const [selectedPreset, setSelectedPreset] = useState<string>(
    PRESET_REASONS[0],
  );
  const [customReason, setCustomReason] = useState<string>("");
  const [reasonError, setReasonError] = useState<string | undefined>();

  if (isLoading || !data) {
    return <Detail isLoading markdown="Checking Focus schedule status..." />;
  }

  const now = new Date();
  const { settings, state, activeWindow } = data;
  const remaining = Math.max(
    0,
    settings.dailyUnblockLimit - state.unblocksUsedToday,
  );

  // Case 1: Already on a break -> show countdown and allow ending early
  if (state.activeBreak && activeWindow) {
    const msLeft = Math.max(0, state.activeBreak.endsAt - now.getTime());
    const markdown = [
      `# Break in Progress`,
      ``,
      `- **Ends at:** ${formatTimestampTime(state.activeBreak.endsAt)} (${formatDurationCompact(msLeft)} remaining)`,
      `- **Reason:** ${state.activeBreak.reason}`,
      `- **Focus window ends:** ${formatTimestampTime(activeWindow.endTimestamp)}`,
      `- **Unblocks remaining today:** ${remaining} of ${settings.dailyUnblockLimit}`,
      ``,
      `Raycast Focus will automatically resume when the break timer ends, or you can resume right now.`,
    ].join("\n");

    return (
      <Detail
        markdown={markdown}
        actions={
          <ActionPanel>
            <Action
              title="End Break Early & Resume Focus"
              icon={Icon.Play}
              onAction={async () => {
                await endBreakEarly(new Date());
                await showToast({
                  style: Toast.Style.Success,
                  title: "Focus resumed",
                });
                await revalidate();
                await popToRoot();
              }}
            />
          </ActionPanel>
        }
      />
    );
  }

  // Case 2: Not currently in an active scheduled focus window
  if (!activeWindow) {
    const next = getNextWindow(settings, now);
    const markdown = [
      `# No Scheduled Focus Active`,
      ``,
      `You don't need an unblock break right now.`,
      ``,
      next
        ? `**Next scheduled window:** ${next.ruleLabel} (${formatTimestampTime(next.startTimestamp)} – ${formatTimestampTime(next.endTimestamp)})`
        : `**Next scheduled window:** None configured or schedule is disabled.`,
    ].join("\n");

    return <Detail markdown={markdown} />;
  }

  // Case 3: Daily unblock limit exhausted
  if (remaining <= 0) {
    const breakList =
      state.todayBreaks.length > 0
        ? state.todayBreaks
            .map(
              (b, idx) =>
                `${idx + 1}. **${formatTimestampTime(b.startedAt)}** — ${b.reason}`,
            )
            .join("\n")
        : "_No breaks logged._";

    const markdown = [
      `# Daily Unblock Limit Reached`,
      ``,
      `You have used all **${settings.dailyUnblockLimit}/${settings.dailyUnblockLimit}** unblocks for today.`,
      ``,
      `- **Current Focus window ends:** ${formatTimestampTime(activeWindow.endTimestamp)}`,
      `- **Budget resets:** Tomorrow at 00:00`,
      ``,
      `### Today's Breaks`,
      breakList,
    ].join("\n");

    return <Detail markdown={markdown} />;
  }

  // Case 4: Eligible to take a break -> moderate friction confirmation form
  async function handleSubmit() {
    const finalReason =
      selectedPreset === "Custom reason..."
        ? customReason.trim()
        : selectedPreset;
    if (!finalReason) {
      setReasonError("Please enter a brief reason before unblocking.");
      return;
    }

    try {
      await startUnblockBreak(finalReason, new Date());
      await showToast({
        style: Toast.Style.Success,
        title: `Focus paused for ${settings.breakDurationMinutes} min`,
        message: `${remaining - 1} unblock${remaining - 1 === 1 ? "" : "s"} left today`,
      });
      await popToRoot();
    } catch (err) {
      await showToast({
        style: Toast.Style.Failure,
        title: "Could not start break",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const breakEndPreview = Math.min(
    now.getTime() + settings.breakDurationMinutes * 60_000,
    activeWindow.endTimestamp,
  );

  return (
    <Form
      navigationTitle="Take Focus Break"
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title={`Unblock for ${settings.breakDurationMinutes} Minutes`}
            icon={Icon.MugSteam}
            onSubmit={handleSubmit}
          />
        </ActionPanel>
      }
    >
      <Form.Description
        title="Unblock Budget"
        text={`Using unblock #${state.unblocksUsedToday + 1} of ${settings.dailyUnblockLimit} today. Focus will automatically resume at ${formatTimestampTime(breakEndPreview)}.`}
      />
      <Form.Dropdown
        id="presetReason"
        title="Why are you unblocking?"
        value={selectedPreset}
        onChange={(val) => {
          setSelectedPreset(val);
          setReasonError(undefined);
        }}
      >
        {PRESET_REASONS.map((reason) => (
          <Form.Dropdown.Item key={reason} value={reason} title={reason} />
        ))}
      </Form.Dropdown>

      {selectedPreset === "Custom reason..." && (
        <Form.TextField
          id="customReason"
          title="Reason"
          placeholder="e.g. Need to check a deployment alert"
          value={customReason}
          error={reasonError}
          onChange={(val) => {
            setCustomReason(val);
            if (reasonError) setReasonError(undefined);
          }}
        />
      )}
    </Form>
  );
}
