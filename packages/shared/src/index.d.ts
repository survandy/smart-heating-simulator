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
    timestamp: Date;
    outdoorTempC: number;
    windSpeedKph: number;
    cloudCoverPercent: number;
    precipitationMm: number;
    solarIrradianceWm2: number;
};
export type DecisionReason = 'PREHEAT_REQUIRED' | 'PRECOOL_STOP' | 'SOLAR_GAIN_SUFFICIENT' | 'WARMUP_FORECAST' | 'ALL_COMFORTABLE' | 'COMPRESSOR_PROTECTION' | 'MIN_RUNTIME_NOT_MET' | 'MANUAL_OVERRIDE' | 'OCCUPANCY_IMMINENT' | 'NO_OCCUPANCY_SOON';
export interface HeatingCommand {
    action: 'START' | 'STOP' | 'HOLD';
    flowTempC: number;
    roomTargets: Partial<Record<RoomId, number>>;
    reason: DecisionReason;
    explanation: string;
    strategy: 'WARMING' | 'STABLE_COLD' | 'PRE_HEAT' | 'SOLAR_COAST' | 'NIGHT_SETBACK';
    forecastHorizonH: number;
    estimatedCOP: number;
    estimatedSavingVsNaive: number;
    currentPriceEurKwh?: number;
    isPriceCheap?: boolean;
    isPriceExpensive?: boolean;
    thermalBatteryControlMeta?: ThermalBatteryControlMeta;
}
export type ThermalBatteryControlMeta = {
    minutesToNextCheapWindow: number | null;
    estimatedCoastMinutes: number;
    timeToLowerComfortBoundMinutes: number;
    thermalHeadroomC: number;
    safePreheatMarginC: number;
    thermalStorageLevelNormalized: number;
    priceDeferWideningApplied: boolean;
    priceCheapAggressionApplied: boolean;
    solarCoastFlowSuppressed: boolean;
    thermalCoastDeferBlocked: boolean;
};
export type DecisionAction = HeatingCommand['action'];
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
    estimatedCoastMinutes?: number;
    timeToLowerComfortBoundMinutes?: number;
    thermalHeadroomC?: number;
    safePreheatMarginC?: number;
    thermalStorageLevelNormalized?: number;
    minutesToNextCheapWindow?: number;
    thermalCoastDeferBlocked?: boolean;
    priceDeferWideningApplied?: boolean;
    priceCheapAggressionApplied?: boolean;
    solarCoastFlowSuppressed?: boolean;
    planningHorizonHours?: number;
    planningStepMinutes?: number;
    chosenMpcMode?: 'OFF' | 'LOW_HEAT' | 'NORMAL' | 'PREHEAT';
    evaluatedCandidateCount?: number;
    estimatedPlanCostEur?: number;
    estimatedHardComfortPenalty?: number;
    estimatedTargetComfortPenalty?: number;
    estimatedComfortPenalty?: number;
    estimatedOvershootPenalty?: number;
    estimatedCyclePenalty?: number;
    estimatedSwitchPenalty?: number;
    estimatedShortCyclePenalty?: number;
    estimatedPreheatPenalty?: number;
    estimatedLowHeatPenalty?: number;
    mpcRolloutTailTotalSteps?: number;
    mpcRolloutTailLowHeatSteps?: number;
    mpcRolloutTailNormalSteps?: number;
    mpcRolloutTailOffSteps?: number;
    minutesToNextExpensiveWindow?: number;
    mpcGovernorOverride?: boolean;
    mpcGovernorReason?: 'near_min_margin' | 'below_target_band' | 'thin_coast_reserve' | 'off_stop_hysteresis';
    actionSwitchCountEstimate?: number;
    effectiveMpcMode?: 'OFF' | 'LOW_HEAT' | 'NORMAL' | 'PREHEAT';
    executionHoldActive?: boolean;
    executionHoldMode?: 'ON' | 'OFF';
    executionHoldRemainingMinutes?: number;
    executionHoldReason?: 'on_hold_keep_heat' | 'off_hold_keep_cool';
    comfortOverrideDueToHold?: boolean;
    actionSwitchBlocked?: boolean;
    dhwTempNow?: number;
    dhwHeatingRequested?: boolean;
    dhwHeatingActive?: boolean;
    dhwMinutesToNextCheapWindow?: number | null;
    dhwDeferredDueToCheapWindow?: boolean;
    dhwForcedDueToLowReserve?: boolean;
    dhwReserveMinutesEstimate?: number | null;
    dhwEffectiveTargetTempC?: number;
};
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
    points: {
        flow: number;
        cop: number;
        outputKW: number;
    }[];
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
export type ComparisonSimTrackResult = {
    pumpRuntimeMinutes: number;
    energyConsumedKWh: number;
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
        decisionKind?: string;
        insightTags?: readonly string[];
        diagnostics?: DecisionDiagnosticsPayload;
    }[];
    totalCostEur: number;
    avgPriceEurKwh: number;
    dhwComfortViolationMinutes?: number;
    dhwHeatingRuntimeMinutes?: number;
    dhwEnergyConsumedKWh?: number;
    dhwHeatingExpensiveHourKWh?: number;
    dhwTempEndC?: number;
    dhwTotalCostEur?: number;
    dhwDeferredDueToCheapWindowCount?: number;
    dhwForcedDueToLowReserveCount?: number;
};
export type PricesUnavailableReason = 'INSUFFICIENT_COVERAGE' | 'API_ERROR' | 'HISTORICAL_ONLY';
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
    savedEurPct: number;
    pricesAvailable: boolean;
    pricesUnavailableReason?: PricesUnavailableReason;
    pricesCoverageHours?: number;
    pricesRequiredHours?: number;
};
export interface DhwCycleEstimate {
    estimatedStartTime: Date;
    estimatedEndTime: Date;
    durationMinutes: number;
    overlapsWindow: boolean;
}
//# sourceMappingURL=index.d.ts.map