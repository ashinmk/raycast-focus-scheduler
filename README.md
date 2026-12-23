# Focus Scheduler for Raycast

Automatically turn **Raycast Focus** on and off on a recurring schedule (e.g. weekdays 09:00–17:00), with a daily unblock budget and timed breaks that automatically resume Focus.

## Features

- **Multiple Day/Time Rules** — Define one or more schedule rules (default: Weekdays 09:00–17:00) sharing a single Focus configuration and unblock budget.
- **Raycast Focus Integration** — Passes your configured goal, mode (`block` or `allow`), categories, and remaining window duration to `raycast://focus/start`, and uses `pause` / `resume` / `complete` deeplinks silently in the background.
- **Daily Unblock Budget & Timed Breaks** — Limit how many times you can unblock per day (resets at midnight) and how long each break lasts (default: 3 unblocks/day, 10 minutes each), with an option to end a break early.
- **Moderate Friction & Edit Lock** — Requires selecting or entering a brief reason before unblocking, and optionally locks schedule/limit/skip-today edits while a focus window is active.
- **Menu Bar Status & Background Runner** — Runs every minute to keep Raycast Focus synced across window transitions, break expirations, and Mac sleep/wake, with macOS notifications on start, end, and 1 minute before a break ends.
- **Layered Pomodoro Sprints & Log** — Run goal-focused sprints (25m / 45m / 60m / custom) with project tags on top of your 9–5 schedule without interrupting Raycast Focus (or optionally start Raycast Focus when outside scheduled hours). Supports **strict allowlist mode** (`mode=allow`) with reusable presets and an installed macOS app picker (plus optional allowed websites & Focus categories) that automatically restores your 9–5 Focus block when the sprint ends or pauses. Also supports extend (+5m/+10m), finish early, screen-away rest timers, auto-pause during unblock breaks, and a dedicated **Pomodoro Log** with Today / This Week / All Time stats and Markdown / CSV export.
- **Master Toggle & Skip Today** — Easily pause scheduling for a holiday or day off (automatically resumes tomorrow).

## Running Locally

```bash
npm install
npm run dev
```

Once running in Raycast:
1. Open **Focus Schedule Status** once to enable the menu bar item and 1-minute background sync.
2. Open **Manage Focus Schedule** to customize your rules, Raycast Focus categories, unblock limit, and break duration.
3. Optionally assign a hotkey to **Take Focus Break** for quick access during work hours.
