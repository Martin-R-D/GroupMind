/** One usage limit of the person's plan, in the same form for every AI. */
export interface LimitWindow {
  /** The same in every update, so an update can replace just the windows it contains. */
  id: string;
  /** For example "5-hour" or "Weekly". */
  label: string;
  /** 0 to 100. */
  usedPercent: number;
  /** Milliseconds since 1970, if known. */
  resetsAt?: number;
}

/** A limit as a provider reports it. Each provider translates its own format into this. */
export interface ReportedLimit {
  /** Length of the window. Used for the label and the ID, so "5-hour" looks the same everywhere. */
  durationMinutes?: number;
  /** Used when the length is unknown. */
  name: string;
  usedPercent: number;
  resetsAtSeconds?: number;
}

const MINUTES_PER_DAY = 24 * 60;

export function toLimitWindow({ durationMinutes, name, usedPercent, resetsAtSeconds }: ReportedLimit): LimitWindow {
  return {
    id: durationMinutes ? `${durationMinutes}min` : name,
    label: durationMinutes ? durationLabel(durationMinutes) : name,
    usedPercent: Math.min(100, Math.max(0, Math.round(usedPercent))),
    resetsAt: resetsAtSeconds ? resetsAtSeconds * 1000 : undefined,
  };
}

function durationLabel(minutes: number): string {
  if (minutes === 7 * MINUTES_PER_DAY) return "Weekly";
  if (minutes % MINUTES_PER_DAY === 0) return `${minutes / MINUTES_PER_DAY}-day`;
  if (minutes % 60 === 0) return `${minutes / 60}-hour`;
  return `${minutes}-minute`;
}
