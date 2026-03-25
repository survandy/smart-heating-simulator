import { describe, expect, it } from 'vitest';
import type { Room, RoomId } from '@hc/shared';
import {
  coastMinutesToMinTemp,
  estimateThermalBattery,
  mergeThermalBatteryIntoDiagnostics,
  ROOM_PASSIVE_CAP_OFFSET_C,
} from '../thermalBattery.js';

const BASE_ROOM: Omit<Room, 'id' | 'currentTempC' | 'targetTempC' | 'minTempC'> = {
  name: 'Test',
  zoneId: 'zone_day',
  floorAreaM2: 30,
  volumeM3: 75,
  thermalMassKJperC: 4500,
  uaCoefficient: 20,
  infiltrationACH: 0.4,
  windowAreaM2: 6,
  gValue: 0.6,
  occupancySchedule: [],
};

function room(
  id: RoomId,
  currentTempC: number,
  targetTempC: number,
  minTempC: number,
): Room {
  return {
    id,
    ...BASE_ROOM,
    name: id,
    currentTempC,
    targetTempC,
    minTempC,
  };
}

describe('estimateThermalBattery', () => {
  it('decreases coast estimates when outdoor temperature is colder, all else equal', () => {
    const rooms: Room[] = [room('living_room', 21, 21, 16)];
    const warmOut = estimateThermalBattery({ rooms, outdoorTempC: 8 });
    const coldOut = estimateThermalBattery({ rooms, outdoorTempC: -12 });
    expect(coldOut.estimatedCoastMinutes).toBeLessThan(warmOut.estimatedCoastMinutes);
    expect(coldOut.timeToLowerComfortBoundMinutes).toBeLessThan(warmOut.timeToLowerComfortBoundMinutes);
  });

  it('decreases coast time when room is closer to lower comfort bound', () => {
    const outdoor = -5;
    const high = estimateThermalBattery({
      rooms: [room('living_room', 21, 21, 16)],
      outdoorTempC: outdoor,
    });
    const low = estimateThermalBattery({
      rooms: [room('living_room', 17.5, 21, 16)],
      outdoorTempC: outdoor,
    });
    expect(low.timeToLowerComfortBoundMinutes).toBeLessThan(high.timeToLowerComfortBoundMinutes);
    expect(low.estimatedCoastMinutes).toBeLessThan(high.estimatedCoastMinutes);
  });

  it('decreases thermal headroom when room is closer to passive upper cap', () => {
    const target = 21;
    const upper = target + ROOM_PASSIVE_CAP_OFFSET_C;
    const lowRoom = estimateThermalBattery({
      rooms: [room('living_room', 20, target, 16)],
      outdoorTempC: 5,
    });
    const highRoom = estimateThermalBattery({
      rooms: [room('living_room', upper - 0.5, target, 16)],
      outdoorTempC: 5,
    });
    expect(highRoom.thermalHeadroomC).toBeLessThan(lowRoom.thermalHeadroomC);
    expect(highRoom.thermalHeadroomC).toBeCloseTo(0.5, 5);
  });

  it('is deterministic for identical inputs', () => {
    const rooms: Room[] = [
      room('living_room', 21, 21, 16),
      room('bedroom', 19, 18, 14),
    ];
    const a = estimateThermalBattery({ rooms, outdoorTempC: 2 });
    const b = estimateThermalBattery({ rooms, outdoorTempC: 2 });
    expect(a).toEqual(b);
  });

  it('mergeThermalBatteryIntoDiagnostics preserves prior fields', () => {
    const est = estimateThermalBattery({
      rooms: [room('living_room', 21, 21, 16)],
      outdoorTempC: 0,
    });
    const merged = mergeThermalBatteryIntoDiagnostics(
      { strategyName: 'PRE_HEAT', predictedCoastMinutes: 42 },
      est,
    );
    expect(merged.strategyName).toBe('PRE_HEAT');
    expect(merged.predictedCoastMinutes).toBe(42);
    expect(merged.estimatedCoastMinutes).toBe(est.estimatedCoastMinutes);
  });
});

describe('coastMinutesToMinTemp', () => {
  it('returns 0 when already at or below min', () => {
    const r = room('living_room', 16, 21, 16);
    expect(coastMinutesToMinTemp(r, -10)).toBe(0);
  });
});
