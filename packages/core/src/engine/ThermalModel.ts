import type { Room, RoomId, WeatherPoint } from '@hc/shared';
import { ROOM_PASSIVE_CAP_OFFSET_C } from '../thermal/thermalBattery.js';
import { weatherPointTimeMs } from '../time/simulationTime.js';
import { HeatPumpModel } from './HeatPumpModel.js';

export type SimulationTrajectory = {
  timePoints: Date[];
  roomTemps: Record<RoomId, number[]>;
  outdoorTemps: number[];
};

type SimulateParams = {
  rooms: Room[];
  pumpRunning: boolean;
  pumpOutputKW: number;
  forecast: WeatherPoint[];
  startTime: Date;
  horizonHours: number;
  dtMinutes?: number;
};

type LeadTimeParams = {
  rooms: Room[];
  pumpOutputKW: number;
  forecast: WeatherPoint[];
  /** Current simulation instant (replaces wall-clock “now” for lead-time checks). */
  referenceTime: Date;
  targetTime: Date;
  direction: 'heat_up' | 'cool_down';
};

const WATTS_PER_OCCUPANT = 80;
const MAX_LEAD_TIME_MINUTES = 180;
const LEAD_TIME_STEP_MINUTES = 15;
const HEAT_UP_COMFORT_MARGIN = 0.5;

export class ThermalModel {
  constructor(private readonly heatPump?: HeatPumpModel) {}

  stepRoom(
    room: Room,
    heatInputKW: number,
    outdoorTempC: number,
    solarIrradianceWm2: number,
    occupants: number,
    dtSeconds: number,
  ): number {
    const qHeat = heatInputKW * 1000 * dtSeconds;
    const qSolar = solarIrradianceWm2 * room.windowAreaM2 * room.gValue * dtSeconds;
    const qOcc = occupants * WATTS_PER_OCCUPANT * dtSeconds;
    const qLoss = room.uaCoefficient * (room.currentTempC - outdoorTempC) * dtSeconds;
    const deltaTemp = (qHeat + qSolar + qOcc - qLoss) / (room.thermalMassKJperC * 1000);
    const newTemp = room.currentTempC + deltaTemp;
    // Cap passive/solar drift: per-room ceiling = target + buffer (not fixed 28°C)
    const maxRoomTemp = room.targetTempC + ROOM_PASSIVE_CAP_OFFSET_C;
    return Math.min(newTemp, maxRoomTemp);
  }

  simulate(params: SimulateParams): SimulationTrajectory {
    const { rooms, pumpRunning, pumpOutputKW, forecast, startTime, horizonHours } = params;
    const dtMinutes = params.dtMinutes ?? 15;
    const dtSeconds = dtMinutes * 60;

    const totalSteps = Math.ceil((horizonHours * 60) / dtMinutes);

    const timePoints: Date[] = [];
    const outdoorTemps: number[] = [];
    const roomTemps: Record<RoomId, number[]> = {
      living_room: [],
      bathroom: [],
      bedroom: [],
      office: [],
    };

    const currentTemps: Record<RoomId, number> = {} as Record<RoomId, number>;
    for (const room of rooms) {
      currentTemps[room.id] = room.currentTempC;
    }

    for (let step = 0; step <= totalSteps; step++) {
      const stepMs = step * dtMinutes * 60 * 1000;
      const t = new Date(startTime.getTime() + stepMs);
      const outdoor = interpolateForecast(forecast, t);

      timePoints.push(t);
      outdoorTemps.push(outdoor.outdoorTempC);

      for (const room of rooms) {
        roomTemps[room.id].push(currentTemps[room.id]);
      }

      if (step < totalSteps) {
        const actualOutputKW = resolveOutputKW(
          this.heatPump,
          outdoor.outdoorTempC,
          t.getMonth(),
          pumpRunning,
          pumpOutputKW,
        );
        const totalArea = rooms.reduce((s, r) => s + r.floorAreaM2, 0);

        for (const room of rooms) {
          const heatInputKW = totalArea > 0
            ? actualOutputKW * (room.floorAreaM2 / totalArea)
            : 0;
          const mutatedRoom: Room = { ...room, currentTempC: currentTemps[room.id] };
          currentTemps[room.id] = this.stepRoom(
            mutatedRoom,
            heatInputKW,
            outdoor.outdoorTempC,
            outdoor.solarIrradianceWm2,
            0,
            dtSeconds,
          );
        }
      }
    }

    return { timePoints, roomTemps, outdoorTemps };
  }

  calcLeadTimeMinutes(params: LeadTimeParams): number {
    const { rooms, pumpOutputKW, forecast, referenceTime, targetTime } = params;
    const dtMinutes = LEAD_TIME_STEP_MINUTES;
    const dtSeconds = dtMinutes * 60;
    const totalArea = rooms.reduce((s, r) => s + r.floorAreaM2, 0);

    // STEP 1: all rooms already comfortable — no lead time needed
    const allComfortable = rooms.every((r) => r.currentTempC >= r.targetTempC - 1.0);
    if (allComfortable) {
      return 0;
    }

    // STEP 2: identify rooms that actually need heating
    const coldRooms = rooms.filter((r) => r.currentTempC < r.targetTempC - 0.5);
    if (coldRooms.length === 0) return 0;

    /** Run a forward simulation of `durationMinutes` starting from `simStart` and return final temps. */
    const simulate = (simStart: Date, durationMinutes: number): Record<string, number> => {
      const simTemps: Record<string, number> = {};
      for (const room of rooms) simTemps[room.id] = room.currentTempC;

      const steps = Math.max(0, Math.ceil(durationMinutes / dtMinutes));
      for (let step = 0; step < steps; step++) {
        const stepTime = new Date(simStart.getTime() + step * dtMinutes * 60_000);
        const weather = this.interpolateWeather(forecast, stepTime);
        for (const room of rooms) {
          const heatShare = totalArea > 0
            ? pumpOutputKW * (room.floorAreaM2 / totalArea)
            : 0;
          const deltaT = (
            heatShare * 1000 * dtSeconds
            + weather.solarIrradianceWm2 * room.windowAreaM2 * room.gValue * dtSeconds
            - room.uaCoefficient * (simTemps[room.id] - weather.outdoorTempC) * dtSeconds
          ) / (room.thermalMassKJperC * 1000);
          simTemps[room.id] += deltaT;
        }
      }
      return simTemps;
    };

    const reached = (simTemps: Record<string, number>) =>
      coldRooms.every((r) => simTemps[r.id] >= r.targetTempC - HEAT_UP_COMFORT_MARGIN);

    // STEP 3: check if starting at referenceTime (full time until target) is sufficient
    const minutesUntilTarget = (targetTime.getTime() - referenceTime.getTime()) / 60_000;
    if (minutesUntilTarget > 0) {
      const finalTemps = simulate(referenceTime, minutesUntilTarget);
      if (reached(finalTemps)) {
        return 0;
      }
    }

    // STEP 4: binary search — find minimum lead time so that heating from
    //         (targetTime - leadMinutes) with current temps reaches target
    let lo = 0;
    let hi = MAX_LEAD_TIME_MINUTES;

    while (hi - lo > dtMinutes) {
      const mid = Math.floor((lo + hi) / 2);
      const simStart = new Date(targetTime.getTime() - mid * 60_000);

      const finalTemps = simulate(simStart, mid);

      if (reached(finalTemps)) {
        hi = mid;
      } else {
        lo = mid;
      }
    }

    return hi;
  }

  private interpolateWeather(forecast: WeatherPoint[], time: Date): WeatherPoint {
    const DEFAULT: WeatherPoint = {
      timestamp: time,
      outdoorTempC: 5,
      windSpeedKph: 0,
      cloudCoverPercent: 100,
      precipitationMm: 0,
      solarIrradianceWm2: 0,
    };

    if (forecast.length === 0) return DEFAULT;

    const toMs = (p: WeatherPoint) => weatherPointTimeMs(p);
    const tMs = time.getTime();

    if (tMs <= toMs(forecast[0])) return { ...forecast[0] };

    const last = forecast[forecast.length - 1];
    if (tMs >= toMs(last)) return { ...last };

    let lo = 0;
    let hi = forecast.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >>> 1;
      if (toMs(forecast[mid]) <= tMs) lo = mid;
      else hi = mid;
    }

    const a = forecast[lo];
    const b = forecast[hi];
    const ratio = (tMs - toMs(a)) / (toMs(b) - toMs(a));

    return {
      timestamp: time,
      outdoorTempC: a.outdoorTempC + ratio * (b.outdoorTempC - a.outdoorTempC),
      windSpeedKph: a.windSpeedKph + ratio * (b.windSpeedKph - a.windSpeedKph),
      cloudCoverPercent: a.cloudCoverPercent + ratio * (b.cloudCoverPercent - a.cloudCoverPercent),
      precipitationMm: a.precipitationMm + ratio * (b.precipitationMm - a.precipitationMm),
      solarIrradianceWm2: a.solarIrradianceWm2 + ratio * (b.solarIrradianceWm2 - a.solarIrradianceWm2),
    };
  }

  willSolarMaintainComfort(
    rooms: Room[],
    forecast: WeatherPoint[],
    horizonHours: number,
    comfortBandC: number,
  ): boolean {
    if (forecast.length === 0) {
      return false;
    }

    const startTime = new Date(weatherPointTimeMs(forecast[0]));
    const trajectory = this.simulate({
      rooms,
      pumpRunning: false,
      pumpOutputKW: 0,
      forecast,
      startTime,
      horizonHours,
    });

    return rooms.every((room) =>
      trajectory.roomTemps[room.id].every(
        (temp) => temp >= room.targetTempC - comfortBandC,
      ),
    );
  }
}

function resolveOutputKW(
  heatPump: HeatPumpModel | undefined,
  outdoorTempC: number,
  month: number,
  running: boolean,
  fallbackOutputKW: number,
): number {
  if (!running) return 0;
  if (heatPump === undefined) return fallbackOutputKW;
  return heatPump.getCurrentState(outdoorTempC, month, running).outputKW;
}

function interpolateForecast(
  forecast: WeatherPoint[],
  t: Date,
): { outdoorTempC: number; solarIrradianceWm2: number } {
  if (forecast.length === 0) {
    return { outdoorTempC: 10, solarIrradianceWm2: 0 };
  }

  const tMs = t.getTime();

  if (tMs <= weatherPointTimeMs(forecast[0])) {
    return {
      outdoorTempC: forecast[0].outdoorTempC,
      solarIrradianceWm2: forecast[0].solarIrradianceWm2,
    };
  }

  const last = forecast[forecast.length - 1];
  if (tMs >= weatherPointTimeMs(last)) {
    return {
      outdoorTempC: last.outdoorTempC,
      solarIrradianceWm2: last.solarIrradianceWm2,
    };
  }

  let lo = 0;
  let hi = forecast.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (weatherPointTimeMs(forecast[mid]) <= tMs) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const a = forecast[lo];
  const b = forecast[hi];
  const aMs = weatherPointTimeMs(a);
  const bMs = weatherPointTimeMs(b);
  const ratio = (tMs - aMs) / (bMs - aMs);

  return {
    outdoorTempC: a.outdoorTempC + ratio * (b.outdoorTempC - a.outdoorTempC),
    solarIrradianceWm2:
      a.solarIrradianceWm2 + ratio * (b.solarIrradianceWm2 - a.solarIrradianceWm2),
  };
}
