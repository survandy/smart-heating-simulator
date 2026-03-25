import { describe, expect, it } from 'vitest';
import type { PricePoint, Room, WeatherPoint } from '@hc/shared';
import { BENCHMARK_HEAT_PUMP_CONFIG } from '../../../benchmark/engineFactory.js';
import { HeatPumpModel } from '../../../engine/HeatPumpModel.js';
import { ThermalModel } from '../../../engine/ThermalModel.js';
import {
  evaluateMpcRollout,
  flowTempForMpcMode,
  mpcModeDeliversHeat,
  planMpcFirstMode,
} from '../mpcPlanner.js';

function room(
  id: Room['id'],
  current: number,
  target: number,
  min: number,
): Room {
  return {
    id,
    name: id,
    zoneId: 'zone_day',
    floorAreaM2: 25,
    volumeM3: 60,
    thermalMassKJperC: 4000,
    uaCoefficient: 18,
    infiltrationACH: 0.4,
    windowAreaM2: 5,
    gValue: 0.6,
    currentTempC: current,
    targetTempC: target,
    minTempC: min,
    occupancySchedule: [],
  };
}

function flatWeather(outdoor: number, t: Date): WeatherPoint[] {
  return [
    {
      timestamp: t,
      outdoorTempC: outdoor,
      windSpeedKph: 5,
      cloudCoverPercent: 40,
      precipitationMm: 0,
      solarIrradianceWm2: 120,
    },
    {
      timestamp: new Date(t.getTime() + 12 * 3600_000),
      outdoorTempC: outdoor,
      windSpeedKph: 5,
      cloudCoverPercent: 40,
      precipitationMm: 0,
      solarIrradianceWm2: 120,
    },
  ];
}

describe('MPC LOW_HEAT mode', () => {
  const heatPumpModel = new HeatPumpModel(BENCHMARK_HEAT_PUMP_CONFIG);
  const thermalModel = new ThermalModel(heatPumpModel);
  const now = new Date('2025-03-15T14:00:00.000Z');

  it('flowTempForMpcMode gives lower supply setpoint than NORMAL', () => {
    expect(flowTempForMpcMode('LOW_HEAT', 34)).toBe(31);
    expect(flowTempForMpcMode('NORMAL', 34)).toBe(34);
    expect(flowTempForMpcMode('OFF', 34)).toBe(34);
  });

  it('mpcModeDeliversHeat treats LOW_HEAT like other heat modes', () => {
    expect(mpcModeDeliversHeat('LOW_HEAT')).toBe(true);
    expect(mpcModeDeliversHeat('OFF')).toBe(false);
  });

  it('rollout with sustained LOW_HEAT incurs lowHeatPenalty and does not exceed NORMAL electricity cost', () => {
    const forecast = flatWeather(-12, now);
    const prices: PricePoint[] = [
      {
        timestamp: now,
        priceEurMwh: 150,
        priceEurKwh: 0.15,
        isCheap: false,
        isExpensive: false,
      },
    ];
    const rooms = [room('living_room', 19.5, 21, 16)];
    const cfg = {
      horizonHours: 4,
      stepMinutes: 30,
      prefixSteps: 4,
      weights: {
        costEur: 1,
        comfortBelowMinDegreeHours: 5,
        comfortBelowTargetDegreeHours: 3,
        overshootDegreeHours: 1,
        heatPumpStart: 0.1,
        modeSwitch: 0.05,
        preheatStep: 0.02,
        lowHeatStep: 0.002,
        shortHeatStepsViolation: 0.1,
        shortOffStepsViolation: 0.1,
      },
    };
    const low = evaluateMpcRollout({
      rooms0: rooms,
      now,
      forecast,
      prices,
      heatPumpModel,
      thermalModel,
      prefix: ['LOW_HEAT', 'LOW_HEAT', 'LOW_HEAT', 'LOW_HEAT'],
      config: cfg,
    });
    const norm = evaluateMpcRollout({
      rooms0: rooms,
      now,
      forecast,
      prices,
      heatPumpModel,
      thermalModel,
      prefix: ['NORMAL', 'NORMAL', 'NORMAL', 'NORMAL'],
      config: cfg,
    });
    expect(low.lowHeatPenalty).toBeGreaterThan(0);
    expect(norm.lowHeatPenalty).toBe(0);
    expect(low.costEur).toBeLessThanOrEqual(norm.costEur + 1e-9);
  });

  it('planMpcFirstMode enumerates four modes at step zero (prefixSteps 1)', () => {
    const plan = planMpcFirstMode({
      rooms: [room('living_room', 20.6, 21, 16)],
      now,
      forecast: flatWeather(10, now),
      prices: [],
      heatPumpModel,
      thermalModel,
      config: { prefixSteps: 1 },
    });
    expect(plan.evaluatedCandidateCount).toBe(4);
    expect(['OFF', 'LOW_HEAT', 'NORMAL', 'PREHEAT']).toContain(plan.chosenFirstMode);
  });

  it('OFF execution hold rejects LOW_HEAT first step in planner', () => {
    const plan = planMpcFirstMode({
      rooms: [room('living_room', 20.5, 21, 16)],
      now,
      forecast: flatWeather(8, now),
      prices: [],
      heatPumpModel,
      thermalModel,
      config: { prefixSteps: 1 },
      executionHold: { forbidFirstStepHeat: true },
    });
    expect(plan.chosenFirstMode).toBe('OFF');
  });

  it('planMpcFirstMode is deterministic with LOW_HEAT in the candidate set', () => {
    const params = {
      rooms: [room('living_room', 20.4, 21, 16)],
      now,
      forecast: flatWeather(9, now),
      prices: [] as PricePoint[],
      heatPumpModel,
      thermalModel,
      config: { prefixSteps: 2 },
    };
    const a = planMpcFirstMode(params);
    const b = planMpcFirstMode(params);
    expect(a.chosenFirstMode).toBe(b.chosenFirstMode);
    expect(a.totalObjective).toBe(b.totalObjective);
  });
});
