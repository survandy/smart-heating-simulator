import { create } from 'zustand';
import type { SimulationSnapshot, DecisionFrame, Room, RoomId } from '@hc/shared';
import type { BenchmarkEvaluationMetrics, ComparisonReport } from '@hc/core';

const MAX_DECISIONS = 200;

type ConnectionStatus = 'connecting' | 'connected' | 'disconnected';

export type ComparisonDemoMeta = {
  scenarioId: string;
  description: string;
  smartMode: 'heuristic' | 'mpc';
  hasDhw: boolean;
  tags?: string[];
  horizonHours: number;
  startTimeIso: string;
};

type HeatingState = {
  snapshot: SimulationSnapshot | null;
  decisions: DecisionFrame[];
  connectionStatus: ConnectionStatus;
  manualOverrideActive: boolean;
  lastComparison: ComparisonReport | null;
  /** Populated for benchmark demo runs only (split metrics for UI). */
  comparisonEvaluation: {
    naive: BenchmarkEvaluationMetrics;
    smart: BenchmarkEvaluationMetrics;
  } | null;
  comparisonDemo: ComparisonDemoMeta | null;
};

type HeatingActions = {
  setSnapshot: (s: SimulationSnapshot) => void;
  addDecision: (d: DecisionFrame) => void;
  setConnectionStatus: (s: ConnectionStatus) => void;
  setManualOverride: (active: boolean) => void;
  /** Live / historical API — clears benchmark demo context. */
  setComparison: (r: ComparisonReport) => void;
  setDemoComparison: (p: {
    report: ComparisonReport;
    evaluation: { naive: BenchmarkEvaluationMetrics; smart: BenchmarkEvaluationMetrics };
    demo: ComparisonDemoMeta;
  }) => void;
  clearDemoContext: () => void;
};

type HeatingSelectors = {
  getRoomById: (id: RoomId) => Room | undefined;
  getLatestDecision: () => DecisionFrame | undefined;
  getPumpRuntime: () => number;
};

type HeatingStore = HeatingState & HeatingActions & HeatingSelectors;

export const useHeatingStore = create<HeatingStore>()((set, get) => ({
  // ── State ─────────────────────────────────────────────────────────────────
  snapshot: null,
  decisions: [],
  connectionStatus: 'connecting',
  manualOverrideActive: false,
  lastComparison: null,
  comparisonEvaluation: null,
  comparisonDemo: null,

  // ── Actions ───────────────────────────────────────────────────────────────
  setSnapshot: (s) => set({ snapshot: s }),

  addDecision: (d) =>
    set((state) => {
      const next = [...state.decisions, d];
      return { decisions: next.length > MAX_DECISIONS ? next.slice(-MAX_DECISIONS) : next };
    }),

  setConnectionStatus: (s) => set({ connectionStatus: s }),

  setManualOverride: (active) => set({ manualOverrideActive: active }),

  setComparison: (r) =>
    set({
      lastComparison: r,
      comparisonEvaluation: null,
      comparisonDemo: null,
    }),

  setDemoComparison: (p) =>
    set({
      lastComparison: p.report,
      comparisonEvaluation: p.evaluation,
      comparisonDemo: p.demo,
    }),

  clearDemoContext: () =>
    set({
      lastComparison: null,
      comparisonEvaluation: null,
      comparisonDemo: null,
    }),

  // ── Selectors ─────────────────────────────────────────────────────────────
  getRoomById: (id) => get().snapshot?.rooms.find((r) => r.id === id),

  getLatestDecision: () => {
    const { decisions } = get();
    return decisions[decisions.length - 1];
  },

  getPumpRuntime: () => get().snapshot?.heatPumpState.runtimeTodayMinutes ?? 0,
}));
