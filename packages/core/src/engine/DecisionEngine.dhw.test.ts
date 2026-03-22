import { describe, it, expect } from 'vitest';
import type { Room, HeatPumpState, WeatherPoint } from '@hc/shared';
import { DecisionEngine } from './DecisionEngine.js';
import type { EngineConfig } from './DecisionEngine.js';
import { ThermalModel } from './ThermalModel.js';

const NOW = new Date('2024-01-15T07:00:00.000Z');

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

function makeRoom(currentTempC: number, targetTempC = 20): Room {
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
    currentTempC,
    targetTempC,
    minTempC: 14,
    occupancySchedule: [],
  };
}

const FLAT_FORECAST: WeatherPoint[] = [
  {
    timestamp: NOW,
    outdoorTempC: -5,
    windSpeedKph: 5,
    cloudCoverPercent: 50,
    precipitationMm: 0,
    solarIrradianceWm2: 0,
  },
];

describe('DecisionEngine thermostat (Naive mirror)', () => {
  const thermalModel = new ThermalModel();
  const engine = new DecisionEngine(thermalModel, ENGINE_CONFIG);

  it('START when any room below target − comfortBand', () => {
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
    const frame = engine.evaluate([makeRoom(18.5)], pump, FLAT_FORECAST, NOW);
    expect(frame.action).toBe('START');
    expect(frame.reason).toBe('PREHEAT_REQUIRED');
  });

  it('STOP when pump running and all rooms ≥ target + comfortBand', () => {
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
    const frame = engine.evaluate([makeRoom(21.5)], pump, FLAT_FORECAST, NOW);
    expect(frame.action).toBe('STOP');
  });

  it('setLastDhwCycleEnd does not change thermostat (DHW lead time removed)', () => {
    engine.setLastDhwCycleEnd(new Date(NOW.getTime() - 4.5 * 3600_000));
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
    const frame = engine.evaluate([makeRoom(18)], pump, FLAT_FORECAST, NOW);
    expect(frame.action).toBe('START');
    expect(frame.explanation).not.toContain('DHW');
    expect(frame.leadTimeRequiredMinutes).toBe(0);
  });
});
