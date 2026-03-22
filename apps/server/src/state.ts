import type { DecisionFrame, HeatPumpState } from '@hc/shared';
import type { ComparisonEngine } from '@hc/core';
import type { SimulationOrchestrator } from '@hc/simulator';
import type { ForecastService } from '@hc/forecast';

// ── Shared server state ─────────────────────────────────────────────────────
// Initialised once by index.ts before any request is served.

export const MAX_DECISION_LOG = 500;

export const decisionLog: DecisionFrame[] = [];

export const overrideState = {
  active: false,
  expiresAt: null as Date | null,
  timer: null as ReturnType<typeof setTimeout> | null,
};

let _orchestrator: SimulationOrchestrator | null = null;

export function initOrchestrator(o: SimulationOrchestrator): void {
  _orchestrator = o;
}

export function getOrchestrator(): SimulationOrchestrator {
  if (_orchestrator === null) throw new Error('Orchestrator not initialised');
  return _orchestrator;
}

export function pushDecision(frame: DecisionFrame): void {
  decisionLog.push(frame);
  if (decisionLog.length > MAX_DECISION_LOG) decisionLog.shift();
}

export function setOverride(action: 'START' | 'STOP', durationMs: number): Date {
  if (overrideState.timer !== null) clearTimeout(overrideState.timer);

  const orchestrator = getOrchestrator();
  const snapshot = orchestrator.getLastSnapshot();
  if (snapshot) {
    const next: HeatPumpState = {
      ...snapshot.heatPumpState,
      running: action === 'START',
      ...(action === 'START'
        ? { lastStartedAt: new Date(), cycleCount: snapshot.heatPumpState.cycleCount + 1 }
        : { lastStoppedAt: new Date() }),
    };
    orchestrator.updatePumpState(next);
  }

  overrideState.active = true;
  overrideState.expiresAt = new Date(Date.now() + durationMs);
  overrideState.timer = setTimeout(() => {
    overrideState.active = false;
    overrideState.expiresAt = null;
    overrideState.timer = null;
    console.log('[server] Manual override expired, returning to auto');
  }, durationMs);

  return overrideState.expiresAt;
}

export function clearOverride(): void {
  if (overrideState.timer !== null) {
    clearTimeout(overrideState.timer);
    overrideState.timer = null;
  }
  overrideState.active = false;
  overrideState.expiresAt = null;
}

// ── Comparison / broadcast singletons ────────────────────────────────────────

let _comparisonEngine: ComparisonEngine | null = null;
let _forecastServiceForComparison: ForecastService | null = null;
let _broadcastFn: ((msg: unknown) => void) | null = null;

export function initComparison(
  engine: ComparisonEngine,
  forecastSvc: ForecastService,
): void {
  _comparisonEngine = engine;
  _forecastServiceForComparison = forecastSvc;
}

export function getComparisonEngine(): ComparisonEngine {
  if (!_comparisonEngine) throw new Error('ComparisonEngine not initialised');
  return _comparisonEngine;
}

export function getForecastService(): ForecastService {
  if (!_forecastServiceForComparison) throw new Error('ForecastService not initialised');
  return _forecastServiceForComparison;
}

export function initBroadcast(fn: (msg: unknown) => void): void {
  _broadcastFn = fn;
}

export function getBroadcast(): ((msg: unknown) => void) | null {
  return _broadcastFn;
}
