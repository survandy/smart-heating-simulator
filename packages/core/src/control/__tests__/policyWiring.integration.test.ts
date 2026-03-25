/**
 * Policy injection wiring for {@link import('../../engine/ComparisonEngine.js').ComparisonEngine}.
 */
process.env.TZ = 'UTC';

import { describe, it, expect } from 'vitest';
import type { Room, WeatherPoint } from '@hc/shared';
import { ComparisonEngine } from '../../engine/ComparisonEngine.js';
import { HeatPumpModel } from '../../engine/HeatPumpModel.js';
import { ThermalModel } from '../../engine/ThermalModel.js';
import {
  BENCHMARK_HEAT_PUMP_CONFIG,
  createBenchmarkComparisonEngine,
} from '../../benchmark/engineFactory.js';
import type { HeatingControlPolicy } from '../types.js';
import { scenarioFlatPriceDay } from '../../benchmark/scenarios/index.js';
import { runBenchmarkScenario } from '../../benchmark/runner.js';

const DT = 15;
const ONE_H_STEP = 4;

function stubRoom(currentTempC: number, targetTempC: number): Room {
  return {
    id: 'living_room',
    name: 'Living',
    zoneId: 'zone_day',
    floorAreaM2: 20,
    volumeM3: 50,
    thermalMassKJperC: 3000,
    uaCoefficient: 30,
    infiltrationACH: 0.3,
    windowAreaM2: 4,
    gValue: 0.6,
    currentTempC,
    targetTempC,
    minTempC: 16,
    occupancySchedule: [],
  };
}

const FLAT_WEATHER: WeatherPoint[] = [
  {
    timestamp: new Date('2025-03-15T12:00:00.000Z'),
    outdoorTempC: 5,
    windSpeedKph: 5,
    cloudCoverPercent: 50,
    precipitationMm: 0,
    solarIrradianceWm2: 0,
  },
];

describe('ComparisonEngine HeatingControlPolicy wiring', () => {
  it('respects injected HOLD-only policies (no pump runtime)', async () => {
    const heatPumpModel = new HeatPumpModel(BENCHMARK_HEAT_PUMP_CONFIG);
    const thermalModel = new ThermalModel(heatPumpModel);
    const hold: HeatingControlPolicy = {
      evaluate: () => ({
        action: 'HOLD',
        reason: 'ALL_COMFORTABLE',
        explanation: 'stub HOLD',
        targetFlowTempC: 40,
        decisionKind: 'NO_HEAT_DEMAND',
      }),
    };
    const engine = new ComparisonEngine(thermalModel, heatPumpModel, hold, hold, {
      locationLabel: 'policy-test',
    });
    const rooms = [stubRoom(22, 20)];
    const start = new Date('2025-03-15T12:00:00.000Z');
    const report = await engine.runComparison(rooms, FLAT_WEATHER, start, 1, [], DT);
    expect(report.naive.pumpRuntimeMinutes).toBe(0);
    expect(report.smart.pumpRuntimeMinutes).toBe(0);
    expect(report.naive.pumpEvents).toHaveLength(0);
    expect(report.smart.pumpEvents).toHaveLength(0);
  });

  it('applies injected START policy for full horizon (both tracks)', async () => {
    const heatPumpModel = new HeatPumpModel(BENCHMARK_HEAT_PUMP_CONFIG);
    const thermalModel = new ThermalModel(heatPumpModel);
    const alwaysStart: HeatingControlPolicy = {
      evaluate: () => ({
        action: 'START',
        reason: 'PREHEAT_REQUIRED',
        explanation: 'stub START',
        targetFlowTempC: 35,
        decisionKind: 'COMFORT_RECOVERY',
      }),
    };
    const engine = new ComparisonEngine(thermalModel, heatPumpModel, alwaysStart, alwaysStart, {
      locationLabel: 'policy-test',
    });
    const rooms = [stubRoom(22, 20)];
    const start = new Date('2025-03-15T12:00:00.000Z');
    const report = await engine.runComparison(rooms, FLAT_WEATHER, start, 1, [], DT);
    expect(report.naive.pumpRuntimeMinutes).toBe(ONE_H_STEP * DT);
    expect(report.smart.pumpRuntimeMinutes).toBe(ONE_H_STEP * DT);
    expect(report.naive.cycleCount).toBeGreaterThanOrEqual(1);
    expect(report.smart.cycleCount).toBeGreaterThanOrEqual(1);
    const naiveEv = report.naive.pumpEvents[0];
    expect(naiveEv?.diagnostics?.estimatedCoastMinutes).toBeDefined();
    expect(naiveEv?.diagnostics?.timeToLowerComfortBoundMinutes).toBeDefined();
    expect(naiveEv?.diagnostics?.thermalHeadroomC).toBeDefined();
    expect(naiveEv?.diagnostics?.safePreheatMarginC).toBeDefined();
    expect(naiveEv?.diagnostics?.thermalStorageLevelNormalized).toBeDefined();
  });

  it('default benchmark engine preserves deterministic flat_price_day metrics', async () => {
    const engine = createBenchmarkComparisonEngine(scenarioFlatPriceDay.configOverrides);
    const a = await runBenchmarkScenario(scenarioFlatPriceDay, engine);
    const b = await runBenchmarkScenario(scenarioFlatPriceDay, engine);
    expect(a.metrics).toEqual(b.metrics);
    expect(a.metrics).toMatchObject({
      naive: expect.objectContaining({
        energyConsumedKWh: expect.any(Number),
        totalCostEur: expect.any(Number),
      }),
      smart: expect.objectContaining({
        energyConsumedKWh: expect.any(Number),
        totalCostEur: expect.any(Number),
      }),
    });
  });
});
