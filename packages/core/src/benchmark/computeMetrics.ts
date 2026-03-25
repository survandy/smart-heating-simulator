import type { PricePoint } from '@hc/forecast';
import { NordPoolProvider, nordPoolProvider } from '@hc/forecast';
import type { ComparisonReport, ComparisonSimTrackResult, Room, RoomId } from '@hc/shared';
import type {
  BenchmarkEvaluationMetrics,
  BenchmarkPolicyLabel,
  BenchmarkScenario,
} from './types.js';
import { BENCHMARK_SCHEMA_VERSION } from './types.js';

function prepareSimPrices(
  prices: PricePoint[],
  startTime: Date,
  horizonHours: number,
): PricePoint[] {
  const startMs = startTime.getTime();
  const simEndInclusive = new Date(startMs + horizonHours * 3600 * 1000);
  const simEndMs = simEndInclusive.getTime();
  const simSlice = prices.filter((p) => {
    const t = p.timestamp.getTime();
    return t >= startMs && t <= simEndMs;
  });
  if (simSlice.length === 0) return [];
  const { cheap, expensive } = NordPoolProvider.calcThresholds(simSlice);
  return simSlice.map((p) => ({
    ...p,
    isCheap: p.priceEurKwh <= cheap,
    isExpensive: p.priceEurKwh >= expensive,
  }));
}

/**
 * Time-weighted split of total electrical kWh into cheap/expensive buckets (quartile flags).
 * Neutral-priced pump minutes are excluded from both; proportions sum to ≤ total energy.
 */
function splitEnergyByPriceBucket(
  track: ComparisonSimTrackResult,
  simPrices: PricePoint[],
  dtMinutes: number,
): { expensiveKWh: number; cheapKWh: number } {
  const runtime = track.pumpRuntimeMinutes;
  if (runtime <= 0 || track.energyConsumedKWh <= 0) {
    return { expensiveKWh: 0, cheapKWh: 0 };
  }
  let expMin = 0;
  let cheapMin = 0;
  for (const row of track.roomTempTrajectory) {
    if (!row.pumpRunning) continue;
    const p = nordPoolProvider.getPriceAt(simPrices, row.simTime);
    if (!p) continue;
    if (p.isExpensive) expMin += dtMinutes;
    else if (p.isCheap) cheapMin += dtMinutes;
  }
  const e = track.energyConsumedKWh * (expMin / runtime);
  const c = track.energyConsumedKWh * (cheapMin / runtime);
  return { expensiveKWh: e, cheapKWh: c };
}

function comfortAggregates(
  rooms: Room[],
  trajectory: ComparisonSimTrackResult['roomTempTrajectory'],
  dtMinutes: number,
): {
  degreeHoursBelowTarget: number;
  maxUndershootC: number;
  maxOvershootC: number;
} {
  const dtH = dtMinutes / 60;
  let degreeHoursBelowTarget = 0;
  let maxUndershootC = 0;
  let maxOvershootC = 0;

  for (const row of trajectory) {
    for (const r of rooms) {
      const temp = row.temps[r.id as RoomId];
      if (temp === undefined) continue;
      const target = r.targetTempC;
      if (temp < target) {
        const gap = target - temp;
        degreeHoursBelowTarget += gap * dtH;
        if (gap > maxUndershootC) maxUndershootC = gap;
      } else if (temp > target) {
        const gap = temp - target;
        if (gap > maxOvershootC) maxOvershootC = gap;
      }
    }
  }

  return { degreeHoursBelowTarget, maxUndershootC, maxOvershootC };
}

export function buildEvaluationMetrics(
  scenario: BenchmarkScenario,
  report: ComparisonReport,
  policy: BenchmarkPolicyLabel,
  track: ComparisonSimTrackResult,
): BenchmarkEvaluationMetrics {
  const simPrices = prepareSimPrices(scenario.priceForecast, scenario.startTime, scenario.horizonHours);
  const { expensiveKWh, cheapKWh } = splitEnergyByPriceBucket(
    track,
    simPrices,
    scenario.dtMinutes,
  );
  const { degreeHoursBelowTarget, maxUndershootC, maxOvershootC } = comfortAggregates(
    scenario.rooms,
    track.roomTempTrajectory,
    scenario.dtMinutes,
  );

  const avgCOP = policy === 'naive' ? report.avgNaiveCOP : report.avgSmartCOP;
  const avgFlowTempC = policy === 'naive' ? report.avgNaiveFlowTemp : report.avgSmartFlowTemp;

  const base = {
    schemaVersion: BENCHMARK_SCHEMA_VERSION,
    scenarioId: scenario.id,
    policyLabel: policy,
    totalCostEur: round6(track.totalCostEur),
    energyConsumedKWh: round6(track.energyConsumedKWh),
    energyProducedKWh: round6(track.energyProducedKWh),
    runtimeMinutes: track.pumpRuntimeMinutes,
    cycleCount: track.cycleCount,
    avgCOP: round6(avgCOP),
    avgFlowTempC: round6(avgFlowTempC),
    comfortViolationMinutes: track.comfortViolationMinutes,
    degreeHoursBelowTarget: round6(degreeHoursBelowTarget),
    maxUndershootC: round6(maxUndershootC),
    maxOvershootC: round6(maxOvershootC),
    expensiveHourConsumptionKWh: round6(expensiveKWh),
    cheapHourConsumptionKWh: round6(cheapKWh),
    avgPaidPriceEurKWh: round6(track.avgPriceEurKwh),
  };

  if (scenario.dhw) {
    return {
      ...base,
      dhwComfortViolationMinutes: round6(track.dhwComfortViolationMinutes ?? 0),
      dhwHeatingRuntimeMinutes: round6(track.dhwHeatingRuntimeMinutes ?? 0),
      dhwEnergyConsumedKWh: round6(track.dhwEnergyConsumedKWh ?? 0),
      dhwHeatingExpensiveHourKWh: round6(track.dhwHeatingExpensiveHourKWh ?? 0),
      dhwTempEndC: round6(track.dhwTempEndC ?? 0),
      dhwTotalCostEur: round6(track.dhwTotalCostEur ?? 0),
      dhwDeferredDueToCheapWindowCount: Math.round(track.dhwDeferredDueToCheapWindowCount ?? 0),
      dhwForcedDueToLowReserveCount: Math.round(track.dhwForcedDueToLowReserveCount ?? 0),
    };
  }

  return base;
}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}
