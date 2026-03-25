import type { PricePoint } from '@hc/forecast';
import type { Room, WeatherPoint } from '@hc/shared';
import type { HeatingConfig } from '../engine/ForecastAwareController.js';
import type { DhwScenarioAttachment } from '../dhw/types.js';

/** Schema version written into JSON artifacts for golden / regression tooling. */
export const BENCHMARK_SCHEMA_VERSION = '1.0.0' as const;

/** Data-driven deterministic scenario for benchmark runs (no controller logic). */
export type BenchmarkScenario = {
  id: string;
  description: string;
  /** Simulation interval (minutes per step), e.g. 15. */
  dtMinutes: number;
  horizonHours: number;
  startTime: Date;
  /** Initial room state — cloned before each run. */
  rooms: Room[];
  weatherForecast: WeatherPoint[];
  priceForecast: PricePoint[];
  /** Merged into default benchmark {@link HeatingConfig} for ForecastAwareController only. */
  configOverrides?: Partial<HeatingConfig>;
  /** Optional domestic hot water layer (parallel naive vs price-aware DHW on each track). */
  dhw?: DhwScenarioAttachment;
  tags?: string[];
  notes?: string;
};

/** Policy / controller label attached to metrics rows. */
export type BenchmarkPolicyLabel = 'naive' | 'smart';

/**
 * Normalized metrics for one controller run — stable JSON shape for regression tracking.
 * Monetary and energy values follow {@link ComparisonSimTrackResult} semantics.
 */
export type BenchmarkEvaluationMetrics = {
  schemaVersion: typeof BENCHMARK_SCHEMA_VERSION;
  scenarioId: string;
  policyLabel: BenchmarkPolicyLabel;
  totalCostEur: number;
  energyConsumedKWh: number;
  energyProducedKWh: number;
  runtimeMinutes: number;
  cycleCount: number;
  avgCOP: number;
  avgFlowTempC: number;
  comfortViolationMinutes: number;
  degreeHoursBelowTarget: number;
  maxUndershootC: number;
  maxOvershootC: number;
  /** Share of electrical kWh while hourly price was in expensive quartile (time-weighted). */
  expensiveHourConsumptionKWh: number;
  /** Share of electrical kWh while hourly price was in cheap quartile (time-weighted). */
  cheapHourConsumptionKWh: number;
  avgPaidPriceEurKWh: number;
  /** Set when scenario includes {@link BenchmarkScenario.dhw}. */
  dhwComfortViolationMinutes?: number;
  dhwHeatingRuntimeMinutes?: number;
  dhwEnergyConsumedKWh?: number;
  dhwHeatingExpensiveHourKWh?: number;
  dhwTempEndC?: number;
  /** DHW electricity cost only (€), same basis as {@link ComparisonSimTrackResult.dhwTotalCostEur}. */
  dhwTotalCostEur?: number;
  dhwDeferredDueToCheapWindowCount?: number;
  dhwForcedDueToLowReserveCount?: number;
};

/** One scenario result file: both policies + minimal scenario metadata. */
export type BenchmarkScenarioResultFile = {
  schemaVersion: typeof BENCHMARK_SCHEMA_VERSION;
  scenarioId: string;
  description: string;
  horizonHours: number;
  dtMinutes: number;
  startTimeIso: string;
  tags?: string[];
  metrics: {
    naive: BenchmarkEvaluationMetrics;
    smart: BenchmarkEvaluationMetrics;
  };
};

/** Root index written after a full benchmark sweep. */
export type BenchmarkRunIndex = {
  schemaVersion: typeof BENCHMARK_SCHEMA_VERSION;
  generatedAtIso: string;
  scenarios: Array<{
    id: string;
    description: string;
    artifact: string;
    naive: Pick<
      BenchmarkEvaluationMetrics,
      | 'totalCostEur'
      | 'energyConsumedKWh'
      | 'avgPaidPriceEurKWh'
      | 'comfortViolationMinutes'
    >;
    smart: Pick<
      BenchmarkEvaluationMetrics,
      | 'totalCostEur'
      | 'energyConsumedKWh'
      | 'avgPaidPriceEurKWh'
      | 'comfortViolationMinutes'
    >;
  }>;
};
