import type { PricePoint } from '@hc/forecast';
import type { BenchmarkScenario } from '../types.js';
import { defaultBenchmarkDhwDrawProfile } from '../../dhw/dhwDrawProfile.js';
import type { DhwTankConfig } from '../../dhw/types.js';
import { BENCHMARK_BASE_ROOMS, hourlyWeatherSeries, hourUtcFromStart } from './fixtures.js';

const DT = 15;

function cloneRooms() {
  return JSON.parse(JSON.stringify(BENCHMARK_BASE_ROOMS)) as typeof BENCHMARK_BASE_ROOMS;
}

function hourlyPrices(start: Date, hours: number, eurPerKwh: (h: number) => number): PricePoint[] {
  return Array.from({ length: hours }, (_, h) => {
    const v = eurPerKwh(h);
    return {
      timestamp: hourUtcFromStart(start, h),
      priceEurMwh: v * 1000,
      priceEurKwh: v,
      isCheap: false,
      isExpensive: false,
    };
  });
}

const WEEK_START = new Date(Date.UTC(2026, 0, 5, 0, 0, 0, 0));
const DAY_VOLATILE_START = new Date(Date.UTC(2026, 0, 13, 0, 0, 0, 0));
const DAY_FLAT_START = new Date(Date.UTC(2026, 0, 14, 0, 0, 0, 0));
/** Night/off-peak cheap slots vs expensive daytime (DHW load-shifting). */
const DAY_CHEAP_NIGHT_START = new Date(Date.UTC(2026, 0, 16, 0, 0, 0, 0));
const SHOULDER_START = new Date(Date.UTC(2026, 2, 15, 0, 0, 0, 0));

const H_WEEK = 168;
const H_DAY = 24;

/** Stable cold Estonian winter week — weak sun, steady sub-zero outdoor. */
export const scenarioColdStableWeek: BenchmarkScenario = {
  id: 'cold_stable_week',
  description: 'January week: ~−14°C mean, low solar, stable cold',
  dtMinutes: DT,
  horizonHours: H_WEEK,
  startTime: WEEK_START,
  rooms: cloneRooms(),
  weatherForecast: hourlyWeatherSeries(WEEK_START, H_WEEK + 1, (h) => {
    const diurnal = Math.sin(((h % 24) / 24) * 2 * Math.PI);
    return {
      outdoorTempC: -14 + diurnal * 1.2,
      solarIrradianceWm2: h % 24 >= 11 && h % 24 <= 13 ? 80 : 0,
      cloudCoverPercent: 88,
    };
  }),
  priceForecast: hourlyPrices(WEEK_START, H_WEEK, (h) => {
    const mod = h % 24;
    if (mod < 7) return 0.038;
    if (mod < 10) return 0.22;
    if (mod < 17) return 0.095;
    if (mod < 21) return 0.24;
    return 0.042;
  }),
  tags: ['winter', 'week', 'estonia-like'],
};

/** Mild above-freezing week with moderate diurnal solar. */
export const scenarioMildWeek: BenchmarkScenario = {
  id: 'mild_week',
  description: 'Late autumn week: +2…+10°C, midday solar ~200 W/m²',
  dtMinutes: DT,
  horizonHours: H_WEEK,
  startTime: new Date(Date.UTC(2025, 10, 10, 0, 0, 0, 0)),
  rooms: cloneRooms(),
  weatherForecast: hourlyWeatherSeries(new Date(Date.UTC(2025, 10, 10, 0, 0, 0, 0)), H_WEEK + 1, (h) => {
    const diurnal = Math.sin(((h % 24) / 24) * 2 * Math.PI);
    return {
      outdoorTempC: 6 + diurnal * 3.5,
      solarIrradianceWm2: h % 24 >= 10 && h % 24 <= 14 ? 220 : 0,
      cloudCoverPercent: h % 24 >= 10 && h % 24 <= 14 ? 45 : 78,
    };
  }),
  priceForecast: hourlyPrices(new Date(Date.UTC(2025, 10, 10, 0, 0, 0, 0)), H_WEEK, (h) => {
    const mod = h % 24;
    if (mod < 6) return 0.045;
    if (mod < 9) return 0.12;
    if (mod < 18) return 0.088;
    return 0.15;
  }),
  tags: ['shoulder', 'week', 'mild'],
};

/** Spring shoulder: warming trend + stronger solar afternoons. */
export const scenarioSolarShoulderWeek: BenchmarkScenario = {
  id: 'solar_shoulder_week',
  description: 'March week: outdoor ramp 2→12°C, solar 10–16h up to 380 W/m²',
  dtMinutes: DT,
  horizonHours: H_WEEK,
  startTime: SHOULDER_START,
  rooms: cloneRooms(),
  weatherForecast: hourlyWeatherSeries(SHOULDER_START, H_WEEK + 1, (h) => {
    const weekly = (h / H_WEEK) * 10;
    const diurnal = Math.sin(((h % 24) / 24) * 2 * Math.PI);
    const hod = h % 24;
    return {
      outdoorTempC: 2 + weekly + diurnal * 2.5,
      solarIrradianceWm2: hod >= 9 && hod <= 16 ? 380 : 0,
      cloudCoverPercent: hod >= 9 && hod <= 16 ? 30 : 72,
    };
  }),
  priceForecast: hourlyPrices(SHOULDER_START, H_WEEK, (h) => {
    const mod = h % 24;
    if (mod < 5) return 0.032;
    if (mod < 8) return 0.18;
    if (mod < 16) return 0.09;
    if (mod < 20) return 0.2;
    return 0.04;
  }),
  tags: ['spring', 'week', 'solar'],
};

/** Single day with sharp price spikes vs cheap off-peak. */
export const scenarioVolatilePriceDay: BenchmarkScenario = {
  id: 'volatile_price_day',
  description: '24h mild weather; Nord-Pool-like morning/evening price spikes',
  dtMinutes: DT,
  horizonHours: H_DAY,
  startTime: DAY_VOLATILE_START,
  rooms: cloneRooms(),
  weatherForecast: hourlyWeatherSeries(DAY_VOLATILE_START, H_DAY + 1, (h) => ({
    outdoorTempC: 1.5,
    solarIrradianceWm2: h >= 11 && h <= 14 ? 120 : 0,
    cloudCoverPercent: 72,
  })),
  priceForecast: hourlyPrices(DAY_VOLATILE_START, H_DAY, (h) => {
    if (h < 6) return 0.034;
    if (h < 9) return 0.29;
    if (h < 16) return 0.092;
    if (h < 20) return 0.31;
    return 0.036;
  }),
  tags: ['day', 'volatile-prices'],
};

/** Flat day-ahead price — quartile spread disabled in engine (no cheap/expensive flags). */
export const scenarioFlatPriceDay: BenchmarkScenario = {
  id: 'flat_price_day',
  description: '24h constant €/kWh (no quartile spread); mild weather',
  dtMinutes: DT,
  horizonHours: H_DAY,
  startTime: DAY_FLAT_START,
  rooms: cloneRooms(),
  weatherForecast: hourlyWeatherSeries(DAY_FLAT_START, H_DAY + 1, (h) => ({
    outdoorTempC: 0,
    solarIrradianceWm2: h >= 12 && h <= 14 ? 90 : 0,
    cloudCoverPercent: 80,
  })),
  priceForecast: hourlyPrices(DAY_FLAT_START, H_DAY, () => 0.095),
  tags: ['day', 'flat-prices'],
};

/** Default DHW tank for benchmark scenarios (≈200 L lumped, resistive element). */
export const BENCHMARK_DEFAULT_DHW_TANK: DhwTankConfig = {
  minTempC: 42,
  targetTempC: 50,
  maxTempC: 58,
  heatingPowerKW: 2,
  thermalMassKJperC: 840,
  coldWaterTempC: 10,
  standbyLossCPerHour: 0.45,
};

/** Same weather/prices as {@link scenarioVolatilePriceDay} plus DHW (naive thermostat vs price-aware heuristic). */
export const scenarioVolatilePriceDayWithDhw: BenchmarkScenario = {
  ...scenarioVolatilePriceDay,
  id: 'volatile_price_dhw_day',
  description:
    '24h mild weather; volatile prices; DHW tank with morning/evening draw (naive vs smart DHW)',
  dhw: {
    tank: BENCHMARK_DEFAULT_DHW_TANK,
    drawProfile: defaultBenchmarkDhwDrawProfile(),
    initialTempC: 48,
  },
  tags: [...(scenarioVolatilePriceDay.tags ?? []), 'dhw'],
};

/** Flat tariff (no quartile spread) + DHW — heuristic cannot price-shift; sanity baseline. */
export const scenarioFlatPriceDhwDay: BenchmarkScenario = {
  ...scenarioFlatPriceDay,
  id: 'flat_price_dhw_day',
  description: '24h flat €/kWh; mild weather; DHW with morning/evening draw',
  dhw: {
    tank: BENCHMARK_DEFAULT_DHW_TANK,
    drawProfile: defaultBenchmarkDhwDrawProfile(),
    initialTempC: 48,
  },
  tags: [...(scenarioFlatPriceDay.tags ?? []), 'dhw'],
};

/** Cheap nights / expensive day — strong incentive to preheat DHW off-peak. */
export const scenarioCheapNightDhwDay: BenchmarkScenario = {
  id: 'cheap_night_dhw_day',
  description:
    '24h mild weather; cheap 00–06 & 21–24h, expensive morning/evening peaks; DHW draw profile',
  dtMinutes: DT,
  horizonHours: H_DAY,
  startTime: DAY_CHEAP_NIGHT_START,
  rooms: cloneRooms(),
  weatherForecast: hourlyWeatherSeries(DAY_CHEAP_NIGHT_START, H_DAY + 1, (h) => ({
    outdoorTempC: 2,
    solarIrradianceWm2: h >= 11 && h <= 15 ? 140 : 0,
    cloudCoverPercent: 70,
  })),
  priceForecast: hourlyPrices(DAY_CHEAP_NIGHT_START, H_DAY, (h) => {
    const hod = h % 24;
    if (hod < 6 || hod >= 21) return 0.036;
    if (hod < 10) return 0.27;
    if (hod < 17) return 0.088;
    if (hod < 21) return 0.29;
    return 0.088;
  }),
  dhw: {
    tank: BENCHMARK_DEFAULT_DHW_TANK,
    drawProfile: defaultBenchmarkDhwDrawProfile(),
    initialTempC: 47,
  },
  tags: ['day', 'dhw', 'cheap-night'],
};

/** Cold winter week + same DHW attachment (draw windows repeat daily UTC). */
export const scenarioColdWeekWithDhw: BenchmarkScenario = {
  ...scenarioColdStableWeek,
  id: 'cold_week_with_dhw',
  description:
    'January cold week (~−14°C); diurnal DHW draws; volatile weekday prices + DHW',
  dhw: {
    tank: BENCHMARK_DEFAULT_DHW_TANK,
    drawProfile: defaultBenchmarkDhwDrawProfile(),
    initialTempC: 46,
  },
  tags: [...(scenarioColdStableWeek.tags ?? []), 'dhw'],
};

/** All registered benchmark scenarios (deterministic order). */
export const BENCHMARK_SCENARIOS: BenchmarkScenario[] = [
  scenarioColdStableWeek,
  scenarioMildWeek,
  scenarioSolarShoulderWeek,
  scenarioVolatilePriceDay,
  scenarioFlatPriceDay,
  scenarioVolatilePriceDayWithDhw,
  scenarioFlatPriceDhwDay,
  scenarioCheapNightDhwDay,
  scenarioColdWeekWithDhw,
];

export function loadBenchmarkScenarios(): BenchmarkScenario[] {
  return BENCHMARK_SCENARIOS;
}
