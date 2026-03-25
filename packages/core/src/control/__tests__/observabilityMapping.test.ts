import { describe, it, expect } from 'vitest';
import type { DecisionFrame, HeatPumpState, HeatingCommand } from '@hc/shared';
import { createDecisionEnginePolicy } from '../adapters/decisionEnginePolicy.js';
import type { ControlContext } from '../types.js';
import { heatingCommandToControlDecision } from '../mappers/heatingCommand.js';
import { DecisionEngine } from '../../engine/DecisionEngine.js';
import type { EngineConfig } from '../../engine/DecisionEngine.js';
import { ThermalModel } from '../../engine/ThermalModel.js';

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

describe('observability mapping preserves legacy reason + action', () => {
  it('DecisionEngine adapter: START keeps PREHEAT_REQUIRED and sets COMFORT_RECOVERY kind', () => {
    const thermalModel = new ThermalModel();
    const engine = new DecisionEngine(thermalModel, ENGINE_CONFIG);
    const policy = createDecisionEnginePolicy(engine);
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
    const rooms = [
      {
        id: 'bedroom' as const,
        name: 'B',
        zoneId: 'zone_night',
        floorAreaM2: 16,
        volumeM3: 40,
        thermalMassKJperC: 2800,
        uaCoefficient: 28,
        infiltrationACH: 0.3,
        windowAreaM2: 2,
        gValue: 0.6,
        currentTempC: 18.5,
        targetTempC: 20,
        minTempC: 14,
        occupancySchedule: [],
      },
    ];
    const forecast = [
      {
        timestamp: NOW,
        outdoorTempC: -5,
        windSpeedKph: 5,
        cloudCoverPercent: 50,
        precipitationMm: 0,
        solarIrradianceWm2: 0,
      },
    ];
    const ctx: ControlContext = { now: NOW, rooms, pump, weatherForecast: forecast };
    const d = policy.evaluate(ctx);
    expect(d.action).toBe('START');
    expect(d.reason).toBe('PREHEAT_REQUIRED');
    expect(d.decisionKind).toBe('COMFORT_RECOVERY');
    expect(d.diagnostics?.forecastWindowHours).toBe(6);
  });

  it('DecisionEngine adapter: compressor HOLD maps to COMPRESSOR_MIN_ON', () => {
    const thermalModel = new ThermalModel();
    const engine = new DecisionEngine(thermalModel, ENGINE_CONFIG);
    const policy = createDecisionEnginePolicy(engine);
    const pump: HeatPumpState = {
      running: true,
      outputKW: 4,
      currentCOP: 4,
      outdoorTempC: -5,
      runtimeTodayMinutes: 2,
      cycleCount: 1,
      lastStartedAt: new Date(NOW.getTime() - 2 * 60_000),
      lastStoppedAt: null,
    };
    const rooms = [
      {
        id: 'bedroom' as const,
        name: 'B',
        zoneId: 'zone_night',
        floorAreaM2: 16,
        volumeM3: 40,
        thermalMassKJperC: 2800,
        uaCoefficient: 28,
        infiltrationACH: 0.3,
        windowAreaM2: 2,
        gValue: 0.6,
        currentTempC: 18,
        targetTempC: 20,
        minTempC: 14,
        occupancySchedule: [],
      },
    ];
    const forecast = [
      {
        timestamp: NOW,
        outdoorTempC: -5,
        windSpeedKph: 5,
        cloudCoverPercent: 50,
        precipitationMm: 0,
        solarIrradianceWm2: 0,
      },
    ];
    const d = policy.evaluate({ now: NOW, rooms, pump, weatherForecast: forecast });
    expect(d.reason).toBe('COMPRESSOR_PROTECTION');
    expect(d.decisionKind).toBe('COMPRESSOR_MIN_ON');
    expect(d.diagnostics?.compressorProtectionActive).toBe(true);
  });
});

describe('HeatingCommand observability diagnostics', () => {
  it('propagates price band, flow, and strategy on mapped decision', () => {
    const cmd: HeatingCommand = {
      action: 'HOLD',
      flowTempC: 32,
      roomTargets: {},
      reason: 'ALL_COMFORTABLE',
      explanation: 'test',
      strategy: 'STABLE_COLD',
      forecastHorizonH: 24,
      estimatedCOP: 4,
      estimatedSavingVsNaive: 10,
      currentPriceEurKwh: 0.12,
      isPriceCheap: false,
      isPriceExpensive: true,
      thermalBatteryControlMeta: {
        minutesToNextCheapWindow: 90,
        estimatedCoastMinutes: 8000,
        timeToLowerComfortBoundMinutes: 400,
        thermalHeadroomC: 3,
        safePreheatMarginC: 3,
        thermalStorageLevelNormalized: 0.55,
        priceDeferWideningApplied: true,
        priceCheapAggressionApplied: false,
        solarCoastFlowSuppressed: false,
        thermalCoastDeferBlocked: false,
      },
    };
    const pump: HeatPumpState = {
      running: true,
      outputKW: 3,
      currentCOP: 4,
      outdoorTempC: 0,
      runtimeTodayMinutes: 60,
      cycleCount: 2,
      lastStartedAt: new Date(NOW.getTime() - 30 * 60_000),
      lastStoppedAt: null,
    };
    const d = heatingCommandToControlDecision(cmd, { pump, now: NOW });
    expect(d.diagnostics?.requestedFlowTempC).toBe(32);
    expect(d.diagnostics?.strategyName).toBe('STABLE_COLD');
    expect(d.diagnostics?.forecastWindowHours).toBe(24);
    expect(d.diagnostics?.priceBand).toBe('EXPENSIVE');
    expect(d.diagnostics?.currentPriceEurKwh).toBe(0.12);
    expect(d.insightTags).toContain('FLOW_TEMP_ADJUSTED');
    expect(d.decisionKind).toBe('PRICE_DEFER');
  });
});

describe('controlDecisionToDecisionFrame strips observability (API compat)', () => {
  it('round-trip fields used by DecisionFrame only', async () => {
    const { controlDecisionToDecisionFrame } = await import('../mappers/controlDecisionToDecisionFrame.js');
    const frame: DecisionFrame = {
      timestamp: NOW,
      action: 'HOLD',
      reason: 'ALL_COMFORTABLE',
      explanation: 'x',
      forecastHorizonH: 6,
      predictedRoomTempsAtOccupancy: {},
      leadTimeRequiredMinutes: 0,
      energySavingEstimateKWh: 0,
    };
    const { decisionFrameToControlDecision } = await import('../mappers/decisionFrame.js');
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
    const cd = decisionFrameToControlDecision(frame, { pump, now: NOW });
    const back = controlDecisionToDecisionFrame(cd, NOW);
    expect(back.action).toBe(frame.action);
    expect(back.reason).toBe(frame.reason);
    expect(back.explanation).toBe(frame.explanation);
    expect(back.forecastHorizonH).toBe(frame.forecastHorizonH);
  });
});
