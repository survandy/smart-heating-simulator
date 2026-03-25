import { describe, expect, it } from 'vitest';
import type { Room, WeatherPoint } from '@hc/shared';
import { BENCHMARK_HEAT_PUMP_CONFIG } from '../../../benchmark/engineFactory.js';
import { HeatPumpModel } from '../../../engine/HeatPumpModel.js';
import { ThermalModel } from '../../../engine/ThermalModel.js';
import { evaluateMpcRollout, pickMpcRolloutTailMode } from '../mpcPlanner.js';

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

function wx(
  outdoor: number,
  solar: number,
  t: Date,
): WeatherPoint[] {
  return [
    {
      timestamp: t,
      outdoorTempC: outdoor,
      windSpeedKph: 5,
      cloudCoverPercent: 40,
      precipitationMm: 0,
      solarIrradianceWm2: solar,
    },
    {
      timestamp: new Date(t.getTime() + 12 * 3600_000),
      outdoorTempC: outdoor,
      windSpeedKph: 5,
      cloudCoverPercent: 40,
      precipitationMm: 0,
      solarIrradianceWm2: solar,
    },
  ];
}

describe('pickMpcRolloutTailMode', () => {
  const t = new Date('2025-03-20T14:00:00.000Z');

  it('chooses LOW_HEAT in mild outdoor when rooms sit near target', () => {
    const w: WeatherPoint = {
      timestamp: t,
      outdoorTempC: 10,
      windSpeedKph: 5,
      cloudCoverPercent: 30,
      precipitationMm: 0,
      solarIrradianceWm2: 200,
    };
    expect(pickMpcRolloutTailMode([room('living_room', 20.85, 21, 16)], w, 'NORMAL')).toBe(
      'LOW_HEAT',
    );
  });

  it('chooses NORMAL when outdoor is cold or rooms are below target', () => {
    const w: WeatherPoint = {
      timestamp: t,
      outdoorTempC: -8,
      windSpeedKph: 5,
      cloudCoverPercent: 80,
      precipitationMm: 0,
      solarIrradianceWm2: 0,
    };
    expect(pickMpcRolloutTailMode([room('living_room', 19.5, 21, 16)], w, null)).toBe('NORMAL');
  });

  it('chooses OFF when mild, sunny, and rooms are at/above target band', () => {
    const w: WeatherPoint = {
      timestamp: t,
      outdoorTempC: 12,
      windSpeedKph: 5,
      cloudCoverPercent: 20,
      precipitationMm: 0,
      solarIrradianceWm2: 400,
    };
    expect(pickMpcRolloutTailMode([room('living_room', 21.05, 21, 16)], w, 'LOW_HEAT')).toBe(
      'OFF',
    );
  });

  it('is deterministic for identical inputs', () => {
    const w: WeatherPoint = {
      timestamp: t,
      outdoorTempC: 7,
      windSpeedKph: 5,
      cloudCoverPercent: 50,
      precipitationMm: 0,
      solarIrradianceWm2: 50,
    };
    const rooms = [room('living_room', 20.82, 21, 16)];
    expect(pickMpcRolloutTailMode(rooms, w, 'NORMAL')).toBe(pickMpcRolloutTailMode(rooms, w, 'NORMAL'));
  });
});

describe('scoreRollout adaptive tail', () => {
  const heatPumpModel = new HeatPumpModel(BENCHMARK_HEAT_PUMP_CONFIG);
  const thermalModel = new ThermalModel(heatPumpModel);
  const now = new Date('2025-03-20T12:00:00.000Z');

  it('records non-zero tail LOW_HEAT steps in a mild rollout with short prefix', () => {
    const forecast = wx(11, 40, now);
    const weights = {
      costEur: 1,
      comfortBelowMinDegreeHours: 20,
      comfortBelowTargetDegreeHours: 6,
      overshootDegreeHours: 1,
      heatPumpStart: 0.3,
      modeSwitch: 0.2,
      preheatStep: 0.01,
      lowHeatStep: 0.002,
      shortHeatStepsViolation: 0.2,
      shortOffStepsViolation: 0.15,
    };
    const sc = evaluateMpcRollout({
      rooms0: [room('living_room', 20.9, 21, 16)],
      now,
      forecast,
      prices: [{ timestamp: now, priceEurMwh: 120, priceEurKwh: 0.12, isCheap: true, isExpensive: false }],
      heatPumpModel,
      thermalModel,
      prefix: ['NORMAL'],
      config: { horizonHours: 4, stepMinutes: 30, prefixSteps: 1, weights },
    });
    expect(sc.rolloutTailStepCount).toBe(7);
    expect(sc.rolloutTailLowHeatSteps + sc.rolloutTailNormalSteps + sc.rolloutTailOffSteps).toBe(7);
    expect(sc.rolloutTailLowHeatSteps).toBeGreaterThan(0);
  });

  it('uses mostly NORMAL tail in a cold rollout', () => {
    const forecast = wx(-14, 10, now);
    const weights = {
      costEur: 1,
      comfortBelowMinDegreeHours: 30,
      comfortBelowTargetDegreeHours: 10,
      overshootDegreeHours: 1,
      heatPumpStart: 0.5,
      modeSwitch: 0.3,
      preheatStep: 0.02,
      lowHeatStep: 0.003,
      shortHeatStepsViolation: 0.4,
      shortOffStepsViolation: 0.25,
    };
    const sc = evaluateMpcRollout({
      rooms0: [room('living_room', 18.5, 21, 16)],
      now,
      forecast,
      prices: [],
      heatPumpModel,
      thermalModel,
      prefix: ['NORMAL'],
      config: { horizonHours: 3, stepMinutes: 30, prefixSteps: 1, weights },
    });
    expect(sc.rolloutTailNormalSteps).toBeGreaterThan(sc.rolloutTailLowHeatSteps);
  });
});
