import type { DhwDrawWindow } from './types.js';

/**
 * Minute-of-day UTC [0, 1440). Handles overnight windows when end <= start.
 */
export function minuteOfDayUtc(d: Date): number {
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

function inWindow(mod: number, start: number, end: number): boolean {
  if (end > start) return mod >= start && mod < end;
  return mod >= start || mod < end;
}

/** Aggregate draw cooling rate (°C/h) for all active windows. */
export function drawCoolingAtMinute(
  profile: { windows: { startMinuteUtc: number; endMinuteUtc: number; drawCoolingCPerHour: number }[] },
  now: Date,
): number {
  const mod = minuteOfDayUtc(now);
  let sum = 0;
  for (const w of profile.windows) {
    if (inWindow(mod, w.startMinuteUtc, w.endMinuteUtc)) {
      sum += w.drawCoolingCPerHour;
    }
  }
  return sum;
}

/** Synthetic morning/evening profile for benchmarks (UTC). */
export function defaultBenchmarkDhwDrawProfile(): { windows: DhwDrawWindow[] } {
  return {
    windows: [
      { startMinuteUtc: 6 * 60 + 30, endMinuteUtc: 8 * 60, drawCoolingCPerHour: 10 },
      { startMinuteUtc: 19 * 60, endMinuteUtc: 21 * 60, drawCoolingCPerHour: 6 },
    ],
  };
}
