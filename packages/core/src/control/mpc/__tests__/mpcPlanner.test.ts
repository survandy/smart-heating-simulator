import { describe, expect, it } from 'vitest';
import type { PricePoint, Room, WeatherPoint } from '@hc/shared';
import { BENCHMARK_HEAT_PUMP_CONFIG } from '../../../benchmark/engineFactory.js';
import { HeatPumpModel } from '../../../engine/HeatPumpModel.js';
import { ThermalModel } from '../../../engine/ThermalModel.js';
import { evaluateMpcRollout, type MpcMode } from '../mpcPlanner.js';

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
      solarIrradianceWm2: 40,
    },
    {
      timestamp: new Date(t.getTime() + 12 * 3600_000),
      outdoorTempC: outdoor,
      windSpeedKph: 5,
      cloudCoverPercent: 40,
      precipitationMm: 0,
      solarIrradianceWm2: 40,
    },
  ];
}

describe('evaluateMpcRollout', () => {
  const heatPumpModel = new HeatPumpModel(BENCHMARK_HEAT_PUMP_CONFIG);
  const thermalModel = new ThermalModel(heatPumpModel);
  const now = new Date('2025-01-15T12:00:00.000Z');
  const forecast = flatWeather(-8, now);
  const prices: PricePoint[] = [
    {
      timestamp: now,
      priceEurMwh: 200,
      priceEurKwh: 0.2,
      isCheap: false,
      isExpensive: true,
    },
  ];

  const baseWeights = {
    costEur: 1,
    comfortBelowMinDegreeHours: 40,
    comfortBelowTargetDegreeHours: 8,
    overshootDegreeHours: 1,
    heatPumpStart: 0.5,
    modeSwitch: 0.15,
    preheatStep: 0.01,
    lowHeatStep: 0.005,
    shortHeatStepsViolation: 0.3,
    shortOffStepsViolation: 0.2,
  };

  it('prefers rollouts that spend less time below target when target-band weight is high', () => {
    const rooms = [room('living_room', 20.4, 21, 16)];
    const cold: MpcMode[] = ['OFF', 'OFF', 'OFF', 'OFF'];
    const heat: MpcMode[] = ['NORMAL', 'NORMAL', 'NORMAL', 'NORMAL'];
    const cfg = {
      horizonHours: 4,
      stepMinutes: 30,
      prefixSteps: 4,
      weights: baseWeights,
    };
    const scCold = evaluateMpcRollout({
      rooms0: rooms,
      now,
      forecast,
      prices,
      heatPumpModel,
      thermalModel,
      prefix: cold,
      config: cfg,
    });
    const scHeat = evaluateMpcRollout({
      rooms0: rooms,
      now,
      forecast,
      prices,
      heatPumpModel,
      thermalModel,
      prefix: heat,
      config: cfg,
    });
    expect(scCold.comfortTargetPenalty).toBeGreaterThan(scHeat.comfortTargetPenalty);
    expect(scCold.totalObjective).toBeGreaterThan(scHeat.totalObjective);
  });

  it('penalizes oscillating mode sequences more than a smooth one when switch/start weights are high', () => {
    const rooms = [room('living_room', 20.8, 21, 16)];
    const oscillate: MpcMode[] = ['OFF', 'NORMAL', 'OFF', 'NORMAL'];
    const smooth: MpcMode[] = ['NORMAL', 'NORMAL', 'NORMAL', 'NORMAL'];
    const cfg = {
      horizonHours: 4,
      stepMinutes: 30,
      prefixSteps: 4,
      weights: {
        ...baseWeights,
        costEur: 0.05,
        comfortBelowMinDegreeHours: 2,
        comfortBelowTargetDegreeHours: 2,
        heatPumpStart: 2.5,
        modeSwitch: 1.2,
        shortHeatStepsViolation: 1.5,
        shortOffStepsViolation: 1.0,
      },
    };
    const scOsc = evaluateMpcRollout({
      rooms0: rooms,
      now,
      forecast,
      prices,
      heatPumpModel,
      thermalModel,
      prefix: oscillate,
      config: cfg,
    });
    const scSmooth = evaluateMpcRollout({
      rooms0: rooms,
      now,
      forecast,
      prices,
      heatPumpModel,
      thermalModel,
      prefix: smooth,
      config: cfg,
    });
    expect(scOsc.modeSwitchCount).toBeGreaterThan(scSmooth.modeSwitchCount);
    expect(scOsc.heatPumpStarts).toBeGreaterThanOrEqual(2);
    expect(scOsc.switchPenalty + scOsc.cyclePenalty + scOsc.shortCyclePenalty).toBeGreaterThan(
      scSmooth.switchPenalty + scSmooth.cyclePenalty + scSmooth.shortCyclePenalty,
    );
    expect(scOsc.totalObjective).toBeGreaterThan(scSmooth.totalObjective);
  });

  it('is deterministic for identical inputs', () => {
    const rooms = [room('living_room', 20, 21, 16)];
    const prefix: MpcMode[] = ['NORMAL', 'OFF'];
    const cfg = { horizonHours: 2, stepMinutes: 30, prefixSteps: 2, weights: baseWeights };
    const a = evaluateMpcRollout({
      rooms0: rooms,
      now,
      forecast,
      prices,
      heatPumpModel,
      thermalModel,
      prefix,
      config: cfg,
    });
    const b = evaluateMpcRollout({
      rooms0: rooms,
      now,
      forecast,
      prices,
      heatPumpModel,
      thermalModel,
      prefix,
      config: cfg,
    });
    expect(a.totalObjective).toBe(b.totalObjective);
    expect(a.comfortTargetPenalty).toBe(b.comfortTargetPenalty);
  });
});
