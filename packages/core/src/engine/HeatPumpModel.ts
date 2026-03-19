import type { CopTableEntry, WeatherCompPoint } from '@hc/shared';

export type { CopTableEntry, WeatherCompPoint };

// Narrowed config shape used by HeatPumpModel — a structural subset of SharedHeatPumpConfig.
export type HeatPumpConfig = {
  copTable: CopTableEntry[];
  weatherCompensation: WeatherCompPoint[];
  groundLoop: {
    estimatedSourceTempC: Record<string, number>;
  };
  capacity: {
    nominalHeatingKW: number;
    minHeatingKW: number;
    maxHeatingKW: number;
  };
  operatingLimits: {
    minRuntimeMinutes: number;
    minOffTimeMinutes: number;
    minEconomicCOP?: number;
  };
};

const MIN_FLOW_TEMP_C = 20;
const MAX_FLOW_TEMP_C_RADIATOR = 62;
const MAX_FLOW_TEMP_C_UNDERFLOOR = 42;

const MONTH_KEYS: readonly string[] = [
  'jan', 'feb', 'mar', 'apr', 'may', 'jun',
  'jul', 'aug', 'sep', 'oct', 'nov', 'dec',
];

export class HeatPumpModel {
  constructor(private readonly config: HeatPumpConfig) {}

  getFlowTemp(outdoorTempC: number): number {
    const curve = this.config.weatherCompensation;

    if (curve.length === 0) {
      return this.config.capacity.nominalHeatingKW > 0 ? 45 : MIN_FLOW_TEMP_C;
    }

    const first = curve[0];
    const last = curve[curve.length - 1];

    if (outdoorTempC <= first.outdoor) {
      return clamp(first.flow, MIN_FLOW_TEMP_C, MAX_FLOW_TEMP_C_RADIATOR);
    }
    if (outdoorTempC >= last.outdoor) {
      return clamp(last.flow, MIN_FLOW_TEMP_C, MAX_FLOW_TEMP_C_RADIATOR);
    }

    let lo = 0;
    let hi = curve.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >>> 1;
      if (curve[mid].outdoor <= outdoorTempC) lo = mid;
      else hi = mid;
    }

    const a = curve[lo];
    const b = curve[hi];
    const ratio = (outdoorTempC - a.outdoor) / (b.outdoor - a.outdoor);
    const flowTemp = a.flow + ratio * (b.flow - a.flow);

    return clamp(flowTemp, MIN_FLOW_TEMP_C, MAX_FLOW_TEMP_C_RADIATOR);
  }

  getSourceTemp(month: number): number {
    const key = MONTH_KEYS[month];
    const table = this.config.groundLoop.estimatedSourceTempC;
    if (key !== undefined && key in table) {
      return table[key] as number;
    }
    // Fallback: return average of available values
    const values = Object.values(table);
    return values.reduce((sum, v) => sum + v, 0) / (values.length || 1);
  }

  calcCOP(sourceTemp: number, flowTemp: number): number {
    const table = this.config.copTable;

    if (table.length === 0) return 1;

    if (table.length === 1) {
      return interpolateCopAtFlow(table[0], flowTemp).cop;
    }

    // Find bracketing source entries
    const sortedTable = [...table].sort((a, b) => a.source - b.source);

    if (sourceTemp <= sortedTable[0].source) {
      return interpolateCopAtFlow(sortedTable[0], flowTemp).cop;
    }
    if (sourceTemp >= sortedTable[sortedTable.length - 1].source) {
      return interpolateCopAtFlow(sortedTable[sortedTable.length - 1], flowTemp).cop;
    }

    let lo = 0;
    let hi = sortedTable.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >>> 1;
      if (sortedTable[mid].source <= sourceTemp) lo = mid;
      else hi = mid;
    }

    const entryA = sortedTable[lo];
    const entryB = sortedTable[hi];
    const sourceRatio = (sourceTemp - entryA.source) / (entryB.source - entryA.source);

    const copA = interpolateCopAtFlow(entryA, flowTemp).cop;
    const copB = interpolateCopAtFlow(entryB, flowTemp).cop;

    return copA + sourceRatio * (copB - copA);
  }

  calcOutputKW(sourceTemp: number, flowTemp: number, requestedKW?: number): number {
    const { minHeatingKW, maxHeatingKW } = this.config.capacity;

    if (requestedKW !== undefined) {
      return clamp(requestedKW, minHeatingKW, maxHeatingKW);
    }

    const table = [...this.config.copTable].sort((a, b) => a.source - b.source);

    if (table.length === 0) return this.config.capacity.nominalHeatingKW;
    if (table.length === 1) {
      return clamp(
        interpolateCopAtFlow(table[0], flowTemp).outputKW,
        minHeatingKW,
        maxHeatingKW,
      );
    }

    if (sourceTemp <= table[0].source) {
      return clamp(
        interpolateCopAtFlow(table[0], flowTemp).outputKW,
        minHeatingKW,
        maxHeatingKW,
      );
    }
    if (sourceTemp >= table[table.length - 1].source) {
      return clamp(
        interpolateCopAtFlow(table[table.length - 1], flowTemp).outputKW,
        minHeatingKW,
        maxHeatingKW,
      );
    }

    let lo = 0;
    let hi = table.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >>> 1;
      if (table[mid].source <= sourceTemp) lo = mid;
      else hi = mid;
    }

    const entryA = table[lo];
    const entryB = table[hi];
    const sourceRatio = (sourceTemp - entryA.source) / (entryB.source - entryA.source);

    const outputA = interpolateCopAtFlow(entryA, flowTemp).outputKW;
    const outputB = interpolateCopAtFlow(entryB, flowTemp).outputKW;
    const interpolated = outputA + sourceRatio * (outputB - outputA);

    return clamp(interpolated, minHeatingKW, maxHeatingKW);
  }

  isBackupRecommended(cop: number, config: HeatPumpConfig): boolean {
    const threshold = config.operatingLimits.minEconomicCOP;
    if (threshold === undefined) return false;
    return cop < threshold;
  }

  getCurrentState(
    outdoorTempC: number,
    month: number,
    running: boolean,
    systemType: 'underfloor' | 'radiator' = 'underfloor',
  ): {
    flowTempC: number;
    sourceTempC: number;
    cop: number;
    outputKW: number;
    electricityKW: number;
  } {
    const maxFlowTemp =
      systemType === 'underfloor' ? MAX_FLOW_TEMP_C_UNDERFLOOR : MAX_FLOW_TEMP_C_RADIATOR;
    const flowTempC = clamp(this.getFlowTemp(outdoorTempC), MIN_FLOW_TEMP_C, maxFlowTemp);
    const sourceTempC = this.getSourceTemp(month);

    if (!running) {
      return { flowTempC, sourceTempC, cop: 0, outputKW: 0, electricityKW: 0 };
    }

    const cop = this.calcCOP(sourceTempC, flowTempC);
    const outputKW = this.calcOutputKW(sourceTempC, flowTempC);
    const electricityKW = cop > 0 ? outputKW / cop : 0;

    return { flowTempC, sourceTempC, cop, outputKW, electricityKW };
  }
}

// --- helpers ---

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function interpolateCopAtFlow(
  entry: CopTableEntry,
  flowTemp: number,
): { cop: number; outputKW: number } {
  const pts = [...entry.points].sort((a, b) => a.flow - b.flow);

  if (pts.length === 0) return { cop: 1, outputKW: 0 };
  if (pts.length === 1) return { cop: pts[0].cop, outputKW: pts[0].outputKW };

  if (flowTemp <= pts[0].flow) return { cop: pts[0].cop, outputKW: pts[0].outputKW };
  if (flowTemp >= pts[pts.length - 1].flow) {
    const last = pts[pts.length - 1];
    return { cop: last.cop, outputKW: last.outputKW };
  }

  let lo = 0;
  let hi = pts.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (pts[mid].flow <= flowTemp) lo = mid;
    else hi = mid;
  }

  const a = pts[lo];
  const b = pts[hi];
  const ratio = (flowTemp - a.flow) / (b.flow - a.flow);

  return {
    cop: a.cop + ratio * (b.cop - a.cop),
    outputKW: a.outputKW + ratio * (b.outputKW - a.outputKW),
  };
}
