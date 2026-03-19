import type { Room, RoomId, WeatherPoint } from '@hc/shared';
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
  targetTime: Date;
  direction: 'heat_up' | 'cool_down';
};

const WATTS_PER_OCCUPANT = 80;
const MAX_LEAD_TIME_MINUTES = 180;
const LEAD_TIME_STEP_MINUTES = 5;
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
    return room.currentTempC + deltaTemp;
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
        const heatPerRoomKW = rooms.length > 0 ? actualOutputKW / rooms.length : 0;

        for (const room of rooms) {
          const mutatedRoom: Room = { ...room, currentTempC: currentTemps[room.id] };
          currentTemps[room.id] = this.stepRoom(
            mutatedRoom,
            heatPerRoomKW,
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
    const { rooms, pumpOutputKW, forecast, targetTime, direction } = params;

    if (direction === 'cool_down') {
      return 0;
    }

    for (
      let leadMinutes = 0;
      leadMinutes <= MAX_LEAD_TIME_MINUTES;
      leadMinutes += LEAD_TIME_STEP_MINUTES
    ) {
      const startTime = new Date(targetTime.getTime() - leadMinutes * 60 * 1000);
      const horizonHours = leadMinutes / 60;

      const trajectory = this.simulate({
        rooms,
        pumpRunning: true,
        pumpOutputKW,
        forecast,
        startTime,
        horizonHours,
      });

      const lastIndex = trajectory.timePoints.length - 1;
      const allComfortable = rooms.every((room) => {
        const finalTemp = trajectory.roomTemps[room.id][lastIndex];
        return finalTemp >= room.targetTempC - HEAT_UP_COMFORT_MARGIN;
      });

      if (allComfortable) {
        return leadMinutes;
      }
    }

    return MAX_LEAD_TIME_MINUTES;
  }

  willSolarMaintainComfort(
    rooms: Room[],
    forecast: WeatherPoint[],
    horizonHours: number,
  ): boolean {
    if (forecast.length === 0) {
      return false;
    }

    const startTime = forecast[0].timestamp;
    const trajectory = this.simulate({
      rooms,
      pumpRunning: false,
      pumpOutputKW: 0,
      forecast,
      startTime,
      horizonHours,
    });

    return rooms.every((room) =>
      trajectory.roomTemps[room.id].every((temp) => temp >= room.minTempC),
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

  if (tMs <= forecast[0].timestamp.getTime()) {
    return {
      outdoorTempC: forecast[0].outdoorTempC,
      solarIrradianceWm2: forecast[0].solarIrradianceWm2,
    };
  }

  const last = forecast[forecast.length - 1];
  if (tMs >= last.timestamp.getTime()) {
    return {
      outdoorTempC: last.outdoorTempC,
      solarIrradianceWm2: last.solarIrradianceWm2,
    };
  }

  let lo = 0;
  let hi = forecast.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (forecast[mid].timestamp.getTime() <= tMs) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const a = forecast[lo];
  const b = forecast[hi];
  const ratio =
    (tMs - a.timestamp.getTime()) / (b.timestamp.getTime() - a.timestamp.getTime());

  return {
    outdoorTempC: a.outdoorTempC + ratio * (b.outdoorTempC - a.outdoorTempC),
    solarIrradianceWm2:
      a.solarIrradianceWm2 + ratio * (b.solarIrradianceWm2 - a.solarIrradianceWm2),
  };
}
