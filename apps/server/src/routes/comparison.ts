import express from 'express';
import type { BenchmarkEvaluationMetrics, ComparisonReport } from '@hc/core';
import {
  BENCHMARK_SCENARIOS,
  buildEvaluationMetrics,
  cloneRooms,
  createBenchmarkComparisonEngine,
  createBenchmarkMpcComparisonEngine,
  validateScenario,
} from '@hc/core';
import type { PricePoint } from '@hc/forecast';
import { nordPoolProvider } from '@hc/forecast';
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

type NordPoolFetchResult = { prices: PricePoint[]; ok: boolean };

async function fetchComparisonPrices(
  startTime: Date,
  horizonHours: number,
): Promise<NordPoolFetchResult> {
  const priceStart = new Date(startTime.getTime() - 3600 * 1000);
  const priceEnd = new Date(startTime.getTime() + horizonHours * 3600 * 1000);
  try {
    const prices = await nordPoolProvider.getPrices(priceStart, priceEnd);
    console.log(`[comparison] Nord Pool prices: ${prices.length} points`);
    return { prices, ok: true };
  } catch (err) {
    console.warn('[comparison] Nord Pool unavailable, running without prices', err);
    return { prices: [], ok: false };
  }
}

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
  const priceFetch = await fetchComparisonPrices(startTime, h);
  let prices = priceFetch.prices;

  const pricePatch: Partial<
    Pick<ComparisonReport, 'pricesUnavailableReason' | 'pricesCoverageHours' | 'pricesRequiredHours'>
  > = {};

  if (!priceFetch.ok) {
    pricePatch.pricesUnavailableReason = 'API_ERROR';
  } else {
    const coverageHours = prices.length;
    // Nord Pool publishes max ~36h ahead (today + tomorrow after 13:00 CET).
    // For any horizon > 36h, we only require 24h minimum coverage.
    const requiredHours = Math.min(h * 0.8, 24);
    if (coverageHours < requiredHours) {
      console.log(
        `[comparison] Nord Pool coverage insufficient: ${coverageHours}h of ${h}h required — disabling price optimization`,
      );
      prices = [];
      pricePatch.pricesUnavailableReason = 'INSUFFICIENT_COVERAGE';
      pricePatch.pricesCoverageHours = coverageHours;
      pricePatch.pricesRequiredHours = requiredHours;
    }
  }

  const lastTs =
    prices.length > 0 ? prices[prices.length - 1]?.timestamp : undefined;
  console.log(
    `[comparison] Nord Pool prices available: ${prices.length} points, covering until: ${
      lastTs instanceof Date ? lastTs.toISOString() : 'none'
    }`,
  );

  const report = await engine.runComparison(rooms, forecast, startTime, h, prices);
  Object.assign(report, pricePatch);
  lastReport = report;

  const broadcast = getBroadcast();
  if (broadcast) broadcast({ type: 'comparison', payload: report });

  console.log(
    `[comparison] horizonHours=${h}` +
    ` saved=${report.savedKWh.toFixed(2)} kWh (${report.savedPercent.toFixed(1)}%)` +
    ` COP advantage=${report.copAdvantage.toFixed(2)}` +
    ` savedEur=${report.savedEur.toFixed(4)} (${report.savedEurPct.toFixed(1)}%)` +
    ` avgPricePaid naive=${report.naive.avgPriceEurKwh.toFixed(5)} smart=${report.smart.avgPriceEurKwh.toFixed(5)} €/kWh` +
    ` prices=${report.pricesAvailable}`,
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

  const priceFetch = await fetchComparisonPrices(startTime, horizonHours);
  let prices = priceFetch.prices;
  const histPricePatch: Partial<
    Pick<ComparisonReport, 'pricesUnavailableReason' | 'pricesCoverageHours' | 'pricesRequiredHours'>
  > = {};
  if (!priceFetch.ok) {
    histPricePatch.pricesUnavailableReason = 'API_ERROR';
  }
  const report = await engine.runComparison(rooms, forecast, startTime, horizonHours, prices);
  report.locationLabel = `Tallinn, Estonia — ${startDate} → ${endDate}`;
  Object.assign(report, histPricePatch);
  if (!report.pricesAvailable && report.pricesUnavailableReason === undefined) {
    report.pricesUnavailableReason = 'HISTORICAL_ONLY';
  }
  lastReport = report;

  const broadcast = getBroadcast();
  if (broadcast) broadcast({ type: 'comparison', payload: report });

  console.log(
    `[comparison] historical horizonHours=${horizonHours}` +
    ` saved=${report.savedKWh.toFixed(2)} kWh (${report.savedPercent.toFixed(1)}%)` +
    ` COP advantage=${report.copAdvantage.toFixed(2)}` +
    ` savedEur=${report.savedEur.toFixed(4)} (${report.savedEurPct.toFixed(1)}%)` +
    ` avgPricePaid naive=${report.naive.avgPriceEurKwh.toFixed(5)} smart=${report.smart.avgPriceEurKwh.toFixed(5)} €/kWh` +
    ` prices=${report.pricesAvailable}`,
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

/** Deterministic benchmark replay for dashboard (no live Nord Pool). */
export type DemoComparisonPayload = {
  report: ComparisonReport;
  evaluation: {
    naive: BenchmarkEvaluationMetrics;
    smart: BenchmarkEvaluationMetrics;
  };
  demo: {
    scenarioId: string;
    description: string;
    smartMode: 'heuristic' | 'mpc';
    hasDhw: boolean;
    tags?: string[];
    horizonHours: number;
    startTimeIso: string;
  };
};

// GET /api/comparison/demo-scenarios
router.get('/demo-scenarios', (_req, res) => {
  res.json({
    scenarios: BENCHMARK_SCENARIOS.map((s) => ({
      id: s.id,
      description: s.description,
      horizonHours: s.horizonHours,
      dtMinutes: s.dtMinutes,
      tags: s.tags,
      hasDhw: Boolean(s.dhw),
    })),
  });
});

// GET /api/comparison/demo-run?scenarioId=flat_price_day&smartMode=heuristic|mpc
router.get('/demo-run', async (req, res) => {
  const scenarioId = String(req.query['scenarioId'] ?? '');
  const smartModeRaw = String(req.query['smartMode'] ?? 'heuristic').toLowerCase();
  const smartMode: 'heuristic' | 'mpc' = smartModeRaw === 'mpc' ? 'mpc' : 'heuristic';

  const scenario = BENCHMARK_SCENARIOS.find((s) => s.id === scenarioId);
  if (!scenario) {
    res.status(404).json({ error: `Unknown scenario: ${scenarioId}` });
    return;
  }

  try {
    validateScenario(scenario);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    res.status(400).json({ error: message });
    return;
  }

  const engine =
    smartMode === 'mpc'
      ? createBenchmarkMpcComparisonEngine(scenario.configOverrides, scenario.dhw)
      : createBenchmarkComparisonEngine(scenario.configOverrides, scenario.dhw);

  const rooms = cloneRooms(scenario.rooms);
  const report = await engine.runComparison(
    rooms,
    scenario.weatherForecast,
    scenario.startTime,
    scenario.horizonHours,
    scenario.priceForecast,
    scenario.dtMinutes,
  );
  report.locationLabel = `Benchmark · ${scenario.id} · ${smartMode === 'mpc' ? 'MPC (experimental)' : 'Heuristic smart'}`;

  const evaluation = {
    naive: buildEvaluationMetrics(scenario, report, 'naive', report.naive),
    smart: buildEvaluationMetrics(scenario, report, 'smart', report.smart),
  };

  const payload: DemoComparisonPayload = {
    report,
    evaluation,
    demo: {
      scenarioId: scenario.id,
      description: scenario.description,
      smartMode,
      hasDhw: Boolean(scenario.dhw),
      tags: scenario.tags,
      horizonHours: scenario.horizonHours,
      startTimeIso: scenario.startTime.toISOString(),
    },
  };

  res.json(payload);
});

export { router as comparisonRouter };
