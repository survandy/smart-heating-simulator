import express from 'express';
import type { ComparisonReport } from '@hc/core';
import {
  getOrchestrator,
  getComparisonEngine,
  getForecastService,
  getBroadcast,
} from '../state.js';

const router: express.Router = express.Router();

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Parse YYYY-MM-DD; returns null if invalid calendar date. */
function parseCalendarDate(s: string): { y: number; m: number; d: number } | null {
  if (!ISO_DATE_RE.test(s)) return null;
  const parts = s.split('-').map((x) => Number(x));
  const y = parts[0];
  const m = parts[1];
  const d = parts[2];
  if (y === undefined || m === undefined || d === undefined) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  return { y, m, d };
}

/** Inclusive calendar days from start through end (both YYYY-MM-DD). */
function inclusiveCalendarDaySpan(startDate: string, endDate: string): number {
  const a = parseCalendarDate(startDate);
  const b = parseCalendarDate(endDate);
  if (a === null || b === null) return 0;
  const t0 = Date.UTC(a.y, a.m - 1, a.d);
  const t1 = Date.UTC(b.y, b.m - 1, b.d);
  return Math.floor((t1 - t0) / 86_400_000) + 1;
}

let lastReport: ComparisonReport | null = null;

export async function triggerComparison(horizonHours: number): Promise<ComparisonReport> {
  const h = Math.min(168, Math.max(6, horizonHours));

  const orchestrator = getOrchestrator();
  const engine = getComparisonEngine();
  const allForecast = await getForecastService().getForecast(168);

  // Slice to points from ~now onward (30-min buffer to include the current-hour point)
  const now = new Date();
  const forecast = allForecast.filter(
    (p) => new Date(`${String(p.timestamp)}+02:00`).getTime() >= now.getTime() - 30 * 60 * 1000,
  );

  console.log('[comparison] forecast starts at:', forecast[0]?.timestamp, 'points:', forecast.length);

  const snapshot = orchestrator.getLastSnapshot();
  // snapshot.rooms is empty before the first tick — fall back to orchestrator.getRooms()
  // which always reflects the configured rooms with current temperatures
  const rooms = (snapshot?.rooms ?? []).length > 0
    ? snapshot!.rooms
    : orchestrator.getRooms();
  const startTime = new Date();

  const report = await engine.runComparison(rooms, forecast, startTime, h);
  lastReport = report;

  const broadcast = getBroadcast();
  if (broadcast) broadcast({ type: 'comparison', payload: report });

  console.log(
    `[comparison] horizonHours=${h}` +
    ` saved=${report.savedKWh.toFixed(2)} kWh (${report.savedPercent.toFixed(1)}%)` +
    ` COP advantage=${report.copAdvantage.toFixed(2)}`,
  );
  console.log('[comparison] naive runtime:', report.naive.pumpRuntimeMinutes, 'min');
  console.log('[comparison] smart runtime:', report.smart.pumpRuntimeMinutes, 'min');
  console.log('[comparison] naive energy:', report.naive.energyConsumedKWh.toFixed(2), 'kWh');
  console.log('[comparison] smart energy:', report.smart.energyConsumedKWh.toFixed(2), 'kWh');

  return report;
}

/**
 * Replay comparison using Open-Meteo archive weather for [startDate, endDate] (inclusive).
 * Range: 1–31 calendar days. Uses full hourly series as simulation horizon.
 */
export async function triggerHistoricalComparison(
  startDate: string,
  endDate: string,
): Promise<ComparisonReport> {
  if (parseCalendarDate(startDate) === null || parseCalendarDate(endDate) === null) {
    throw new Error('Invalid date; use valid calendar YYYY-MM-DD');
  }
  if (startDate > endDate) {
    throw new Error('startDate must be <= endDate');
  }

  const daySpan = inclusiveCalendarDaySpan(startDate, endDate);
  if (daySpan < 1) {
    throw new Error('Date range must be at least 1 day');
  }
  if (daySpan > 31) {
    throw new Error('Date range must not exceed 31 days');
  }

  const orchestrator = getOrchestrator();
  const engine = getComparisonEngine();
  // Historical data via ForecastService → OpenMeteoProvider (no cache)
  const forecast = await getForecastService().getHistoricalForecast(startDate, endDate);

  if (forecast.length < 6) {
    throw new Error(`Insufficient historical data: ${forecast.length} hourly points`);
  }

  const horizonHours = forecast.length;
  const startTime = new Date(`${startDate}T00:00:00+02:00`);

  console.log(
    '[comparison] historical replay:',
    startDate, '→', endDate,
    'points:', forecast.length,
    'horizonHours:', horizonHours,
    'startTime:', startTime.toISOString(),
  );

  const snapshot = orchestrator.getLastSnapshot();
  const rooms = (snapshot?.rooms ?? []).length > 0
    ? snapshot!.rooms
    : orchestrator.getRooms();

  const report = await engine.runComparison(rooms, forecast, startTime, horizonHours);
  report.locationLabel = `Tallinn, Estonia — ${startDate} → ${endDate}`;
  lastReport = report;

  const broadcast = getBroadcast();
  if (broadcast) broadcast({ type: 'comparison', payload: report });

  console.log(
    `[comparison] historical horizonHours=${horizonHours}` +
    ` saved=${report.savedKWh.toFixed(2)} kWh (${report.savedPercent.toFixed(1)}%)` +
    ` COP advantage=${report.copAdvantage.toFixed(2)}`,
  );

  return report;
}

// GET /api/comparison/run?horizonHours=24
router.get('/run', async (req, res) => {
  const raw = req.query['horizonHours'];
  const horizonHours = Math.min(168, Math.max(6, parseInt(String(raw ?? '48'), 10) || 48));

  const report = await triggerComparison(horizonHours);
  res.json(report);
});

// GET /api/comparison/run-historical?startDate=2024-01-15&endDate=2024-01-22
router.get('/run-historical', async (req, res) => {
  const startDate = String(req.query['startDate'] ?? '');
  const endDate = String(req.query['endDate'] ?? '');

  try {
    const report = await triggerHistoricalComparison(startDate, endDate);
    res.json(report);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(400).json({ error: message });
  }
});

// GET /api/comparison/latest
router.get('/latest', async (_req, res) => {
  if (!lastReport) {
    res.status(404).json({ error: 'No report yet. GET /run to trigger one.' });
    return;
  }
  res.json(lastReport);
});

export { router as comparisonRouter };
