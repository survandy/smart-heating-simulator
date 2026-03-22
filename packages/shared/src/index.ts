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
}

/** Same union as `HeatingCommand['action']`; kept for `DecisionFrame` and simple controllers. */
export type DecisionAction = HeatingCommand['action'];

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

export interface DhwCycleEstimate {
  estimatedStartTime: Date;
  estimatedEndTime: Date;
  durationMinutes: number;
  overlapsWindow: boolean;
}
