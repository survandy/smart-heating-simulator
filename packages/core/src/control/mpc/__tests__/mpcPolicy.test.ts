import { describe, expect, it } from 'vitest';
import type { HeatPumpState, PricePoint, Room, WeatherPoint } from '@hc/shared';
import { BENCHMARK_HEAT_PUMP_CONFIG } from '../../../benchmark/engineFactory.js';
import { HeatPumpModel } from '../../../engine/HeatPumpModel.js';
import { ThermalModel } from '../../../engine/ThermalModel.js';
import type { ControlContext } from '../../types.js';
import { MpcPolicy } from '../MpcPolicy.js';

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

const pumpCold: HeatPumpState = {
  running: false,
  outputKW: 0,
  currentCOP: 0,
  outdoorTempC: 0,
  runtimeTodayMinutes: 0,
  cycleCount: 0,
  lastStartedAt: null,
  lastStoppedAt: new Date('2025-01-01T08:00:00.000Z'),
};

const pumpWarmRunning: HeatPumpState = {
  running: true,
  outputKW: 4,
  currentCOP: 3,
  outdoorTempC: 8,
  runtimeTodayMinutes: 30,
  cycleCount: 1,
  lastStartedAt: new Date('2025-01-15T11:45:00.000Z'),
  lastStoppedAt: new Date('2025-01-15T10:00:00.000Z'),
};

function ctx(
  rooms: Room[],
  forecast: WeatherPoint[],
  prices: PricePoint[] | undefined,
  now = new Date('2025-01-15T12:00:00.000Z'),
): ControlContext {
  return {
    now,
    rooms,
    pump: pumpCold,
    weatherForecast: forecast,
    priceForecast: prices,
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

describe('MpcPolicy', () => {
  const heatPumpModel = new HeatPumpModel(BENCHMARK_HEAT_PUMP_CONFIG);
  const thermalModel = new ThermalModel(heatPumpModel);
  const now = new Date('2025-01-15T12:00:00.000Z');

  it('is deterministic for identical inputs', () => {
    const policy = new MpcPolicy({ thermalModel, heatPumpModel }, { prefixSteps: 3 });
    const forecast = flatWeather(5, now);
    const prices: PricePoint[] = [
      {
        timestamp: now,
        priceEurMwh: 200,
        priceEurKwh: 0.2,
        isCheap: false,
        isExpensive: true,
      },
    ];
    const c = ctx([room('living_room', 20, 21, 16)], forecast, prices, now);
    const a = policy.evaluate(c);
    const b = policy.evaluate(c);
    expect(a.diagnostics?.chosenMpcMode).toBe(b.diagnostics?.chosenMpcMode);
    expect(a.action).toBe(b.action);
    expect(a.diagnostics?.evaluatedCandidateCount).toBe(b.diagnostics?.evaluatedCandidateCount);
  });

  it('keeps chosen mode in {OFF,LOW_HEAT,NORMAL,PREHEAT}', () => {
    const policy = new MpcPolicy({ thermalModel, heatPumpModel }, { prefixSteps: 2 });
    const c = ctx([room('living_room', 19, 21, 16)], flatWeather(0, now), [], now);
    const d = policy.evaluate(c);
    expect(['OFF', 'LOW_HEAT', 'NORMAL', 'PREHEAT']).toContain(d.diagnostics?.chosenMpcMode);
    expect(d.diagnostics?.evaluatedCandidateCount).toBeGreaterThan(0);
    expect(d.diagnostics?.evaluatedCandidateCount).toBeLessThanOrEqual(16);
  });

  it('populates MPC diagnostics', () => {
    const policy = new MpcPolicy({ thermalModel, heatPumpModel }, { prefixSteps: 2 });
    const prices: PricePoint[] = [
      {
        timestamp: now,
        priceEurMwh: 50,
        priceEurKwh: 0.05,
        isCheap: true,
        isExpensive: false,
      },
      {
        timestamp: new Date(now.getTime() + 3600_000),
        priceEurMwh: 300,
        priceEurKwh: 0.3,
        isCheap: false,
        isExpensive: true,
      },
    ];
    const c = ctx([room('living_room', 20.7, 21, 16)], flatWeather(8, now), prices, now);
    const d = policy.evaluate(c);
    expect(d.diagnostics?.planningHorizonHours).toBe(12);
    expect(d.diagnostics?.planningStepMinutes).toBe(30);
    expect(d.diagnostics?.estimatedPlanCostEur).toBeDefined();
    expect(d.diagnostics?.estimatedComfortPenalty).toBeDefined();
    expect(d.diagnostics?.estimatedHardComfortPenalty).toBeDefined();
    expect(d.diagnostics?.estimatedTargetComfortPenalty).toBeDefined();
    expect(d.diagnostics?.estimatedSwitchPenalty).toBeDefined();
    expect(d.diagnostics?.effectiveMpcMode).toBeDefined();
    expect(d.diagnostics?.estimatedCyclePenalty).toBeDefined();
    expect(d.diagnostics?.estimatedCoastMinutes).toBeDefined();
    expect(d.diagnostics?.minutesToNextCheapWindow).toBe(0);
    expect(d.diagnostics?.minutesToNextExpensiveWindow).toBeDefined();
  });

  it('does not choose OFF as first mode when comfort deficit would dominate (cold edge case)', () => {
    const policy = new MpcPolicy(
      { thermalModel, heatPumpModel },
      {
        prefixSteps: 2,
        weights: {
          costEur: 0.01,
          comfortBelowMinDegreeHours: 500,
          comfortBelowTargetDegreeHours: 80,
          overshootDegreeHours: 1,
          heatPumpStart: 0,
          modeSwitch: 0,
          preheatStep: 0,
          lowHeatStep: 0,
          shortHeatStepsViolation: 0,
          shortOffStepsViolation: 0,
        },
      },
    );
    const c = ctx(
      [room('living_room', 16.2, 21, 16)],
      flatWeather(-10, now),
      [
        {
          timestamp: now,
          priceEurMwh: 400,
          priceEurKwh: 0.4,
          isCheap: false,
          isExpensive: true,
        },
      ],
      now,
    );
    const d = policy.evaluate(c);
    expect(d.diagnostics?.chosenMpcMode).not.toBe('OFF');
  });

  it('prefers coast (OFF) at first step when electricity is expensive and thermal slack is high', () => {
    const policy = new MpcPolicy(
      { thermalModel, heatPumpModel },
      {
        prefixSteps: 3,
        weights: {
          costEur: 50,
          comfortBelowMinDegreeHours: 0.5,
          comfortBelowTargetDegreeHours: 0.15,
          overshootDegreeHours: 0.5,
          heatPumpStart: 0.05,
          modeSwitch: 0.02,
          preheatStep: 0.01,
          lowHeatStep: 0.004,
          shortHeatStepsViolation: 0.05,
          shortOffStepsViolation: 0.03,
        },
      },
    );
    const prices: PricePoint[] = [];
    for (let h = 0; h < 14; h++) {
      const eur = h < 6 ? 0.45 : 0.04;
      prices.push({
        timestamp: new Date(now.getTime() + h * 3600_000),
        priceEurMwh: eur * 1000,
        priceEurKwh: eur,
        isCheap: eur < 0.1,
        isExpensive: eur > 0.2,
      });
    }
    const c = ctx(
      [room('living_room', 21.2, 21, 16), room('bedroom', 20.5, 20, 14)],
      flatWeather(8, now),
      prices,
      now,
    );
    const d = policy.evaluate(c);
    expect(d.diagnostics?.chosenMpcMode).toBe('OFF');
  });

  it('governor forces NORMAL when planner wants OFF but a room sits below the target undershoot band', () => {
    const policy = new MpcPolicy(
      { thermalModel, heatPumpModel, governorParams: { targetUndershootBlockC: 0.5 } },
      {
        prefixSteps: 2,
        weights: {
          costEur: 400,
          comfortBelowMinDegreeHours: 0.02,
          comfortBelowTargetDegreeHours: 0.02,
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
    const prices: PricePoint[] = [
      {
        timestamp: now,
        priceEurMwh: 500,
        priceEurKwh: 0.5,
        isCheap: false,
        isExpensive: true,
      },
    ];
    const c = ctx([room('living_room', 20.4, 21, 16)], flatWeather(10, now), prices, now);
    const d = policy.evaluate(c);
    expect(d.diagnostics?.chosenMpcMode).toBe('OFF');
    expect(d.diagnostics?.mpcGovernorOverride).toBe(true);
    expect(d.diagnostics?.mpcGovernorReason).toBe('below_target_band');
    expect(d.diagnostics?.effectiveMpcMode).toBe('NORMAL');
  });

  it('governor keeps NORMAL when planner OFF but pump runs and lift-to-stop not met', () => {
    const policy = new MpcPolicy(
      {
        thermalModel,
        heatPumpModel,
        governorParams: { offStopMinLiftC: 0.6 },
        /** Short hold so planner may still propose OFF; governor then enforces hysteresis. */
        executionHoldMinutes: { minOnHoldMinutes: 5, minOffHoldMinutes: 5 },
        minRuntimeMinutes: 5,
      },
      {
        prefixSteps: 2,
        weights: {
          costEur: 400,
          comfortBelowMinDegreeHours: 0.02,
          comfortBelowTargetDegreeHours: 0.02,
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
    const prices: PricePoint[] = [
      {
        timestamp: now,
        priceEurMwh: 500,
        priceEurKwh: 0.5,
        isCheap: false,
        isExpensive: true,
      },
    ];
    const c: ControlContext = {
      now,
      rooms: [room('living_room', 21.2, 21, 16)],
      pump: pumpWarmRunning,
      weatherForecast: flatWeather(10, now),
      priceForecast: prices,
    };
    const d = policy.evaluate(c);
    expect(d.diagnostics?.chosenMpcMode).toBe('OFF');
    expect(d.diagnostics?.mpcGovernorOverride).toBe(true);
    expect(d.diagnostics?.mpcGovernorReason).toBe('off_stop_hysteresis');
    expect(d.diagnostics?.effectiveMpcMode).toBe('NORMAL');
    expect(d.action).toBe('HOLD');
  });
});
