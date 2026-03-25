import type { PricePoint } from '@hc/forecast';
import type {
  DecisionAction,
  DecisionDiagnosticsPayload,
  DecisionReason,
  HeatPumpState,
  HeatingCommand,
  Room,
  RoomId,
  WeatherPoint,
} from '@hc/shared';
import type { ControlDecisionKind, ControlInsightTag } from './reasonCodes.js';

/** Strategy label aligned with {@link HeatingCommand}; exposed for dashboards and future MPC wrappers. */
export type ControlHeatingStrategy = HeatingCommand['strategy'];

/**
 * Snapshot passed into a control policy. Same shape can feed live simulation, replay comparison, or future MPC.
 */
export type ControlContext = {
  now: Date;
  rooms: Room[];
  pump: HeatPumpState;
  weatherForecast: WeatherPoint[];
  /** Hourly (or finer) prices when price-aware logic is used; omit for weather-only evaluation. */
  priceForecast?: PricePoint[];
  /**
   * Optional hints: occupancy mode, tariff ID, MPC horizon, etc. Legacy engines ignore this field.
   */
  strategyHints?: Record<string, unknown>;
};

/**
 * Normalized control output. Maps from {@link import('@hc/shared').DecisionFrame} and {@link HeatingCommand}.
 *
 * - `reason` — legacy {@link DecisionReason} for benchmark/snapshot compatibility.
 * - `decisionKind` / `insightTags` / `diagnostics` — structured observability for traces and UI.
 */
export type ControlDecision = {
  action: DecisionAction;
  reason: DecisionReason;
  explanation: string;
  /** Observability: primary outcome category (orthogonal to legacy `reason`). */
  decisionKind: ControlDecisionKind;
  /** Optional secondary context (price, solar, flow, forecast shape). */
  insightTags?: readonly ControlInsightTag[];
  /** Optional structured fields for analytics / MPC / dashboards. */
  diagnostics?: DecisionDiagnosticsPayload;
  targetFlowTempC?: number;
  strategy?: ControlHeatingStrategy;
  leadTimeRequiredMinutes?: number;
  predictedRoomTempsAtOccupancy?: Partial<Record<RoomId, number>>;
  forecastHorizonH?: number;
  energySavingEstimateKWh?: number;
  /** From {@link HeatingCommand.estimatedSavingVsNaive} when the source is forecast-aware control. */
  estimatedSavingVsNaive?: number;
  estimatedCOP?: number;
  roomTargets?: Partial<Record<RoomId, number>>;
  currentPriceEurKwh?: number;
  isPriceCheap?: boolean;
  isPriceExpensive?: boolean;
  /** ISO timestamp when the decision was framed (thermostat / decision-engine path only). */
  decisionTimestampIso?: string;
  /** Unstructured extension bucket for experiments. */
  metadata?: Record<string, unknown>;
};

/**
 * Pluggable heating policy: one `evaluate` entry point for heuristics, replay, and future optimizers.
 */
export interface HeatingControlPolicy {
  evaluate(context: ControlContext): ControlDecision;
}
