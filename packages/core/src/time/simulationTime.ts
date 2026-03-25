import type { WeatherPoint } from '@hc/shared';

/**
 * Deterministic time helpers for simulation / comparison (no `Date.now()`).
 *
 * **Timestamps:** `Date` values and full ISO strings (incl. `Z`) are interpreted in UTC via `Date` parsing.
 * **Open-Meteo local strings:** `YYYY-MM-DDTHH:mm` without offset are treated as Europe/Tallinn wall time
 * (`+02:00`), matching the historical `ComparisonEngine` slice logic.
 *
 * **Occupancy / setback:** `ComparisonEngine` still uses `Date#getHours()` / `getDay()` in the host timezone;
 * integration tests set `TZ=UTC` for stable results.
 */
const OPEN_METEO_LOCAL_STAMP_LEN = 16;

function hasExplicitOffset(isoLike: string): boolean {
  return isoLike.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(isoLike);
}

/**
 * Monotonic milliseconds for a weather sample, matching historical comparison behavior
 * for local Open-Meteo strings.
 */
export function weatherPointTimeMs(point: WeatherPoint): number {
  const ts = point.timestamp;
  if (ts instanceof Date) {
    return ts.getTime();
  }
  const s = String(ts);
  if (s.length === OPEN_METEO_LOCAL_STAMP_LEN && !hasExplicitOffset(s)) {
    return new Date(`${s}:00+02:00`).getTime();
  }
  return new Date(s).getTime();
}

/** Forecast points on or after `simTime - toleranceMs` (inclusive lower bound). */
export function filterForecastFromSimTime(
  forecast: WeatherPoint[],
  simTime: Date,
  toleranceMs: number,
): WeatherPoint[] {
  const simMs = simTime.getTime();
  return forecast.filter((p) => weatherPointTimeMs(p) >= simMs - toleranceMs);
}
