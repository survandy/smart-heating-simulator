import type { Room, OccupancySlot, WeatherPoint } from '@hc/shared';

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

/** Canonical 4-room geometry for benchmarks (aligned with `config/rooms.yaml`). */
export const BENCHMARK_BASE_ROOMS: Room[] = [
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

export function hourUtcFromStart(start: Date, hourOffset: number): Date {
  return new Date(start.getTime() + hourOffset * 3600_000);
}

/** `count` hourly points starting at `start`, last = start + (count-1)h. */
export function hourlyWeatherSeries(
  start: Date,
  count: number,
  hourValue: (hourIndex: number) => {
    outdoorTempC: number;
    solarIrradianceWm2: number;
    cloudCoverPercent: number;
  },
): WeatherPoint[] {
  const out: WeatherPoint[] = [];
  for (let h = 0; h < count; h++) {
    const v = hourValue(h);
    out.push({
      timestamp: hourUtcFromStart(start, h),
      outdoorTempC: v.outdoorTempC,
      windSpeedKph: 10,
      cloudCoverPercent: v.cloudCoverPercent,
      precipitationMm: 0,
      solarIrradianceWm2: v.solarIrradianceWm2,
    });
  }
  return out;
}
