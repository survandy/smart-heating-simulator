import { describe, expect, it } from 'vitest';
import type { PricePoint } from '@hc/forecast';
import { nordPoolProvider } from '@hc/forecast';
import type { HeatPumpState, Room, WeatherPoint } from '@hc/shared';
import { BENCHMARK_HEAT_PUMP_CONFIG } from '../../benchmark/engineFactory.js';
import { ForecastAwareController, type HeatingConfig } from '../ForecastAwareController.js';
import { HeatPumpModel } from '../HeatPumpModel.js';
import { ThermalModel } from '../ThermalModel.js';
import { heatingCommandToControlDecision } from '../../control/mappers/heatingCommand.js';

const HEATING: HeatingConfig = {
  comfortBandC: 1,
  minRuntimeMinutes: 10,
  minOffTimeMinutes: 5,
};

function baseRoom(overrides: Partial<Room> & Pick<Room, 'currentTempC' | 'targetTempC' | 'minTempC'>): Room {
  return {
    id: 'living_room',
    name: 'Living',
    zoneId: 'zone_day',
    floorAreaM2: 30,
    volumeM3: 75,
    thermalMassKJperC: 4500,
    uaCoefficient: 20,
    infiltrationACH: 0.4,
    windowAreaM2: 6,
    gValue: 0.6,
    occupancySchedule: [],
    ...overrides,
  };
}

const pumpReady: HeatPumpState = {
  running: false,
  outputKW: 0,
  currentCOP: 0,
  outdoorTempC: 0,
  runtimeTodayMinutes: 0,
  cycleCount: 0,
  lastStartedAt: null,
  lastStoppedAt: new Date('2025-06-01T08:00:00.000Z'),
};

function stableForecast(outdoor: number): WeatherPoint[] {
  return [
    {
      timestamp: new Date('2025-06-01T12:00:00.000Z'),
      outdoorTempC: outdoor,
      windSpeedKph: 5,
      cloudCoverPercent: 40,
      precipitationMm: 0,
      solarIrradianceWm2: 20,
    },
  ];
}

function solarCoastForecast(): WeatherPoint[] {
  const t = new Date('2025-06-01T12:00:00.000Z');
  return [0, 1, 2, 3].map((h) => ({
    timestamp: new Date(t.getTime() + h * 3600_000),
    outdoorTempC: 8,
    windSpeedKph: 5,
    cloudCoverPercent: 20,
    precipitationMm: 0,
    solarIrradianceWm2: 220,
  }));
}

/** Hourly points with explicit cheap/expensive flags (as in ComparisonEngine slice). */
function priceHours(start: Date, slots: { eurKwh: number; cheap: boolean; expensive: boolean }[]): PricePoint[] {
  return slots.map((s, i) => ({
    timestamp: new Date(start.getTime() + i * 3600_000),
    priceEurMwh: s.eurKwh * 1000,
    priceEurKwh: s.eurKwh,
    isCheap: s.cheap,
    isExpensive: s.expensive,
  }));
}

describe('ForecastAwareController thermal battery gating', () => {
  const heatPumpModel = new HeatPumpModel(BENCHMARK_HEAT_PUMP_CONFIG);
  const thermalModel = new ThermalModel(heatPumpModel);
  const ctrl = new ForecastAwareController(heatPumpModel, thermalModel, HEATING);
  const now = new Date('2025-06-01T12:00:00.000Z');

  it('blocks price defer when coast time is insufficient vs next cheap window', () => {
    const outdoor = -8;
    const rooms = [
      baseRoom({ currentTempC: 16.5, targetTempC: 21, minTempC: 16 }),
    ];
    const prices = priceHours(now, [
      { eurKwh: 0.35, cheap: false, expensive: true },
      { eurKwh: 0.35, cheap: false, expensive: true },
      { eurKwh: 0.04, cheap: true, expensive: false },
    ]);
    expect(nordPoolProvider.getPriceAt(prices, now)?.isExpensive).toBe(true);
    expect(nordPoolProvider.minutesUntilNextCheapHour(prices, now)).toBe(120);

    const cmd = ctrl.evaluate(rooms, pumpReady, stableForecast(outdoor), now, prices);
    expect(cmd.thermalBatteryControlMeta?.thermalCoastDeferBlocked).toBe(true);
    expect(cmd.thermalBatteryControlMeta?.priceDeferWideningApplied).toBe(false);
    // startBand 1.0 → START when T < 20; at 16.5 should START
    expect(cmd.action).toBe('START');
  });

  it('allows price defer when coast time comfortably covers cheap window + buffer', () => {
    const outdoor = 5;
    const rooms = [
      baseRoom({ currentTempC: 20.8, targetTempC: 21, minTempC: 16 }),
    ];
    const prices = priceHours(now, [
      { eurKwh: 0.35, cheap: false, expensive: true },
      { eurKwh: 0.04, cheap: true, expensive: false },
    ]);
    expect(nordPoolProvider.minutesUntilNextCheapHour(prices, now)).toBe(60);

    const cmd = ctrl.evaluate(rooms, pumpReady, stableForecast(outdoor), now, prices);
    expect(cmd.thermalBatteryControlMeta?.priceDeferWideningApplied).toBe(true);
    expect(cmd.thermalBatteryControlMeta?.thermalCoastDeferBlocked).toBe(false);
    // startBand 2.0 → need T < 19; 20.8 is not cold → HOLD
    expect(cmd.action).toBe('HOLD');
    const d = heatingCommandToControlDecision(cmd, { pump: pumpReady, now });
    expect(d.decisionKind).toBe('PRICE_DEFER');
    expect(d.diagnostics?.priceDeferWideningApplied).toBe(true);
    expect(d.diagnostics?.minutesToNextCheapWindow).toBe(60);
  });

  it('blocks cheap-hour aggression when headroom / margin are low', () => {
    const outdoor = 5;
    const rooms = [
      baseRoom({
        currentTempC: 16.9,
        targetTempC: 21,
        minTempC: 16,
        thermalMassKJperC: 8000,
        uaCoefficient: 12,
      }),
    ];
    const prices = priceHours(now, [{ eurKwh: 0.02, cheap: true, expensive: false }]);
    const cmd = ctrl.evaluate(rooms, pumpReady, stableForecast(outdoor), now, prices);
    expect(cmd.thermalBatteryControlMeta?.priceCheapAggressionApplied).toBe(false);
    expect(cmd.action).toBe('START');
    const d = heatingCommandToControlDecision(cmd, { pump: pumpReady, now });
    expect(d.decisionKind).toBe('COMFORT_RECOVERY');
    expect(d.diagnostics?.priceCheapAggressionApplied).toBe(false);
  });

  it('allows cheap-hour aggression when margin and headroom are sufficient', () => {
    const outdoor = 5;
    const rooms = [
      baseRoom({ currentTempC: 20.4, targetTempC: 21, minTempC: 16 }),
    ];
    const prices = priceHours(now, [{ eurKwh: 0.02, cheap: true, expensive: false }]);
    const cmd = ctrl.evaluate(rooms, pumpReady, stableForecast(outdoor), now, prices);
    expect(cmd.thermalBatteryControlMeta?.priceCheapAggressionApplied).toBe(true);
    // 0.5 band → cold if T < 20.5; 20.4 → START
    expect(cmd.action).toBe('START');
    const d = heatingCommandToControlDecision(cmd, { pump: pumpReady, now });
    expect(d.decisionKind).toBe('PRICE_PREHEAT');
    expect(d.diagnostics?.priceCheapAggressionApplied).toBe(true);
    expect(d.insightTags).toContain('CHEAP_WINDOW_CHARGE');
  });

  it('suppresses solar low-flow when thermal buffer is low', () => {
    const rooms = [
      baseRoom({ currentTempC: 16.3, targetTempC: 21, minTempC: 16 }),
    ];
    const cmd = ctrl.evaluate(rooms, pumpReady, solarCoastForecast(), now, []);
    expect(cmd.strategy).toBe('SOLAR_COAST');
    expect(cmd.thermalBatteryControlMeta?.solarCoastFlowSuppressed).toBe(true);
    expect(cmd.flowTempC).not.toBe(28);
    const d = heatingCommandToControlDecision(cmd, { pump: pumpReady, now });
    expect(d.diagnostics?.solarCoastFlowSuppressed).toBe(true);
    expect(d.insightTags).toContain('THERMAL_BUFFER_GUARD');
  });
});
