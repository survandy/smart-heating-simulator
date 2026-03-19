import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Room, HeatPumpState, WeatherPoint } from '@hc/shared';
import { DecisionEngine } from './DecisionEngine.js';
import type { EngineConfig } from './DecisionEngine.js';
import { ThermalModel } from './ThermalModel.js';
import type { SimulationTrajectory } from './ThermalModel.js';

// Fixed reference time: Monday 2024-01-15 07:00 UTC
const NOW = new Date('2024-01-15T07:00:00.000Z');

// Engine config matching the DHW scenario from comments in the spec
const DHW_ENGINE_CONFIG: EngineConfig = {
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

function makeMockThermalModel(leadTimeMinutes = 30): ThermalModel {
  const trajectory: SimulationTrajectory = {
    timePoints: [NOW],
    roomTemps: { living_room: [15], bathroom: [15], bedroom: [15], office: [15] },
    outdoorTemps: [-5],
  };
  return {
    simulate: vi.fn().mockReturnValue(trajectory),
    calcLeadTimeMinutes: vi.fn().mockReturnValue(leadTimeMinutes),
    willSolarMaintainComfort: vi.fn().mockReturnValue(false),
    stepRoom: vi.fn().mockReturnValue(15),
  } as unknown as ThermalModel;
}

// Room is cold (needs heating) with occupancy slot at a configurable hour:minute
function makeRoom(occupancyHH: number, occupancyMM: number): Room {
  return {
    id: 'bedroom',
    name: 'Bedroom',
    zoneId: 'zone_night',
    floorAreaM2: 16,
    volumeM3: 40,
    thermalMassKJperC: 2800,
    uaCoefficient: 28,
    infiltrationACH: 0.3,
    windowAreaM2: 2.0,
    gValue: 0.6,
    currentTempC: 15,    // below targetTempC - comfortBandC → not comfortable
    targetTempC: 20,
    minTempC: 14,
    occupancySchedule: [{
      daysOfWeek: [1], // Monday (2024-01-15 is a Monday)
      startHH: occupancyHH,
      startMM: occupancyMM,
      endHH: occupancyHH + 2,
      endMM: occupancyMM,
      isOvernight: false,
    }],
  };
}

const FLAT_FORECAST: WeatherPoint[] = Array.from({ length: 12 }, (_, h) => ({
  timestamp: new Date(NOW.getTime() + h * 3600_000),
  outdoorTempC: -5,
  windSpeedKph: 5,
  cloudCoverPercent: 50,
  precipitationMm: 0,
  solarIrradianceWm2: 0,
}));

const STOPPED_PUMP: HeatPumpState = {
  running: false,
  outputKW: 4.8,
  currentCOP: 0,
  outdoorTempC: -5,
  runtimeTodayMinutes: 0,
  cycleCount: 0,
  lastStartedAt: null,
  lastStoppedAt: null,
};

function createEngineWithDhwConfig(leadTimeMinutes = 30): DecisionEngine {
  return new DecisionEngine(makeMockThermalModel(leadTimeMinutes), DHW_ENGINE_CONFIG);
}

describe('DHW cycle overlap detection', () => {
  it('no adjustment when lastDhwCycleEndAt is null', () => {
    // setLastDhwCycleEnd never called → lastDhwCycleEndAt = null → no DHW cycle estimated
    // occupancy at 07:45 (45 min away), leadTime=30, safetyMargin=15 → total=45 ≥ 45 → START
    const engine = createEngineWithDhwConfig(30);
    const rooms = [makeRoom(7, 45)];

    const frame = engine.evaluate(rooms, STOPPED_PUMP, FLAT_FORECAST, NOW);

    expect(frame.action).toBe('START');
    expect(frame.explanation).not.toContain('DHW');
    // leadTimeRequiredMinutes = adjustedMinutes = raw (no DHW buffer added)
    expect(frame.leadTimeRequiredMinutes).toBe(30);
  });

  it('adds 45 min buffer when DHW cycle overlaps pre-heat window', () => {
    // lastEnd = NOW - 4.5h → nextStart = NOW - 4.5h + 5h = NOW + 0.5h (30 min)
    // nextEnd  = NOW + 30min + 45min = NOW + 75min
    // preHeatWindow = [NOW, NOW+90min]
    // overlap: nextStart(30min) < preHeatEnd(90min) ✓  nextEnd(75min) > preHeatStart ✓
    // adjusted = 30 + 45 = 75; total = 75 + 15 = 90 ≥ 90 → START
    const engine = createEngineWithDhwConfig(30);
    engine.setLastDhwCycleEnd(new Date(NOW.getTime() - 4.5 * 3600_000));
    const rooms = [makeRoom(8, 30)]; // occupancy at 08:30 = NOW + 90 min

    const frame = engine.evaluate(rooms, STOPPED_PUMP, FLAT_FORECAST, NOW);

    expect(frame.action).toBe('START');
    expect(frame.explanation).toContain('DHW priority overlap');
    // leadTimeRequiredMinutes = adjustedMinutes = 30 (raw) + 45 (DHW) = 75
    expect(frame.leadTimeRequiredMinutes).toBe(75);
  });

  it('no adjustment when DHW cycle is outside the lookahead window', () => {
    // lastEnd = NOW - 1h → nextStart = NOW - 1h + 5h = NOW + 4h
    // 4h > dhwLookaheadHours (3h) → estimateNextDhwCycle returns null → no overlap
    // calcLeadTimeMinutes=20, safetyMargin=15, total=35; occupancy at 08:00 (60min away)
    // 35 ≥ 60? No → HOLD
    const engine = createEngineWithDhwConfig(20);
    engine.setLastDhwCycleEnd(new Date(NOW.getTime() - 1 * 3600_000));
    const rooms = [makeRoom(8, 0)]; // occupancy at 08:00 = NOW + 60 min

    const frame = engine.evaluate(rooms, STOPPED_PUMP, FLAT_FORECAST, NOW);

    expect(frame.explanation).not.toContain('DHW');
  });

  it('still starts pump when DHW overlap makes total lead time exceed occupancy window', () => {
    // lastEnd = NOW - 4.8h → nextStart = NOW - 4.8h + 5h = NOW + 0.2h (12 min)
    // nextEnd  = NOW + 12min + 45min = NOW + 57min
    // preHeatWindow = [NOW, NOW+40min]
    // overlap: nextStart(12min) < preHeatEnd(40min) ✓  nextEnd(57min) > preHeatStart ✓
    // adjusted = 30 + 45 = 75; total = 75 + 15 = 90 ≥ 40 (occupancy) → START
    // "better late than never" — still start, engine cannot go back in time
    const engine = createEngineWithDhwConfig(30);
    engine.setLastDhwCycleEnd(new Date(NOW.getTime() - 4.8 * 3600_000));
    const rooms = [makeRoom(7, 40)]; // occupancy at 07:40 = NOW + 40 min

    const frame = engine.evaluate(rooms, STOPPED_PUMP, FLAT_FORECAST, NOW);

    expect(frame.action).toBe('START');
    expect(frame.explanation).toContain('DHW priority overlap');
    // leadTimeRequiredMinutes reflects the +45min DHW adjustment
    expect(frame.leadTimeRequiredMinutes).toBe(75);
  });
});
