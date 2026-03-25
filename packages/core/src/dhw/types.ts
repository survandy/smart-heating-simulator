/** Configurable DHW storage + element (resistive COP=1 for separable metering). */
export type DhwTankConfig = {
  minTempC: number;
  targetTempC: number;
  maxTempC: number;
  /** Immersion / backup-style element electrical power (kW). */
  heatingPowerKW: number;
  /** Water + metal lumped capacity (kJ/°C), e.g. ~200 L ≈ 840 kJ/K. */
  thermalMassKJperC: number;
  /** Reference for standby loss (cold makeup water). */
  coldWaterTempC: number;
  /** Fixed standby cooling when tank is warmer than cold water (°C per hour). */
  standbyLossCPerHour: number;
};

/** One draw window: synthetic hot-water usage (deterministic). */
export type DhwDrawWindow = {
  /** Start minute-of-day UTC, 0..1440. */
  startMinuteUtc: number;
  /** End minute UTC (exclusive), 0..1440; if end <= start, treated as overnight span. */
  endMinuteUtc: number;
  /** Net tank cooling from draws during the window (°C per hour). */
  drawCoolingCPerHour: number;
};

export type DhwDrawProfile = {
  windows: DhwDrawWindow[];
};

/** Tunables for price-aware DHW heuristic (bounded, deterministic). */
export type DhwHeuristicParams = {
  /** Must be this far above min (°C) before we may defer heating to a cheap hour. */
  deferMarginAboveMinC: number;
  /** If temp is within this of min, always heat (comfort safety). */
  criticalNearMinC: number;
  /** Look this many hours ahead for next cheap hour when deciding to defer. */
  cheapLookaheadHours: number;
  /** Raise effective target by this much during cheap hours (capped at maxTempC). */
  cheapTargetBoostC: number;
  /** Thermostat band below effective target before turning element on. */
  thermostatDeadbandC: number;
};

export const DEFAULT_DHW_HEURISTIC_PARAMS: DhwHeuristicParams = {
  deferMarginAboveMinC: 5,
  criticalNearMinC: 2,
  cheapLookaheadHours: 8,
  cheapTargetBoostC: 3,
  thermostatDeadbandC: 0.75,
};

/** When set on a benchmark scenario, comparison runs parallel DHW storage + element. */
export type DhwScenarioAttachment = {
  tank: DhwTankConfig;
  drawProfile: DhwDrawProfile;
  /** Initial tank temperature; defaults to {@link DhwTankConfig.targetTempC}. */
  initialTempC?: number;
};

export type DhwHeuristicDecision = {
  /** Request electrical DHW heating this step. */
  heatingRequested: boolean;
  /** Effective thermostat setpoint for this step (for diagnostics). */
  effectiveTargetTempC: number;
  minutesToNextCheapWindow: number | null;
  deferredDueToCheapWindow: boolean;
  forcedDueToLowDhwReserve: boolean;
  /** Rough minutes until temp would hit min at current loss+draw (optional). */
  dhwReserveMinutesEstimate: number | null;
};
