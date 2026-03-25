import { describe, it, expect } from 'vitest';
import type { PricePoint } from '@hc/forecast';
import type { HeatPumpState, Room, WeatherPoint } from '@hc/shared';
import { createDecisionEnginePolicy } from '../adapters/decisionEnginePolicy.js';
import { createForecastAwarePolicy } from '../adapters/forecastAwarePolicy.js';
import type { ControlContext } from '../types.js';
import { decisionFrameToControlDecision } from '../mappers/decisionFrame.js';
import { heatingCommandToControlDecision } from '../mappers/heatingCommand.js';
import { DecisionEngine } from '../../engine/DecisionEngine.js';
import type { EngineConfig } from '../../engine/DecisionEngine.js';
import { ForecastAwareController } from '../../engine/ForecastAwareController.js';
import { HeatPumpModel } from '../../engine/HeatPumpModel.js';
import type { HeatPumpConfig } from '../../engine/HeatPumpModel.js';
import { ThermalModel } from '../../engine/ThermalModel.js';

const NOW = new Date('2024-01-15T07:00:00.000Z');
const DAYTIME = new Date('2024-01-15T12:00:00.000Z');

const ENGINE_CONFIG: EngineConfig = {
  safetyMarginMinutes: 15,
  minRuntimeMinutes: 10,
  minOffTimeMinutes: 5,
  comfortBandC: 1.0,
  forecastHorizonH: 6,
  evaluationIntervalMinutes: 15,
  dhwCycleDurationMinutes: 45,
  dhwLookaheadHours: 3,
  dhwIntervalHours: 5,
};

// Subset copied from `HeatPumpModel.test.ts` / `config/heat-pump.yaml` for deterministic COP/flow.
const PARITY_HEAT_PUMP_CONFIG: HeatPumpConfig = {
  capacity: {
    nominalHeatingKW: 4.8,
    minHeatingKW: 4.8,
    maxHeatingKW: 4.8,
  },
  copTable: [
    {
      source: -5,
      points: [
        { flow: 35, cop: 3.5, outputKW: 4.4 },
        { flow: 45, cop: 2.8, outputKW: 4.2 },
        { flow: 55, cop: 2.2, outputKW: 4.0 },
      ],
    },
    {
      source: 0,
      points: [
        { flow: 35, cop: 4.2, outputKW: 4.8 },
        { flow: 45, cop: 3.3, outputKW: 4.5 },
        { flow: 55, cop: 2.6, outputKW: 4.3 },
      ],
    },
    {
      source: 5,
      points: [
        { flow: 35, cop: 4.8, outputKW: 5.0 },
        { flow: 45, cop: 3.7, outputKW: 4.8 },
        { flow: 55, cop: 2.9, outputKW: 4.6 },
      ],
    },
  ],
  weatherCompensation: [
    { outdoor: -25, flow: 42 },
    { outdoor: -15, flow: 38 },
    { outdoor: -5, flow: 35 },
    { outdoor: 0, flow: 33 },
    { outdoor: 5, flow: 31 },
    { outdoor: 10, flow: 29 },
    { outdoor: 15, flow: 27 },
    { outdoor: 18, flow: 25 },
  ],
  groundLoop: {
    estimatedSourceTempC: {
      jan: -1,
      feb: -2,
      mar: -1,
      apr: 2,
      may: 6,
      jun: 10,
      jul: 12,
      aug: 11,
      sep: 8,
      oct: 5,
      nov: 2,
      dec: 0,
    },
  },
  operatingLimits: {
    minRuntimeMinutes: 10,
    minOffTimeMinutes: 5,
    minEconomicCOP: 2.0,
  },
};

function makeRoom(id: Room['id'], currentTempC: number, targetTempC = 20): Room {
  return {
    id,
    name: 'Test',
    zoneId: 'zone_day',
    floorAreaM2: 16,
    volumeM3: 40,
    thermalMassKJperC: 2800,
    uaCoefficient: 28,
    infiltrationACH: 0.3,
    windowAreaM2: 2.0,
    gValue: 0.6,
    currentTempC,
    targetTempC,
    minTempC: 14,
    occupancySchedule: [],
  };
}

const FLAT_COLD_FORECAST: WeatherPoint[] = [
  {
    timestamp: NOW,
    outdoorTempC: -5,
    windSpeedKph: 5,
    cloudCoverPercent: 50,
    precipitationMm: 0,
    solarIrradianceWm2: 0,
  },
];

/** Four hours of stable cold, low solar → `STABLE_COLD` in `ForecastAwareController`. */
function stableColdForecast4h(base: Date): WeatherPoint[] {
  return [0, 1, 2, 3].map((h) => ({
    timestamp: new Date(base.getTime() + h * 3_600_000),
    outdoorTempC: -5,
    windSpeedKph: 5,
    cloudCoverPercent: 50,
    precipitationMm: 0,
    solarIrradianceWm2: 0,
  }));
}

describe('DecisionEngine policy parity', () => {
  const thermalModel = new ThermalModel();
  const engine = new DecisionEngine(thermalModel, ENGINE_CONFIG);
  const policy = createDecisionEnginePolicy(engine);

  function ctx(rooms: Room[], pump: HeatPumpState, forecast: WeatherPoint[], now = NOW): ControlContext {
    return { now, rooms, pump, weatherForecast: forecast };
  }

  it('matches legacy evaluate for START (cold room)', () => {
    const pump: HeatPumpState = {
      running: false,
      outputKW: 0,
      currentCOP: 0,
      outdoorTempC: -5,
      runtimeTodayMinutes: 0,
      cycleCount: 0,
      lastStartedAt: null,
      lastStoppedAt: null,
    };
    const rooms = [makeRoom('bedroom', 18.5)];
    const legacy = engine.evaluate(rooms, pump, FLAT_COLD_FORECAST, NOW);
    expect(policy.evaluate(ctx(rooms, pump, FLAT_COLD_FORECAST))).toEqual(
      decisionFrameToControlDecision(legacy, { pump, now: NOW }),
    );
  });

  it('matches legacy evaluate for STOP (warm band)', () => {
    const pump: HeatPumpState = {
      running: true,
      outputKW: 4,
      currentCOP: 4,
      outdoorTempC: -5,
      runtimeTodayMinutes: 30,
      cycleCount: 1,
      lastStartedAt: new Date(NOW.getTime() - 15 * 60_000),
      lastStoppedAt: null,
    };
    const rooms = [makeRoom('bedroom', 21.5)];
    const legacy = engine.evaluate(rooms, pump, FLAT_COLD_FORECAST, NOW);
    expect(policy.evaluate(ctx(rooms, pump, FLAT_COLD_FORECAST))).toEqual(
      decisionFrameToControlDecision(legacy, { pump, now: NOW }),
    );
  });

  it('matches legacy evaluate for compressor HOLD (min runtime)', () => {
    const pump: HeatPumpState = {
      running: true,
      outputKW: 4,
      currentCOP: 4,
      outdoorTempC: -5,
      runtimeTodayMinutes: 2,
      cycleCount: 1,
      lastStartedAt: new Date(NOW.getTime() - 2 * 60_000),
      lastStoppedAt: null,
    };
    const rooms = [makeRoom('bedroom', 18)];
    const legacy = engine.evaluate(rooms, pump, FLAT_COLD_FORECAST, NOW);
    expect(policy.evaluate(ctx(rooms, pump, FLAT_COLD_FORECAST))).toEqual(
      decisionFrameToControlDecision(legacy, { pump, now: NOW }),
    );
  });

  it('matches legacy evaluate when all rooms ≥ target and pump off', () => {
    const pump: HeatPumpState = {
      running: false,
      outputKW: 0,
      currentCOP: 0,
      outdoorTempC: -5,
      runtimeTodayMinutes: 0,
      cycleCount: 0,
      lastStartedAt: null,
      lastStoppedAt: null,
    };
    const rooms = [makeRoom('bedroom', 20.5)];
    const legacy = engine.evaluate(rooms, pump, FLAT_COLD_FORECAST, NOW);
    expect(policy.evaluate(ctx(rooms, pump, FLAT_COLD_FORECAST))).toEqual(
      decisionFrameToControlDecision(legacy, { pump, now: NOW }),
    );
  });
});

describe('ForecastAwareController policy parity', () => {
  const heatPumpModel = new HeatPumpModel(PARITY_HEAT_PUMP_CONFIG);
  const thermalModel = new ThermalModel();
  const controller = new ForecastAwareController(heatPumpModel, thermalModel, {
    comfortBandC: 1.0,
    minRuntimeMinutes: 10,
    minOffTimeMinutes: 5,
  });
  const policy = createForecastAwarePolicy(controller);

  function ctx(
    rooms: Room[],
    pump: HeatPumpState,
    forecast: WeatherPoint[],
    now: Date,
    priceForecast?: PricePoint[],
  ): ControlContext {
    return { now, rooms, pump, weatherForecast: forecast, priceForecast };
  }

  it('matches legacy evaluate for START without prices', () => {
    const forecast = stableColdForecast4h(DAYTIME);
    const pump: HeatPumpState = {
      running: false,
      outputKW: 0,
      currentCOP: 0,
      outdoorTempC: -5,
      runtimeTodayMinutes: 0,
      cycleCount: 0,
      lastStartedAt: null,
      lastStoppedAt: null,
    };
    const rooms = [makeRoom('living_room', 18.5)];
    const legacy = controller.evaluate(rooms, pump, forecast, DAYTIME);
    expect(policy.evaluate(ctx(rooms, pump, forecast, DAYTIME))).toEqual(
      heatingCommandToControlDecision(legacy, { pump, now: DAYTIME }),
    );
  });

  it('matches legacy evaluate for STOP without prices', () => {
    const forecast = stableColdForecast4h(DAYTIME);
    const pump: HeatPumpState = {
      running: true,
      outputKW: 4,
      currentCOP: 4,
      outdoorTempC: -5,
      runtimeTodayMinutes: 30,
      cycleCount: 1,
      lastStartedAt: new Date(DAYTIME.getTime() - 20 * 60_000),
      lastStoppedAt: null,
    };
    const rooms = [makeRoom('living_room', 22.5)];
    const legacy = controller.evaluate(rooms, pump, forecast, DAYTIME);
    expect(policy.evaluate(ctx(rooms, pump, forecast, DAYTIME))).toEqual(
      heatingCommandToControlDecision(legacy, { pump, now: DAYTIME }),
    );
  });

  it('matches legacy evaluate with price forecast (cheap hour)', () => {
    const forecast = stableColdForecast4h(DAYTIME);
    const hourStart = new Date(DAYTIME);
    hourStart.setMinutes(0, 0, 0);
    const prices: PricePoint[] = [
      {
        timestamp: hourStart,
        priceEurMwh: 10,
        priceEurKwh: 0.01,
        isCheap: true,
        isExpensive: false,
      },
    ];
    const pump: HeatPumpState = {
      running: false,
      outputKW: 0,
      currentCOP: 0,
      outdoorTempC: -5,
      runtimeTodayMinutes: 0,
      cycleCount: 0,
      lastStartedAt: null,
      lastStoppedAt: new Date(DAYTIME.getTime() - 30 * 60_000),
    };
    const rooms = [makeRoom('living_room', 19.2)];
    const legacy = controller.evaluate(rooms, pump, forecast, DAYTIME, prices);
    expect(policy.evaluate(ctx(rooms, pump, forecast, DAYTIME, prices))).toEqual(
      heatingCommandToControlDecision(legacy, { pump, now: DAYTIME }),
    );
  });
});
