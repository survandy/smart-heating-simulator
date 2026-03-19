import type { DecisionFrame, HeatPumpState } from '@hc/shared';
import type { SimulationOrchestrator } from '@hc/simulator';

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
