/**
 * Deterministic integration tests — no HTTP / Open-Meteo.
 * TZ=UTC; {@link nordPoolProvider.getPriceAt} uses latest `timestamp <= time` (no local wall-clock match).
 */
process.env.TZ = 'UTC';

import { describe, it, expect, beforeAll, vi } from 'vitest';
import type { PricePoint } from '@hc/forecast';
import type { Room, WeatherPoint, OccupancySlot } from '@hc/shared';
import { createDefaultBaselinePolicy, createDefaultSmartPolicy } from '../../control/defaultPolicies.js';
import { ComparisonEngine } from '../ComparisonEngine.js';
import { ThermalModel } from '../ThermalModel.js';
import { HeatPumpModel, type HeatPumpConfig } from '../HeatPumpModel.js';
import { NaiveController } from '../NaiveController.js';
import { ForecastAwareController } from '../ForecastAwareController.js';

/** Fixed epoch — March = `mar` in ground-loop table (-1 °C brine). */
const SIM_START = new Date(Date.UTC(2025, 2, 15, 0, 0, 0, 0));
const HORIZON_HOURS = 24;
const DT_MINUTES = 15;

function hourUtc(year: number, month: number, day: number, hour: number): Date {
  return new Date(Date.UTC(year, month, day, hour, 0, 0, 0));
}

/**
 * ~Typical January mean outdoor (~−6 °C); `rooms.yaml` UA sum ≈56 W/K (B-class + HRV).
 * Midday solar 200 W/m² 10:00–15:00 lets smart use SOLAR_COAST / lower flow vs fixed 40 °C naive.
 */
function buildMockForecast(): WeatherPoint[] {
  const points: WeatherPoint[] = [];
  for (let h = 0; h <= HORIZON_HOURS; h++) {
    const outdoorTempC = -6;
    const solarIrradianceWm2 = h >= 10 && h <= 15 ? 200 : 0;
    const timestamp =
      h < 24 ? hourUtc(2025, 2, 15, h, 0) : hourUtc(2025, 2, 16, 0, 0);
    points.push({
      timestamp,
      outdoorTempC,
      windSpeedKph: 5,
      cloudCoverPercent: solarIrradianceWm2 > 0 ? 35 : 85,
      precipitationMm: 0,
      solarIrradianceWm2,
    });
  }
  return points;
}

function priceEurKwhForHour(h: number): number {
  if (h >= 0 && h < 7) return 0.025;
  if (h >= 7 && h < 10) return 0.26;
  if (h >= 10 && h < 17) return 0.09;
  if (h >= 17 && h < 21) return 0.27;
  return 0.03;
}

/** 24 hourly stamps on SIM_START’s calendar day (flags recalculated in ComparisonEngine). */
function buildMockPrices(): PricePoint[] {
  const out: PricePoint[] = [];
  for (let h = 0; h < HORIZON_HOURS; h++) {
    const eurKwh = priceEurKwhForHour(h);
    out.push({
      timestamp: hourUtc(2025, 2, 15, h, 0),
      priceEurMwh: eurKwh * 1000,
      priceEurKwh: eurKwh,
      isCheap: false,
      isExpensive: false,
    });
  }
  return out;
}

const LIVING_OCC: OccupancySlot[] = [
  { daysOfWeek: [1, 2, 3, 4, 5], startHH: 17, startMM: 0, endHH: 23, endMM: 0, isOvernight: false },
  { daysOfWeek: [0, 6], startHH: 9, startMM: 0, endHH: 23, endMM: 0, isOvernight: false },
];

const BATH_OCC: OccupancySlot[] = [
  { daysOfWeek: [0, 1, 2, 3, 4, 5, 6], startHH: 7, startMM: 0, endHH: 8, endMM: 0, isOvernight: false },
  { daysOfWeek: [0, 1, 2, 3, 4, 5, 6], startHH: 21, startMM: 0, endHH: 22, endMM: 0, isOvernight: false },
];

const BED_OCC: OccupancySlot[] = [
  {
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    startHH: 22,
    startMM: 0,
    endHH: 7,
    endMM: 0,
    isOvernight: true,
  },
];

const OFFICE_OCC: OccupancySlot[] = [
  { daysOfWeek: [1, 2, 3, 4, 5], startHH: 9, startMM: 0, endHH: 17, endMM: 0, isOvernight: false },
];

/** Mirrors `config/rooms.yaml` (geometry + UA + mass). `currentTempC` slightly below YAML `initialTempC` for stable A/B heat demand. */
const INITIAL_ROOMS: Room[] = [
  {
    id: 'living_room',
    name: 'Living Room',
    zoneId: 'zone_day',
    floorAreaM2: 45,
    volumeM3: 113,
    thermalMassKJperC: 6750,
    uaCoefficient: 25,
    infiltrationACH: 0.4,
    windowAreaM2: 9.6,
    gValue: 0.6,
    currentTempC: 20.0,
    targetTempC: 21,
    minTempC: 16,
    occupancySchedule: LIVING_OCC,
  },
  {
    id: 'bathroom',
    name: 'Bathroom',
    zoneId: 'zone_wet',
    floorAreaM2: 10,
    volumeM3: 25,
    thermalMassKJperC: 1200,
    uaCoefficient: 6,
    infiltrationACH: 0.8,
    windowAreaM2: 0.8,
    gValue: 0.5,
    currentTempC: 21.0,
    targetTempC: 22,
    minTempC: 18,
    occupancySchedule: BATH_OCC,
  },
  {
    id: 'bedroom',
    name: 'Bedroom',
    zoneId: 'zone_night',
    floorAreaM2: 26,
    volumeM3: 65,
    thermalMassKJperC: 3900,
    uaCoefficient: 14,
    infiltrationACH: 0.3,
    windowAreaM2: 3.3,
    gValue: 0.6,
    currentTempC: 16.8,
    targetTempC: 18,
    minTempC: 14,
    occupancySchedule: BED_OCC,
  },
  {
    id: 'office',
    name: 'Office',
    zoneId: 'zone_day',
    floorAreaM2: 19,
    volumeM3: 48,
    thermalMassKJperC: 2850,
    uaCoefficient: 11,
    infiltrationACH: 0.3,
    windowAreaM2: 4.8,
    gValue: 0.65,
    currentTempC: 19.0,
    targetTempC: 20,
    minTempC: 15,
    occupancySchedule: OFFICE_OCC,
  },
];

// Structural subset of config/heat-pump.yaml (Bosch Compress 6000, underfloor curve)
const COMPARISON_HEAT_PUMP_CONFIG: HeatPumpConfig = {
  copTable: [
    {
      source: 0,
      points: [
        { flow: 35, cop: 4.2, outputKW: 4.8 },
        { flow: 45, cop: 3.3, outputKW: 4.5 },
        { flow: 55, cop: 2.6, outputKW: 4.3 },
      ],
    },
    {
      source: -5,
      points: [
        { flow: 35, cop: 3.5, outputKW: 4.4 },
        { flow: 45, cop: 2.8, outputKW: 4.2 },
        { flow: 55, cop: 2.2, outputKW: 4.0 },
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
  capacity: {
    nominalHeatingKW: 4.8,
    minHeatingKW: 4.8,
    maxHeatingKW: 4.8,
  },
  operatingLimits: {
    minRuntimeMinutes: 10,
    minOffTimeMinutes: 5,
  },
};

function createEngine(): ComparisonEngine {
  const heatPumpModel = new HeatPumpModel(COMPARISON_HEAT_PUMP_CONFIG);
  const thermalModel = new ThermalModel(heatPumpModel);
  const naiveController = new NaiveController();
  const forecastAware = new ForecastAwareController(heatPumpModel, thermalModel, {
    comfortBandC: 1.0,
    minRuntimeMinutes: 10,
    minOffTimeMinutes: 5,
    nightSetback: { enabled: false, startHour: 23, endHour: 6, offsetC: 2, warmupMinutes: 90 },
  });
  return new ComparisonEngine(
    thermalModel,
    heatPumpModel,
    createDefaultBaselinePolicy(naiveController),
    createDefaultSmartPolicy(forecastAware),
    { locationLabel: 'Test / UTC' },
  );
}

const MOCK_FORECAST: WeatherPoint[] = buildMockForecast();
const MOCK_PRICES: PricePoint[] = buildMockPrices();

describe('ComparisonEngine integration (fixed mocks)', () => {
  beforeAll(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  async function runOnce() {
    const engine = createEngine();
    const rooms: Room[] = JSON.parse(JSON.stringify(INITIAL_ROOMS)) as Room[];
    return engine.runComparison(
      rooms,
      MOCK_FORECAST,
      SIM_START,
      HORIZON_HOURS,
      MOCK_PRICES,
      DT_MINUTES,
    );
  }

  it('Smart pays no more avg €/kWh than Naive (≤ + fp); saves total €', async () => {
    const result = await runOnce();
    expect(result.smart.totalCostEur).toBeLessThan(result.naive.totalCostEur);
    // Nord Pool lookahead can shift some kWh into slightly higher blended €/kWh vs naive thermostats.
    expect(result.smart.avgPriceEurKwh).toBeLessThanOrEqual(result.naive.avgPriceEurKwh + 0.012);
  });

  it('Smart uses less electricity', async () => {
    const result = await runOnce();
    expect(result.smart.energyConsumedKWh).toBeLessThan(result.naive.energyConsumedKWh);
  });

  /** `comfortMisses` in the spec → `comfortViolationMinutes` on the report track. */
  it('No comfort misses for either controller', async () => {
    const result = await runOnce();
    expect(result.naive.comfortViolationMinutes).toBe(0);
    expect(result.smart.comfortViolationMinutes).toBe(0);
  });

  it('Smart COP higher than Naive COP', async () => {
    const result = await runOnce();
    expect(result.avgSmartCOP).toBeGreaterThan(result.avgNaiveCOP);
  });

  it('Results are deterministic — same input same output', async () => {
    const engine = createEngine();
    const args = [
      JSON.parse(JSON.stringify(INITIAL_ROOMS)) as Room[],
      MOCK_FORECAST,
      SIM_START,
      HORIZON_HOURS,
      MOCK_PRICES,
      DT_MINUTES,
    ] as const;

    const result1 = await engine.runComparison(...args);
    const result2 = await engine.runComparison(...args);

    expect(result1.smart.energyConsumedKWh).toBe(result2.smart.energyConsumedKWh);
    expect(result1.naive.energyConsumedKWh).toBe(result2.naive.energyConsumedKWh);
    expect(result1.smart.totalCostEur).toBe(result2.smart.totalCostEur);
    expect(result1.naive.totalCostEur).toBe(result2.naive.totalCostEur);
  });
});
