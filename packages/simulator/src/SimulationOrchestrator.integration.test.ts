import { describe, it, expect, vi } from 'vitest';
import type { Room, HeatPumpState, WeatherPoint } from '@hc/shared';
import type { ForecastService } from '@hc/forecast';
import type { EngineConfig, HeatPumpConfig, HeatingControlPolicy } from '@hc/core';
import { SimulationOrchestrator } from './SimulationOrchestrator.js';
import type { OrchestratorConfig } from './SimulationOrchestrator.js';

const WEATHER: WeatherPoint = {
  timestamp: new Date('2024-06-01T12:00:00.000Z'),
  outdoorTempC: 10,
  windSpeedKph: 5,
  cloudCoverPercent: 40,
  precipitationMm: 0,
  solarIrradianceWm2: 100,
};

const HEAT_PUMP_CONFIG: HeatPumpConfig = {
  capacity: {
    nominalHeatingKW: 4.8,
    minHeatingKW: 4.8,
    maxHeatingKW: 4.8,
  },
  copTable: [
    {
      source: 0,
      points: [
        { flow: 35, cop: 4.2, outputKW: 4.8 },
        { flow: 45, cop: 3.3, outputKW: 4.5 },
      ],
    },
  ],
  weatherCompensation: [
    { outdoor: -5, flow: 35 },
    { outdoor: 10, flow: 29 },
    { outdoor: 18, flow: 25 },
  ],
  groundLoop: {
    estimatedSourceTempC: {
      jan: 0,
      feb: 0,
      mar: 0,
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
  operatingLimits: {
    minRuntimeMinutes: 10,
    minOffTimeMinutes: 5,
    minEconomicCOP: 2.0,
  },
};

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

function makeRoom(currentTempC: number): Room {
  return {
    id: 'living_room',
    name: 'Living',
    zoneId: 'zone_day',
    floorAreaM2: 20,
    volumeM3: 50,
    thermalMassKJperC: 3000,
    uaCoefficient: 30,
    infiltrationACH: 0.3,
    windowAreaM2: 4,
    gValue: 0.6,
    currentTempC,
    targetTempC: 21,
    minTempC: 16,
    occupancySchedule: [],
  };
}

function stubForecastService(): ForecastService {
  return {
    async getCurrent() {
      return WEATHER;
    },
    async getForecast() {
      return [WEATHER];
    },
    getProviderName() {
      return 'stub';
    },
  } as unknown as ForecastService;
}

describe('SimulationOrchestrator HeatingControlPolicy', () => {
  it('applies START then STOP from an injected policy over successive ticks', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    let tickCount = 0;
    const policy: HeatingControlPolicy = {
      evaluate() {
        tickCount++;
        if (tickCount === 1) {
          return {
            action: 'START',
            reason: 'PREHEAT_REQUIRED',
            explanation: 'injected start',
            decisionKind: 'COMFORT_RECOVERY',
          };
        }
        return {
          action: 'STOP',
          reason: 'ALL_COMFORTABLE',
          explanation: 'injected stop',
          decisionKind: 'NO_HEAT_DEMAND',
        };
      },
    };

    const pump: HeatPumpState = {
      running: false,
      outputKW: 0,
      currentCOP: 0,
      outdoorTempC: 0,
      runtimeTodayMinutes: 0,
      cycleCount: 0,
      lastStartedAt: null,
      lastStoppedAt: new Date('2024-06-01T10:00:00.000Z'),
    };

    const config: OrchestratorConfig = {
      engineConfig: ENGINE_CONFIG,
      heatPumpConfig: HEAT_PUMP_CONFIG,
      pumpOutputKW: 4.8,
      tickIntervalMs: 60_000,
      forecastRefreshMinutes: 10_000,
      initialSimTime: new Date('2024-06-01T12:00:00.000Z'),
    };

    const orchestrator = new SimulationOrchestrator(
      stubForecastService(),
      config,
      [makeRoom(21)],
      pump,
      policy,
    );

    await orchestrator.tick();
    expect(orchestrator.getLastSnapshot()?.simTime.toISOString()).toBe('2024-06-01T12:00:00.000Z');
    expect(orchestrator.getLastSnapshot()?.heatPumpState.running).toBe(true);
    expect(orchestrator.getLastSnapshot()?.lastDecision?.action).toBe('START');

    await orchestrator.tick();
    expect(orchestrator.getLastSnapshot()?.simTime.toISOString()).toBe('2024-06-01T12:15:00.000Z');
    expect(orchestrator.getLastSnapshot()?.heatPumpState.running).toBe(false);
    expect(orchestrator.getLastSnapshot()?.lastDecision?.action).toBe('STOP');
  });

  it('default live policy matches DecisionEngine-style START for a cold room', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const pump: HeatPumpState = {
      running: false,
      outputKW: 0,
      currentCOP: 0,
      outdoorTempC: 0,
      runtimeTodayMinutes: 0,
      cycleCount: 0,
      lastStartedAt: null,
      lastStoppedAt: null,
    };

    const config: OrchestratorConfig = {
      engineConfig: ENGINE_CONFIG,
      heatPumpConfig: HEAT_PUMP_CONFIG,
      pumpOutputKW: 4.8,
      tickIntervalMs: 60_000,
      forecastRefreshMinutes: 10_000,
      initialSimTime: new Date('2024-06-01T12:00:00.000Z'),
    };

    const orchestrator = new SimulationOrchestrator(
      stubForecastService(),
      config,
      [makeRoom(18.5)],
      pump,
    );

    await orchestrator.tick();
    const snap = orchestrator.getLastSnapshot();
    expect(snap?.lastDecision?.action).toBe('START');
    expect(snap?.lastDecision?.reason).toBe('PREHEAT_REQUIRED');
    expect(snap?.heatPumpState.running).toBe(true);
  });
});
