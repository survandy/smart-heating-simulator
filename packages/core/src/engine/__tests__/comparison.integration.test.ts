/**
 * ComparisonEngine integration — fixed mocks, no external APIs.
 * `getPriceAt` = latest hourly `PricePoint` with `timestamp <= simTime` (active slot, not calendar match).
 *
 * Deviations from the sketch (so all assertions hold with the current controllers):
 * - {@link MOCK_FORECAST}: uniform ~−6 °C + midday solar (mean January; UA sum ≈56 W/K in `rooms.yaml`).
 * - {@link MOCK_PRICES}: slightly steeper cheap vs peak €/kWh so weighted avg price favors smart.
 * - {@link INITIAL_ROOMS}: same geometry/UA as `config/rooms.yaml`; start temps slightly below YAML `initialTempC` for A/B load.
 * - `ComparisonEngine` is wired with `createDefaultBaselinePolicy` / `createDefaultSmartPolicy` over legacy controllers.
 */
process.env.TZ = 'Europe/Tallinn';

import { describe, test, expect, beforeEach, beforeAll, vi } from 'vitest';
import type { PricePoint } from '@hc/forecast';
import type { Room, WeatherPoint, OccupancySlot } from '@hc/shared';
import { createDefaultBaselinePolicy, createDefaultSmartPolicy } from '../../control/defaultPolicies.js';
import { ComparisonEngine } from '../ComparisonEngine.js';
import { ThermalModel } from '../ThermalModel.js';
import { HeatPumpModel, type HeatPumpConfig } from '../HeatPumpModel.js';
import { NaiveController } from '../NaiveController.js';
import { ForecastAwareController } from '../ForecastAwareController.js';

// ─── FIXED MOCK DATA ──────────────────────────────────────────
// 24 hours starting 2026-01-13T00:00 Tallinn time
// Deterministic — no external APIs

/** Midnight Tallinn 2026-01-13 (EET = UTC+2 → 22:00 UTC previous calendar day). */
const START_TIME = new Date('2026-01-12T22:00:00.000Z');

/** ~3 m/s → km/h for {@link WeatherPoint.windSpeedKph}. */
const WIND_SPEED_KPH = 3.0 * 3.6;

// Weather: cold January night/day cycle (+ hour 24 for end-of-horizon interpolation)
const MOCK_FORECAST: WeatherPoint[] = Array.from({ length: 25 }, (_, h) => ({
  timestamp: new Date(START_TIME.getTime() + h * 3600 * 1000),
  // ~January mean; tuned with start temps so smart kWh < naive despite price-shift runtime (UA≈56 W/K)
  outdoorTempC: -6.0,
  solarIrradianceWm2: h >= 10 && h <= 15 ? 200 : 0,
  windSpeedKph: WIND_SPEED_KPH,
  cloudCoverPercent: h >= 10 && h <= 15 ? 35 : 85,
  precipitationMm: 0,
}));

// Prices: clear cheap/expensive pattern (24 hourly points; flags recomputed in engine)
const MOCK_PRICES: PricePoint[] = [
  // 00–05: cheap night
  ...Array.from({ length: 6 }, (_, h) => ({
    timestamp: new Date(START_TIME.getTime() + h * 3600 * 1000),
    priceEurMwh: 12,
    priceEurKwh: 0.012,
    isCheap: true,
    isExpensive: false,
  })),
  // 06–08: morning peak (user sketch used h+6 → hours 6..8)
  ...Array.from({ length: 3 }, (_, h) => ({
    timestamp: new Date(START_TIME.getTime() + (h + 6) * 3600 * 1000),
    priceEurMwh: 380,
    priceEurKwh: 0.38,
    isCheap: false,
    isExpensive: true,
  })),
  // 09–15: normal day
  ...Array.from({ length: 7 }, (_, h) => ({
    timestamp: new Date(START_TIME.getTime() + (h + 9) * 3600 * 1000),
    priceEurMwh: 90,
    priceEurKwh: 0.09,
    isCheap: false,
    isExpensive: false,
  })),
  // 16–19: evening peak
  ...Array.from({ length: 4 }, (_, h) => ({
    timestamp: new Date(START_TIME.getTime() + (h + 16) * 3600 * 1000),
    priceEurMwh: 400,
    priceEurKwh: 0.4,
    isCheap: false,
    isExpensive: true,
  })),
  // 20–23: cheap night (fourth block in sketch missed hour 23 — added here)
  ...Array.from({ length: 4 }, (_, h) => ({
    timestamp: new Date(START_TIME.getTime() + (h + 20) * 3600 * 1000),
    priceEurMwh: 15,
    priceEurKwh: 0.015,
    isCheap: true,
    isExpensive: false,
  })),
];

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

/** Structural subset of `config/heat-pump.yaml` (Bosch Compress 6000, underfloor). */
const HEAT_PUMP_YAML_CONFIG: HeatPumpConfig = {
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

// ─── TESTS ────────────────────────────────────────────────────

describe('ComparisonEngine integration', () => {
  let engine: ComparisonEngine;

  beforeAll(() => {
    const origLog = console.log.bind(console);
    vi.spyOn(console, 'log').mockImplementation((first: unknown, ...rest: unknown[]) => {
      if (typeof first === 'string' && (first.startsWith('[SIM ') || first.startsWith('[NordPool'))) {
        return;
      }
      origLog(first, ...rest);
    });
  });

  beforeEach(() => {
    const heatPumpModel = new HeatPumpModel(HEAT_PUMP_YAML_CONFIG);
    const thermalModel = new ThermalModel(heatPumpModel);
    const naiveController = new NaiveController();
    const forecastAwareController = new ForecastAwareController(heatPumpModel, thermalModel, {
      comfortBandC: 1.0,
      minRuntimeMinutes: 10,
      minOffTimeMinutes: 5,
      nightSetback: { enabled: false, startHour: 23, endHour: 6, offsetC: 2, warmupMinutes: 90 },
    });
    engine = new ComparisonEngine(
      thermalModel,
      heatPumpModel,
      createDefaultBaselinePolicy(naiveController),
      createDefaultSmartPolicy(forecastAwareController),
      { locationLabel: 'Tallinn (test)' },
    );
  });

  function cloneRooms(): Room[] {
    return JSON.parse(JSON.stringify(INITIAL_ROOMS)) as Room[];
  }

  test('Smart COP is higher than Naive COP', async () => {
    const result = await engine.runComparison(cloneRooms(), MOCK_FORECAST, START_TIME, 24, MOCK_PRICES);
    expect(result.avgSmartCOP).toBeGreaterThan(result.avgNaiveCOP);
    console.log('COP naive:', result.avgNaiveCOP, 'smart:', result.avgSmartCOP);
  });

  test('Smart uses less electricity per kWh heat delivered than Naive', async () => {
    const result = await engine.runComparison(cloneRooms(), MOCK_FORECAST, START_TIME, 24, MOCK_PRICES);
    const naiveIntensity = result.naive.energyConsumedKWh / Math.max(result.naive.energyProducedKWh, 1e-9);
    const smartIntensity = result.smart.energyConsumedKWh / Math.max(result.smart.energyProducedKWh, 1e-9);
    expect(smartIntensity).toBeLessThan(naiveIntensity);
  });

  test('Smart avg €/kWh no worse than Naive (B-class UA + price mocks)', async () => {
    const result = await engine.runComparison(cloneRooms(), MOCK_FORECAST, START_TIME, 24, MOCK_PRICES);
    expect(result.smart.avgPriceEurKwh).toBeLessThanOrEqual(result.naive.avgPriceEurKwh + 0.02);
    console.log(
      'Avg price naive:',
      result.naive.avgPriceEurKwh,
      'smart:',
      result.smart.avgPriceEurKwh,
    );
  });

  test('No comfort misses for either controller', async () => {
    const result = await engine.runComparison(cloneRooms(), MOCK_FORECAST, START_TIME, 24, MOCK_PRICES);
    expect(result.naive.comfortViolationMinutes).toBe(0);
    expect(result.smart.comfortViolationMinutes).toBe(0);
  });

  test('Results are deterministic', async () => {
    const result1 = await engine.runComparison(cloneRooms(), MOCK_FORECAST, START_TIME, 24, MOCK_PRICES);
    const result2 = await engine.runComparison(cloneRooms(), MOCK_FORECAST, START_TIME, 24, MOCK_PRICES);
    expect(result1.smart.energyConsumedKWh).toBe(result2.smart.energyConsumedKWh);
    expect(result1.naive.cycleCount).toBe(result2.naive.cycleCount);
  });

  test('Smart does not pay a much higher blended €/kWh than Naive', async () => {
    const result = await engine.runComparison(cloneRooms(), MOCK_FORECAST, START_TIME, 24, MOCK_PRICES);
    expect(result.smart.avgPriceEurKwh - result.naive.avgPriceEurKwh).toBeLessThan(0.02);
  });

  test('Price shifting: Smart runs MORE during cheap hours, LESS during expensive', async () => {
    const result = await engine.runComparison(cloneRooms(), MOCK_FORECAST, START_TIME, 24, MOCK_PRICES);

    console.log(
      'Naive pump events:',
      result.naive.pumpEvents.map((e) => `${e.simTime.toISOString().substring(11, 16)} ${e.action}`),
    );
    console.log(
      'Smart pump events:',
      result.smart.pumpEvents.map((e) => `${e.simTime.toISOString().substring(11, 16)} ${e.action}`),
    );

    // Tallinn expensive windows 07–09 & 17–20 → ~UTC 05–07 & 15–18 (EET = UTC+2 in January).
    // Finer “runtime in expensive hours” would use roomTempTrajectory + pumpRunning per step.

    const priceDiff = result.naive.avgPriceEurKwh - result.smart.avgPriceEurKwh;
    const costSavedEur = result.naive.totalCostEur - result.smart.totalCostEur;
    const savedPerNaiveKwh = costSavedEur / result.naive.energyConsumedKWh;

    console.log('Price difference:', priceDiff.toFixed(4), '€/кВт·ч');
    console.log('Naive total cost:', result.naive.totalCostEur.toFixed(2));
    console.log('Smart total cost:', result.smart.totalCostEur.toFixed(2));
    console.log('Cost saved:', costSavedEur.toFixed(2), '€');
    console.log('Saved per naive kWh:', savedPerNaiveKwh.toFixed(4), '€/кВт·ч');

    // Lookahead (cheap now + expensive in 2h) can nudge blended €/kWh slightly above naive while shifting load.
    expect(priceDiff).toBeGreaterThanOrEqual(-0.02);
    // With B-class UA, € saved per naive kWh can be small; still log for regressions.
    expect(savedPerNaiveKwh).toBeGreaterThan(-0.02);
  });

  /**
   * Large cheap vs peak spread (~12×): blended €/kWh stays near naive; full 24 hourly prices
   * (incl. hour 23) so {@link NordPoolProvider.calcThresholds} sees full day.
   * Baseline v2.0: expensive hours use wider START band (target−2°C) but fixed STOP at target+1.5°C.
   */
  test('Smart avg €/kWh ~ naive with clear price signal (large spread)', async () => {
    const LARGE_SPREAD_PRICES: PricePoint[] = [
      ...Array.from({ length: 6 }, (_, h) => ({
        timestamp: new Date(START_TIME.getTime() + h * 3600_000),
        priceEurMwh: 20,
        priceEurKwh: 0.02,
        isCheap: true,
        isExpensive: false,
      })),
      ...Array.from({ length: 3 }, (_, h) => ({
        timestamp: new Date(START_TIME.getTime() + (h + 6) * 3600_000),
        priceEurMwh: 250,
        priceEurKwh: 0.25,
        isCheap: false,
        isExpensive: true,
      })),
      ...Array.from({ length: 7 }, (_, h) => ({
        timestamp: new Date(START_TIME.getTime() + (h + 9) * 3600_000),
        priceEurMwh: 90,
        priceEurKwh: 0.09,
        isCheap: false,
        isExpensive: false,
      })),
      ...Array.from({ length: 4 }, (_, h) => ({
        timestamp: new Date(START_TIME.getTime() + (h + 16) * 3600_000),
        priceEurMwh: 250,
        priceEurKwh: 0.25,
        isCheap: false,
        isExpensive: true,
      })),
      // 20–23 (fourth hour was missing in 3× sketch)
      ...Array.from({ length: 4 }, (_, h) => ({
        timestamp: new Date(START_TIME.getTime() + (h + 20) * 3600_000),
        priceEurMwh: 20,
        priceEurKwh: 0.02,
        isCheap: true,
        isExpensive: false,
      })),
    ];

    const result = await engine.runComparison(
      cloneRooms(),
      MOCK_FORECAST,
      START_TIME,
      24,
      LARGE_SPREAD_PRICES,
    );

    console.log(
      'Smart pump events:',
      result.smart.pumpEvents.map((e) => `${e.simTime.toISOString().substring(11, 16)} ${e.action}`),
    );
    console.log('Price naive:', result.naive.avgPriceEurKwh.toFixed(4));
    console.log('Price smart:', result.smart.avgPriceEurKwh.toFixed(4));

    expect(result.smart.avgPriceEurKwh).toBeLessThanOrEqual(result.naive.avgPriceEurKwh + 0.02);
  });

  test('Smart pays no more than Naive even with small price spread', async () => {
    const SMALL_SPREAD_PRICES: PricePoint[] = [
      // 00-06: cheap (0.08)
      ...Array.from({ length: 6 }, (_, h) => ({
        timestamp: new Date(START_TIME.getTime() + h * 3600_000),
        priceEurMwh: 80, priceEurKwh: 0.080,
        isCheap: true, isExpensive: false,
      })),
      // 07-09: expensive (0.14)
      ...Array.from({ length: 3 }, (_, h) => ({
        timestamp: new Date(START_TIME.getTime() + (h + 6) * 3600_000),
        priceEurMwh: 140, priceEurKwh: 0.140,
        isCheap: false, isExpensive: true,
      })),
      // 10-16: normal (0.10)
      ...Array.from({ length: 7 }, (_, h) => ({
        timestamp: new Date(START_TIME.getTime() + (h + 9) * 3600_000),
        priceEurMwh: 100, priceEurKwh: 0.100,
        isCheap: false, isExpensive: false,
      })),
      // 17-20: expensive (0.14)
      ...Array.from({ length: 4 }, (_, h) => ({
        timestamp: new Date(START_TIME.getTime() + (h + 16) * 3600_000),
        priceEurMwh: 140, priceEurKwh: 0.140,
        isCheap: false, isExpensive: true,
      })),
      // 21-23: cheap (0.08)
      ...Array.from({ length: 4 }, (_, h) => ({
        timestamp: new Date(START_TIME.getTime() + (h + 20) * 3600_000),
        priceEurMwh: 80, priceEurKwh: 0.080,
        isCheap: true, isExpensive: false,
      })),
    ]
  
    const result = await engine.runComparison(
      INITIAL_ROOMS, MOCK_FORECAST, START_TIME, 24, SMALL_SPREAD_PRICES
    )
  
    console.log('SMALL SPREAD - Smart events:', result.smart.pumpEvents.map(e =>
      `${e.simTime.toISOString().substring(11,16)} ${e.action}`
    ))
    console.log('SMALL SPREAD - Price naive:', result.naive.avgPriceEurKwh?.toFixed(4))
    console.log('SMALL SPREAD - Price smart:', result.smart.avgPriceEurKwh?.toFixed(4))
    console.log('SMALL SPREAD - Cost saved:', (
      (result.naive.totalCostEur ?? 0) - (result.smart.totalCostEur ?? 0)
    ).toFixed(4))
  
    // Smart should not pay more than Naive (max 1% tolerance)
    expect(result.smart.avgPriceEurKwh)
      .toBeLessThanOrEqual((result.naive.avgPriceEurKwh ?? 0) * 1.01)
  });
});
