import { describe, expect, it } from 'vitest';
import type { HeatPumpState, PricePoint, Room, WeatherPoint } from '@hc/shared';
import { BENCHMARK_HEAT_PUMP_CONFIG } from '../../../benchmark/engineFactory.js';
import { HeatPumpModel } from '../../../engine/HeatPumpModel.js';
import { ThermalModel } from '../../../engine/ThermalModel.js';
import type { ControlContext } from '../../types.js';
import { MpcPolicy } from '../MpcPolicy.js';
import { planMpcFirstMode } from '../mpcPlanner.js';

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

describe('MPC execution hold', () => {
  const heatPumpModel = new HeatPumpModel(BENCHMARK_HEAT_PUMP_CONFIG);
  const thermalModel = new ThermalModel(heatPumpModel);
  const baseNow = new Date('2025-01-15T12:00:00.000Z');

  it('planMpcFirstMode skips OFF-first prefixes when forbidFirstStepOff is set', () => {
    const planFree = planMpcFirstMode({
      rooms: [room('living_room', 20, 21, 16)],
      now: baseNow,
      forecast: flatWeather(5, baseNow),
      prices: [],
      heatPumpModel,
      thermalModel,
      config: { prefixSteps: 2 },
    });
    const planHold = planMpcFirstMode({
      rooms: [room('living_room', 20, 21, 16)],
      now: baseNow,
      forecast: flatWeather(5, baseNow),
      prices: [],
      heatPumpModel,
      thermalModel,
      config: { prefixSteps: 2 },
      executionHold: { forbidFirstStepOff: true },
    });
    expect(planHold.evaluatedCandidateCount).toBeLessThan(planFree.evaluatedCandidateCount);
    expect(planHold.chosenFirstMode).not.toBe('OFF');
  });

  it('ON hold keeps pump heating: no STOP while hold active and rooms not above stop band', () => {
    const policy = new MpcPolicy(
      {
        thermalModel,
        heatPumpModel,
        minRuntimeMinutes: 5,
        minOffTimeMinutes: 5,
        executionHoldMinutes: { minOnHoldMinutes: 45, minOffHoldMinutes: 10 },
      },
      {
        prefixSteps: 2,
        weights: {
          costEur: 800,
          comfortBelowMinDegreeHours: 0.05,
          comfortBelowTargetDegreeHours: 0.05,
          overshootDegreeHours: 0.5,
          heatPumpStart: 0.01,
          modeSwitch: 0.01,
          preheatStep: 0.005,
          lowHeatStep: 0.002,
          shortHeatStepsViolation: 0.02,
          shortOffStepsViolation: 0.02,
        },
      },
    );
    const started = new Date(baseNow.getTime() - 8 * 60_000);
    const pump: HeatPumpState = {
      running: true,
      outputKW: 4,
      currentCOP: 3,
      outdoorTempC: 5,
      runtimeTodayMinutes: 8,
      cycleCount: 1,
      lastStartedAt: started,
      lastStoppedAt: new Date(baseNow.getTime() - 120 * 60_000),
    };
    const prices: PricePoint[] = [
      {
        timestamp: baseNow,
        priceEurMwh: 600,
        priceEurKwh: 0.6,
        isCheap: false,
        isExpensive: true,
      },
    ];
    const ctx: ControlContext = {
      now: baseNow,
      rooms: [room('living_room', 20.5, 21, 16)],
      pump,
      weatherForecast: flatWeather(-5, baseNow),
      priceForecast: prices,
    };
    const d = policy.evaluate(ctx);
    expect(d.diagnostics?.executionHoldMode).toBe('ON');
    expect(d.diagnostics?.executionHoldActive).toBe(true);
    expect(d.action).not.toBe('STOP');
  });

  it('OFF hold prevents START until hold expires unless comfort override', () => {
    const policy = new MpcPolicy(
      {
        thermalModel,
        heatPumpModel,
        minRuntimeMinutes: 5,
        minOffTimeMinutes: 5,
        executionHoldMinutes: { minOnHoldMinutes: 20, minOffHoldMinutes: 40 },
      },
      { prefixSteps: 2 },
    );
    const stopped = new Date(baseNow.getTime() - 12 * 60_000);
    const pump: HeatPumpState = {
      running: false,
      outputKW: 0,
      currentCOP: 0,
      outdoorTempC: 8,
      runtimeTodayMinutes: 0,
      cycleCount: 0,
      lastStartedAt: new Date(baseNow.getTime() - 200 * 60_000),
      lastStoppedAt: stopped,
    };
    const ctx: ControlContext = {
      now: baseNow,
      rooms: [room('living_room', 20.8, 21, 16)],
      pump,
      weatherForecast: flatWeather(8, baseNow),
      priceForecast: [],
    };
    const d = policy.evaluate(ctx);
    expect(d.diagnostics?.executionHoldMode).toBe('OFF');
    expect(d.action).toBe('HOLD');
  });

  it('comfort override allows START during OFF hold when room is cold enough', () => {
    const policy = new MpcPolicy(
      {
        thermalModel,
        heatPumpModel,
        minRuntimeMinutes: 5,
        minOffTimeMinutes: 5,
        executionHoldMinutes: { minOnHoldMinutes: 20, minOffHoldMinutes: 40 },
      },
      { prefixSteps: 2 },
    );
    const stopped = new Date(baseNow.getTime() - 5 * 60_000);
    const pump: HeatPumpState = {
      running: false,
      outputKW: 0,
      currentCOP: 0,
      outdoorTempC: -10,
      runtimeTodayMinutes: 0,
      cycleCount: 0,
      lastStartedAt: null,
      lastStoppedAt: stopped,
    };
    const ctx: ControlContext = {
      now: baseNow,
      rooms: [room('living_room', 18.5, 21, 16)],
      pump,
      weatherForecast: flatWeather(-12, baseNow),
      priceForecast: [],
    };
    const d = policy.evaluate(ctx);
    expect(d.diagnostics?.comfortOverrideDueToHold).toBe(true);
    expect(d.action).toBe('START');
  });

  it('repeated replans do not oscillate STOP while ON hold blocks planner OFF', () => {
    const policy = new MpcPolicy(
      {
        thermalModel,
        heatPumpModel,
        executionHoldMinutes: { minOnHoldMinutes: 35, minOffHoldMinutes: 10 },
      },
      {
        prefixSteps: 2,
        weights: {
          costEur: 500,
          comfortBelowMinDegreeHours: 0.08,
          comfortBelowTargetDegreeHours: 0.08,
          overshootDegreeHours: 0.5,
          heatPumpStart: 0.02,
          modeSwitch: 0.02,
          preheatStep: 0.01,
          lowHeatStep: 0.003,
          shortHeatStepsViolation: 0.03,
          shortOffStepsViolation: 0.03,
        },
      },
    );
    const started = new Date(baseNow.getTime() - 10 * 60_000);
    const pump: HeatPumpState = {
      running: true,
      outputKW: 4,
      currentCOP: 3,
      outdoorTempC: 0,
      runtimeTodayMinutes: 10,
      cycleCount: 2,
      lastStartedAt: started,
      lastStoppedAt: new Date(baseNow.getTime() - 300 * 60_000),
    };
    const prices: PricePoint[] = [
      {
        timestamp: baseNow,
        priceEurMwh: 700,
        priceEurKwh: 0.7,
        isCheap: false,
        isExpensive: true,
      },
    ];
    for (let m = 0; m < 6; m++) {
      const t = new Date(baseNow.getTime() + m * 60_000);
      const d = policy.evaluate({
        now: t,
        rooms: [room('living_room', 20.4, 21, 16)],
        pump: { ...pump, lastStartedAt: started },
        weatherForecast: flatWeather(-4, t),
        priceForecast: prices.map((p) => ({ ...p, timestamp: t })),
      });
      expect(d.action).not.toBe('STOP');
    }
  });

  it('is deterministic for identical inputs', () => {
    const policy = new MpcPolicy({ thermalModel, heatPumpModel }, { prefixSteps: 2 });
    const pump: HeatPumpState = {
      running: false,
      outputKW: 0,
      currentCOP: 0,
      outdoorTempC: 0,
      runtimeTodayMinutes: 0,
      cycleCount: 0,
      lastStartedAt: null,
      lastStoppedAt: new Date(baseNow.getTime() - 200 * 60_000),
    };
    const c: ControlContext = {
      now: baseNow,
      rooms: [room('living_room', 19, 21, 16)],
      pump,
      weatherForecast: flatWeather(0, baseNow),
      priceForecast: [],
    };
    const a = policy.evaluate(c);
    const b = policy.evaluate(c);
    expect(a.action).toBe(b.action);
    expect(a.diagnostics?.chosenMpcMode).toBe(b.diagnostics?.chosenMpcMode);
    expect(a.diagnostics?.effectiveMpcMode).toBe(b.diagnostics?.effectiveMpcMode);
    expect(a.targetFlowTempC).toBe(b.targetFlowTempC);
  });
});
