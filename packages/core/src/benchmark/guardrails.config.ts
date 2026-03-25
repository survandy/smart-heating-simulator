/**
 * Configurable regression guardrails: compare `current` vs `golden` benchmark metrics.
 * For "increase is bad" metrics, FAIL when `current > golden + tolerance`.
 * Tolerances are absolute (same units as the metric).
 */
export type PolicyGuardrails = {
  /** comfortViolationMinutes must not increase by more than this vs golden. */
  comfortViolationMinutes?: number;
  /** maxUndershootC must not worsen (increase) by more than this vs golden. */
  maxUndershootC?: number;
  /** cycleCount must not increase by more than this vs golden. */
  cycleCount?: number;
  /** totalCostEur must not increase by more than this vs golden (€). */
  totalCostEur?: number;
  /** energyConsumedKWh must not increase by more than this vs golden. */
  energyConsumedKWh?: number;
};

export type GuardrailsConfig = {
  naive?: PolicyGuardrails;
  smart?: PolicyGuardrails;
};

/** Default tolerances — adjust as baselines evolve. */
export const GUARDRAILS_CONFIG: GuardrailsConfig = {
  naive: {
    comfortViolationMinutes: 15,
    maxUndershootC: 0.75,
    cycleCount: 30,
  },
  smart: {
    comfortViolationMinutes: 15,
    maxUndershootC: 0.75,
    cycleCount: 30,
    totalCostEur: 5,
    energyConsumedKWh: 15,
  },
};
