import { describe, it, expect } from 'vitest';
import type { Room, WeatherPoint } from '@hc/shared';
import { ThermalModel } from './ThermalModel.js';
import { HeatPumpModel } from './HeatPumpModel.js';
import type { HeatPumpConfig } from './HeatPumpModel.js';

// Values copied verbatim from config/heat-pump.yaml (Bosch Compress 6000 LW)
const TEST_PUMP_CONFIG: HeatPumpConfig = {
  capacity: {
    nominalHeatingKW: 8.0,
    minHeatingKW: 2.5,
    maxHeatingKW: 9.2,
  },
  copTable: [
    {
      source: 0,
      points: [
        { flow: 35, cop: 3.8, outputKW: 7.2 },
        { flow: 45, cop: 2.9, outputKW: 7.8 },
        { flow: 55, cop: 2.2, outputKW: 8.0 },
      ],
    },
    {
      source: 5,
      points: [
        { flow: 35, cop: 4.5, outputKW: 8.0 },
        { flow: 45, cop: 3.4, outputKW: 8.4 },
        { flow: 55, cop: 2.6, outputKW: 8.6 },
      ],
    },
    {
      source: 10,
      points: [
        { flow: 35, cop: 5.1, outputKW: 8.8 },
        { flow: 45, cop: 3.9, outputKW: 9.0 },
        { flow: 55, cop: 3.0, outputKW: 9.2 },
      ],
    },
  ],
  weatherCompensation: [
    { outdoor: -20, flow: 55 },
    { outdoor: -10, flow: 50 },
    { outdoor:   0, flow: 45 },
    { outdoor:  10, flow: 38 },
    { outdoor:  15, flow: 35 },
    { outdoor:  20, flow: 30 },
  ],
  groundLoop: {
    estimatedSourceTempC: {
      jan: 2, feb: 1, mar: 2, apr: 4,  may: 7,  jun: 9,
      jul: 10, aug: 10, sep: 9, oct: 7, nov: 5, dec: 3,
    },
  },
  operatingLimits: {
    minRuntimeMinutes: 10,
    minOffTimeMinutes: 5,
  },
};

const testHeatPump = new HeatPumpModel(TEST_PUMP_CONFIG);
const model = new ThermalModel(testHeatPump);

function makeWeatherFlat(
  startTime: Date,
  durationHours: number,
  outdoorTempC: number,
  solarIrradianceWm2: number,
): WeatherPoint[] {
  const points: WeatherPoint[] = [];
  for (let h = 0; h <= Math.ceil(durationHours) + 1; h++) {
    points.push({
      timestamp: new Date(startTime.getTime() + h * 3600 * 1000),
      outdoorTempC,
      windSpeedKph: 0,
      cloudCoverPercent: 0,
      precipitationMm: 0,
      solarIrradianceWm2,
    });
  }
  return points;
}

function makeRoom(overrides: Partial<Room> & { id: Room['id'] }): Room {
  return {
    name: overrides.id,
    zoneId: 'zone_day',
    floorAreaM2: 10,
    volumeM3: 25,
    thermalMassKJperC: 1000,
    uaCoefficient: 20,
    infiltrationACH: 0.3,
    windowAreaM2: 0,
    gValue: 0,
    currentTempC: 20,
    targetTempC: 20,
    minTempC: 15,
    occupancySchedule: [],
    ...overrides,
  };
}

describe('ThermalModel', () => {
  it('bedroom heats from 14°C to 18°C within 90 minutes at -10°C outdoor', () => {
    // thermalMass=2800kJ/°C, UA=28W/°C → steady-state at 4kW = -10 + 4000/28 ≈ 133°C
    // 4 steps × 15min = 60min already reaches ~18.2°C; 6 steps (90min) comfortably exceeds 18°C
    const outdoorTempC = -10;
    const month = 0; // January — 2024-01-15
    const startTime = new Date('2024-01-15T06:00:00Z');
    const bedroom = makeRoom({
      id: 'bedroom',
      thermalMassKJperC: 2800,
      uaCoefficient: 28,
      windowAreaM2: 2,
      gValue: 0.6,
      currentTempC: 14,
      targetTempC: 18,
      minTempC: 14,
    });

    const { outputKW } = testHeatPump.getCurrentState(outdoorTempC, month, true);
    const forecast = makeWeatherFlat(startTime, 2, outdoorTempC, 0);

    const trajectory = model.simulate({
      rooms: [bedroom],
      pumpRunning: true,
      pumpOutputKW: outputKW,
      forecast,
      startTime,
      horizonHours: 1.5,
      dtMinutes: 15,
    });

    const temps = trajectory.roomTemps['bedroom'];
    const finalTemp = temps[temps.length - 1];

    expect(finalTemp).toBeGreaterThanOrEqual(18.0);
  });

  it('office cools passively from 20°C toward outdoor when pump is off', () => {
    const startTime = new Date('2024-01-15T00:00:00Z');
    const office = makeRoom({
      id: 'office',
      thermalMassKJperC: 1600,
      uaCoefficient: 22,
      windowAreaM2: 0,
      gValue: 0,
      currentTempC: 20,
      targetTempC: 20,
      minTempC: 15,
    });

    const forecast = makeWeatherFlat(startTime, 3, -5, 0);

    const trajectory = model.simulate({
      rooms: [office],
      pumpRunning: false,
      pumpOutputKW: 0,
      forecast,
      startTime,
      horizonHours: 2,
      dtMinutes: 15,
    });

    const temps = trajectory.roomTemps['office'];
    const finalTemp = temps[temps.length - 1];

    expect(finalTemp).toBeLessThan(20);
  });

  it('solar gain prevents temperature drop in living room on sunny day', () => {
    const startTime = new Date('2024-06-21T10:00:00Z');
    const livingRoom = makeRoom({
      id: 'living_room',
      thermalMassKJperC: 4200,
      uaCoefficient: 42,
      windowAreaM2: 6,
      gValue: 0.6,
      currentTempC: 21,
      targetTempC: 21,
      minTempC: 16,
    });

    const forecast = makeWeatherFlat(startTime, 2, 2, 400);

    const trajectory = model.simulate({
      rooms: [livingRoom],
      pumpRunning: false,
      pumpOutputKW: 0,
      forecast,
      startTime,
      horizonHours: 1,
      dtMinutes: 15,
    });

    const temps = trajectory.roomTemps['living_room'];
    const finalTemp = temps[temps.length - 1];

    expect(finalTemp).toBeGreaterThanOrEqual(20.5);
  });

  it('calcLeadTimeMinutes returns > 0 for cold night pre-heat (bedroom + bathroom)', () => {
    // Use bedroom + bathroom only: smaller thermal masses heat quickly.
    // Bathroom (800kJ/°C, UA=12): reaches 21.5°C in ~30min.
    // Bedroom  (2800kJ/°C, UA=28): reaches 17.5°C in ~50min.
    // Expected leadTime > 0 and <= 120.
    const outdoorTempC = -8;
    const month = 0; // January — 2024-01-15
    const targetTime = new Date('2024-01-15T07:00:00Z');
    /** Close to target so a forward sim to targetTime does not already satisfy comfort (binary search still needed). */
    const referenceTime = new Date(targetTime.getTime() - 15 * 60 * 1000);

    const { outputKW } = testHeatPump.getCurrentState(outdoorTempC, month, true);

    const rooms: Room[] = (
      ['bedroom', 'bathroom'] as const
    ).map((id) =>
      makeRoom({
        id,
        currentTempC: 15,
        targetTempC: id === 'bathroom' ? 22 : 18,
        minTempC: 14,
        thermalMassKJperC: id === 'bathroom' ? 800 : 2800,
        uaCoefficient: id === 'bathroom' ? 12 : 28,
      }),
    );

    const forecast = makeWeatherFlat(
      new Date(referenceTime.getTime() - 30 * 60 * 1000),
      4,
      outdoorTempC,
      0,
    );

    const leadTime = model.calcLeadTimeMinutes({
      rooms,
      pumpOutputKW: outputKW,
      forecast,
      referenceTime,
      targetTime,
      direction: 'heat_up',
    });

    expect(leadTime).toBeGreaterThan(0);
    expect(leadTime).toBeLessThanOrEqual(120);
  });
});
