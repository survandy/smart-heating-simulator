export type RoomId = 'living_room' | 'bathroom' | 'bedroom' | 'office';

export type ZoneId = 'zone_day' | 'zone_night' | 'zone_wet';

export type OccupancySlot = {
  daysOfWeek: number[];
  startHH: number;
  startMM: number;
  endHH: number;
  endMM: number;
  isOvernight: boolean;
};

export type Room = {
  id: RoomId;
  name: string;
  zoneId: ZoneId;
  floorAreaM2: number;
  volumeM3: number;
  thermalMassKJperC: number;
  uaCoefficient: number;
  infiltrationACH: number;
  windowAreaM2: number;
  gValue: number;
  currentTempC: number;
  targetTempC: number;
  minTempC: number;
  occupancySchedule: OccupancySlot[];
};

export type Zone = {
  id: ZoneId;
  name: string;
  roomIds: RoomId[];
  valveOpenPercent: number;
  enabled: boolean;
};

export type HeatPumpState = {
  running: boolean;
  outputKW: number;
  currentCOP: number;
  outdoorTempC: number;
  runtimeTodayMinutes: number;
  cycleCount: number;
  lastStartedAt: Date | null;
  lastStoppedAt: Date | null;
  flowTempC?: number;
  sourceTempC?: number;
  lastDhwCycleEndAt?: Date | null;
  backupHeaterActive?: boolean;
};

export type WeatherPoint = {
  /** ISO string from Open-Meteo (no timezone suffix) or a Date from SimulatedProvider. */
  timestamp: Date | string;
  outdoorTempC: number;
  windSpeedKph: number;
  cloudCoverPercent: number;
  precipitationMm: number;
  solarIrradianceWm2: number;
};

export type DecisionReason =
  | 'PREHEAT_REQUIRED'
  | 'PRECOOL_STOP'
  | 'SOLAR_GAIN_SUFFICIENT'
  | 'WARMUP_FORECAST'
  | 'ALL_COMFORTABLE'
  | 'COMPRESSOR_PROTECTION'
  | 'MIN_RUNTIME_NOT_MET'
  | 'MANUAL_OVERRIDE'
  | 'OCCUPANCY_IMMINENT'
  | 'NO_OCCUPANCY_SOON';

/** Primary output of the smart heating controller (flow + room targets + economics). */
export interface HeatingCommand {
  action: 'START' | 'STOP' | 'HOLD';
  /** Target flow temperature (°C). */
  flowTempC: number;
  /** Per-room target overrides (°C). */
  roomTargets: Partial<Record<RoomId, number>>;
  reason: DecisionReason;
  explanation: string;
  strategy: 'WARMING' | 'STABLE_COLD' | 'PRE_HEAT' | 'SOLAR_COAST' | 'NIGHT_SETBACK';
  forecastHorizonH: number;
  /** Expected COP at `flowTempC`. */
  estimatedCOP: number;
  /** vs fixed-flow naive baseline (e.g. kWh delta or normalized saving). */
  estimatedSavingVsNaive: number;
  /** Present when hourly Nord Pool / Elering prices were supplied to the controller. */
  currentPriceEurKwh?: number;
  isPriceCheap?: boolean;
  isPriceExpensive?: boolean;
  /**
   * {@link ForecastAwareController} only: how thermal-battery metrics gated price/solar shifts.
   * Forwarded into {@link DecisionDiagnosticsPayload} for traces.
   */
  thermalBatteryControlMeta?: ThermalBatteryControlMeta;
}

/** Thermal battery gating trace from the forecast-aware controller (tests / API / benchmarks). */
export type ThermalBatteryControlMeta = {
  minutesToNextCheapWindow: number | null;
  estimatedCoastMinutes: number;
  timeToLowerComfortBoundMinutes: number;
  thermalHeadroomC: number;
  safePreheatMarginC: number;
  thermalStorageLevelNormalized: number;
  /** Expensive-hour wider start band (defer START) is active. */
  priceDeferWideningApplied: boolean;
  /** Cheap-hour tighter start band (early START) is active. */
  priceCheapAggressionApplied: boolean;
  /** Solar-coast low flow was skipped due to low thermal buffer. */
  solarCoastFlowSuppressed: boolean;
  /** Expensive defer was skipped because coast time does not cover the wait to the next cheap hour (+ buffer). */
  thermalCoastDeferBlocked: boolean;
};

/** Same union as `HeatingCommand['action']`; kept for `DecisionFrame` and simple controllers. */
export type DecisionAction = HeatingCommand['action'];

/** Serializable diagnostics attached to pump events / {@link ControlDecision} (optional fields). */
export type DecisionDiagnosticsPayload = {
  currentPriceEurKwh?: number;
  priceBand?: 'CHEAP' | 'EXPENSIVE' | 'NEUTRAL';
  predictedCoastMinutes?: number;
  predictedDiscomfortIfDelayed?: number;
  requestedFlowTempC?: number;
  comfortMarginC?: number;
  compressorProtectionActive?: boolean;
  forecastWindowHours?: number;
  strategyName?: string;
  estimatedCOP?: number;
  /**
   * Building-level thermal storage / coast heuristics (RC lumped model).
   * Set on comparison pump events and/or by forecast-aware control via `thermalBatteryControlMeta` on {@link HeatingCommand}.
   */
  estimatedCoastMinutes?: number;
  /** Minutes until the coldest room hits its lower comfort bound with no heat (UA loss to outdoor only). */
  timeToLowerComfortBoundMinutes?: number;
  /** °C: min over rooms of (target + 4 °C passive ceiling − current), aligned with simulator room temp cap. */
  thermalHeadroomC?: number;
  /** °C: min over rooms of (current − min comfort); slack above lower bound for preheat timing. */
  safePreheatMarginC?: number;
  /** 0..1 mass-weighted mean of per-room fill level between min and passive upper cap. */
  thermalStorageLevelNormalized?: number;
  /** Minutes until next cheap Nord Pool hour; omitted when unknown. */
  minutesToNextCheapWindow?: number;
  thermalCoastDeferBlocked?: boolean;
  priceDeferWideningApplied?: boolean;
  priceCheapAggressionApplied?: boolean;
  solarCoastFlowSuppressed?: boolean;
  /** MPC v1 — planning horizon and step (when policy is MPC). */
  planningHorizonHours?: number;
  planningStepMinutes?: number;
  chosenMpcMode?: 'OFF' | 'LOW_HEAT' | 'NORMAL' | 'PREHEAT';
  evaluatedCandidateCount?: number;
  estimatedPlanCostEur?: number;
  /** MPC v1: integral penalty below hard min comfort (planner rollout). */
  estimatedHardComfortPenalty?: number;
  /** MPC v1: integral penalty between min and target (planner rollout). */
  estimatedTargetComfortPenalty?: number;
  /** MPC v1: comfortHard + comfortTarget (planner rollout). */
  estimatedComfortPenalty?: number;
  estimatedOvershootPenalty?: number;
  estimatedCyclePenalty?: number;
  estimatedSwitchPenalty?: number;
  estimatedShortCyclePenalty?: number;
  estimatedPreheatPenalty?: number;
  /** MPC v1: LOW_HEAT slot penalty sum in best rollout. */
  estimatedLowHeatPenalty?: number;
  /** MPC v1: post-prefix rollout tail — how many steps used each mode in the best-scoring simulation. */
  mpcRolloutTailTotalSteps?: number;
  mpcRolloutTailLowHeatSteps?: number;
  mpcRolloutTailNormalSteps?: number;
  mpcRolloutTailOffSteps?: number;
  minutesToNextExpensiveWindow?: number;
  /** MPC v1: planner chose OFF but execution was forced to heat for comfort safety. */
  mpcGovernorOverride?: boolean;
  /** MPC v1: first governor rule that forced heat when planner wanted OFF; omitted when no override. */
  mpcGovernorReason?:
    | 'near_min_margin'
    | 'below_target_band'
    | 'thin_coast_reserve'
    /** Planner OFF while pump runs but rooms still below target + lift — avoid stop/start churn. */
    | 'off_stop_hysteresis';
  /** MPC v1: mode changes counted in the best rollout (planner). */
  actionSwitchCountEstimate?: number;
  /** MPC v1: effective mode after governor (may differ from chosenMpcMode). */
  effectiveMpcMode?: 'OFF' | 'LOW_HEAT' | 'NORMAL' | 'PREHEAT';
  /** MPC v1: min ON/OFF execution hold is in effect (compressor-style anti-cycling). */
  executionHoldActive?: boolean;
  /** MPC v1: which hold arm is active when {@link executionHoldActive} is true. */
  executionHoldMode?: 'ON' | 'OFF';
  /** MPC v1: minutes remaining until this hold arm expires (0 if not active). */
  executionHoldRemainingMinutes?: number;
  /** MPC v1: why hold applied or which clamp fired; omitted when hold inactive and no clamp. */
  executionHoldReason?: 'on_hold_keep_heat' | 'off_hold_keep_cool';
  /** MPC v1: comfort rule allowed START/STOP despite an active off/on hold. */
  comfortOverrideDueToHold?: boolean;
  /** MPC v1: execution hold blocked a planner OFF→stop or heat→start at this step. */
  actionSwitchBlocked?: boolean;
  /** DHW/boiler layer (comparison + benchmarks) — smart track may attach per-step context. */
  dhwTempNow?: number;
  dhwHeatingRequested?: boolean;
  dhwHeatingActive?: boolean;
  dhwMinutesToNextCheapWindow?: number | null;
  dhwDeferredDueToCheapWindow?: boolean;
  dhwForcedDueToLowReserve?: boolean;
  dhwReserveMinutesEstimate?: number | null;
  dhwEffectiveTargetTempC?: number;
};

/** Per-step DHW observability on simulation trajectories (optional). */
export type DhwStepDiagnostics = {
  dhwTempNow: number;
  dhwHeatingRequested: boolean;
  dhwHeatingActive: boolean;
  minutesToNextCheapWindow: number | null;
  deferredDueToCheapWindow: boolean;
  forcedDueToLowDhwReserve: boolean;
  dhwReserveMinutesEstimate: number | null;
  dhwEffectiveTargetTempC: number;
};

export type DecisionFrame = {
  timestamp: Date;
  action: DecisionAction;
  reason: DecisionReason;
  explanation: string;
  forecastHorizonH: number;
  predictedRoomTempsAtOccupancy: Partial<Record<RoomId, number>>;
  leadTimeRequiredMinutes: number;
  energySavingEstimateKWh: number;
};

export type CopTableEntry = {
  source: number;
  points: { flow: number; cop: number; outputKW: number }[];
};

export type WeatherCompPoint = {
  outdoor: number;
  flow: number;
};

export type HeatPumpConfig = {
  device: {
    manufacturer: string;
    model: string;
    series: number;
    type: string;
    variant: string;
    refrigerant: string;
    inverter: boolean;
  };
  capacity: {
    nominalHeatingKW: number;
    minHeatingKW: number;
    maxHeatingKW: number;
    electricBackupKW: number;
  };
  copTable: CopTableEntry[];
  operatingLimits: {
    minSourceTempC: number;
    maxSourceTempC: number;
    minFlowTempC: number;
    maxFlowTempC: number;
    minRuntimeMinutes: number;
    minOffTimeMinutes: number;
  };
  groundLoop: {
    type: string;
    estimatedSourceTempC: Record<string, number>;
  };
  heatingSystem: {
    type: string;
    designFlowTempC: number;
    designReturnTempC: number;
    weatherCompensation: {
      enabled: boolean;
      curve: WeatherCompPoint[];
    };
  };
};

export type SimulationSnapshot = {
  simTime: Date;
  rooms: Room[];
  heatPumpState: HeatPumpState;
  outdoorTempC: number;
  solarIrradianceWm2: number;
  lastDecision: DecisionFrame | null;
};

/** One simulation branch (naive Salus vs smart) inside {@link ComparisonReport}. */
export type ComparisonSimTrackResult = {
  pumpRuntimeMinutes: number;
  /** Electrical energy (kWh). */
  energyConsumedKWh: number;
  /** Thermal output delivered by the heat pump (kWh). */
  energyProducedKWh: number;
  cycleCount: number;
  comfortViolationMinutes: number;
  roomTempTrajectory: {
    simTime: Date;
    temps: Partial<Record<RoomId, number>>;
    pumpRunning: boolean;
    dhwTempC?: number;
    dhwHeating?: boolean;
    dhw?: DhwStepDiagnostics;
  }[];
  pumpEvents: {
    simTime: Date;
    action: 'START' | 'STOP';
    reason: string;
    explanation: string;
    /** Rich observability code (see `@hc/core` control reason model). */
    decisionKind?: string;
    insightTags?: readonly string[];
    diagnostics?: DecisionDiagnosticsPayload;
  }[];
  /** Total electricity cost (€), Σ (step kWh × €/kWh). */
  totalCostEur: number;
  /** Effective average €/kWh: totalCostEur / energyConsumedKWh when consumption > 0. */
  avgPriceEurKwh: number;
  /** Present when DHW layer is enabled on the comparison run. */
  dhwComfortViolationMinutes?: number;
  dhwHeatingRuntimeMinutes?: number;
  dhwEnergyConsumedKWh?: number;
  dhwHeatingExpensiveHourKWh?: number;
  dhwTempEndC?: number;
  /** Σ (DHW kWh × €/kWh) at each step — subset of {@link totalCostEur} from resistive DHW only. */
  dhwTotalCostEur?: number;
  /** Simulation steps where smart DHW deferred heating (`deferredDueToCheapWindow`). */
  dhwDeferredDueToCheapWindowCount?: number;
  /** Simulation steps where DHW logic marked low-reserve force heat. */
  dhwForcedDueToLowReserveCount?: number;
};

/** Why cost breakdown from Nord Pool is omitted from {@link ComparisonReport}. */
export type PricesUnavailableReason =
  | 'INSUFFICIENT_COVERAGE'
  | 'API_ERROR'
  | 'HISTORICAL_ONLY';

/** Result of parallel naive vs forecast-aware comparison simulation. */
export type ComparisonReport = {
  generatedAt: Date;
  horizonHours: number;
  locationLabel: string;
  forecastSummary: {
    minTempC: number;
    maxTempC: number;
    avgTempC: number;
  };
  naive: ComparisonSimTrackResult;
  smart: ComparisonSimTrackResult;
  savedKWh: number;
  savedMinutes: number;
  savedPercent: number;
  copAdvantage: number;
  avgNaiveFlowTemp: number;
  avgSmartFlowTemp: number;
  avgNaiveCOP: number;
  avgSmartCOP: number;
  copImprovement: number;
  savedEur: number;
  /** `savedEur / naive.totalCostEur * 100` when naive cost > 0. */
  savedEurPct: number;
  /** True when Nord Pool / Elering hourly prices were supplied (non-empty array). */
  pricesAvailable: boolean;
  /** Set when `pricesAvailable` is false (live: API/coverage; historical: typical default). */
  pricesUnavailableReason?: PricesUnavailableReason;
  /** Hourly price points received before any live coverage filter (e.g. insufficient vs horizon). */
  pricesCoverageHours?: number;
  /** Minimum hourly points required for live price optimization (e.g. 80% of horizon). */
  pricesRequiredHours?: number;
};

export interface DhwCycleEstimate {
  estimatedStartTime: Date;
  estimatedEndTime: Date;
  durationMinutes: number;
  overlapsWindow: boolean;
}
