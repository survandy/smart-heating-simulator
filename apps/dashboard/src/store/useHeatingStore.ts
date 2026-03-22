import { create } from 'zustand';
import type { SimulationSnapshot, DecisionFrame, Room, RoomId } from '@hc/shared';
import type { ComparisonReport } from '@hc/core';

const MAX_DECISIONS = 200;

type ConnectionStatus = 'connecting' | 'connected' | 'disconnected';

type HeatingState = {
  snapshot: SimulationSnapshot | null;
  decisions: DecisionFrame[];
  connectionStatus: ConnectionStatus;
  manualOverrideActive: boolean;
  lastComparison: ComparisonReport | null;
};

type HeatingActions = {
  setSnapshot: (s: SimulationSnapshot) => void;
  addDecision: (d: DecisionFrame) => void;
  setConnectionStatus: (s: ConnectionStatus) => void;
  setManualOverride: (active: boolean) => void;
  setComparison: (r: ComparisonReport) => void;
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

  // ── Actions ───────────────────────────────────────────────────────────────
  setSnapshot: (s) => set({ snapshot: s }),

  addDecision: (d) =>
    set((state) => {
      const next = [...state.decisions, d];
      return { decisions: next.length > MAX_DECISIONS ? next.slice(-MAX_DECISIONS) : next };
    }),

  setConnectionStatus: (s) => set({ connectionStatus: s }),

  setManualOverride: (active) => set({ manualOverrideActive: active }),

  setComparison: (r) => set({ lastComparison: r }),

  // ── Selectors ─────────────────────────────────────────────────────────────
  getRoomById: (id) => get().snapshot?.rooms.find((r) => r.id === id),

  getLatestDecision: () => {
    const { decisions } = get();
    return decisions[decisions.length - 1];
  },

  getPumpRuntime: () => get().snapshot?.heatPumpState.runtimeTodayMinutes ?? 0,
}));
