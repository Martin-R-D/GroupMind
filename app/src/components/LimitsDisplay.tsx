import { cn } from "cn";
import type { LimitWindow } from "../../../bridge/src/limits.ts";

const WARNING_PERCENT = 80;

/** How much of the plan's limits is used, as reported with the last answer. */
export function LimitsDisplay({ windows }: { windows: LimitWindow[] }) {
  if (windows.length === 0) return null;
  return (
    <ul aria-label="Plan limits" className="text-muted-foreground ml-auto flex gap-4 px-2 text-sm">
      {windows.map((window) => (
        <li
          key={window.id}
          title={describe(window)}
          aria-label={describe(window)}
          className={cn(window.usedPercent >= WARNING_PERCENT && "text-destructive")}
        >
          {window.label} <span className="font-medium tabular-nums">{window.usedPercent}%</span>
        </li>
      ))}
    </ul>
  );
}

function describe({ label, usedPercent, resetsAt }: LimitWindow): string {
  const text = `${label} limit: ${usedPercent}% used`;
  return resetsAt ? `${text}, resets ${formatTime(resetsAt)}` : text;
}

function formatTime(time: number): string {
  const date = new Date(time);
  const clock = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (date.toDateString() === new Date().toDateString()) return `today at ${clock}`;
  return `${date.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })} at ${clock}`;
}
