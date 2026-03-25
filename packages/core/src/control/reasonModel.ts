/**
 * Rich control observability vocabulary (kinds + tags). Legacy {@link DecisionReason} stays the
 * compatibility contract for frames and benchmarks; these fields power traces, dashboards, and
 * future MPC/debug overlays without changing thermostat math.
 *
 * - **Debugging** — filter runs by `decisionKind` / `insightTags` in logs or replay.
 * - **Dashboard insights** — surface price/solar/setback context next to pump events.
 * - **MPC evaluation** — same `ControlDecision` surface can attach optimizer objectives in `diagnostics`.
 */

import type { DecisionFrame, HeatPumpState, HeatingCommand } from '@hc/shared';
import type { ControlDecisionKind, ControlInsightTag } from './reasonCodes.js';
import type { ControlDecision } from './types.js';

/** Defaults mirrored from {@link NaiveController} for HOLD classification only (observability). */
const NAIVE_MIN_RUNTIME_MIN = 10;
const NAIVE_MIN_OFF_MIN = 5;

function compressorMinKind(pump: HeatPumpState, nowMs: number): ControlDecisionKind {
  if (pump.running && pump.lastStartedAt !== null) {
    const runtimeMin = (nowMs - pump.lastStartedAt.getTime()) / 60_000;
    if (runtimeMin < NAIVE_MIN_RUNTIME_MIN) return 'COMPRESSOR_MIN_ON';
  }
  if (!pump.running && pump.lastStoppedAt !== null) {
    const offMin = (nowMs - pump.lastStoppedAt.getTime()) / 60_000;
    if (offMin < NAIVE_MIN_OFF_MIN) return 'COMPRESSOR_MIN_OFF';
  }
  return 'NO_HEAT_DEMAND';
}

export function observabilityFromDecisionFrame(
  frame: DecisionFrame,
  pump: HeatPumpState,
  nowMs: number,
): Pick<ControlDecision, 'decisionKind' | 'insightTags' | 'diagnostics'> {
  const tags: ControlInsightTag[] = [];
  let decisionKind: ControlDecisionKind;

  if (frame.reason === 'COMPRESSOR_PROTECTION') {
    decisionKind = pump.running ? 'COMPRESSOR_MIN_ON' : 'COMPRESSOR_MIN_OFF';
  } else if (frame.reason === 'PREHEAT_REQUIRED' && frame.action === 'START') {
    decisionKind = 'COMFORT_RECOVERY';
  } else if (frame.action === 'STOP' && frame.reason === 'ALL_COMFORTABLE') {
    decisionKind = 'NO_HEAT_DEMAND';
  } else if (frame.action === 'HOLD' && frame.reason === 'ALL_COMFORTABLE') {
    decisionKind = 'NO_HEAT_DEMAND';
  } else {
    decisionKind = 'NO_HEAT_DEMAND';
  }

  if (frame.reason === 'PREHEAT_REQUIRED') {
    tags.push('FORECAST_PREHEAT');
  }

  return {
    decisionKind,
    insightTags: tags.length > 0 ? tags : undefined,
    diagnostics: {
      forecastWindowHours: frame.forecastHorizonH,
      compressorProtectionActive: frame.reason === 'COMPRESSOR_PROTECTION',
    },
  };
}

export function observabilityFromHeatingCommand(
  cmd: HeatingCommand,
  pump: HeatPumpState,
  nowMs: number,
): Pick<ControlDecision, 'decisionKind' | 'insightTags' | 'diagnostics'> {
  const meta = cmd.thermalBatteryControlMeta;
  const tags: ControlInsightTag[] = ['FLOW_TEMP_ADJUSTED'];

  if (cmd.strategy === 'SOLAR_COAST') tags.push('SOLAR_EXPECTED');
  if (cmd.strategy === 'NIGHT_SETBACK') tags.push('NIGHT_SETBACK');
  if (cmd.strategy === 'PRE_HEAT') tags.push('FORECAST_PREHEAT');
  if (cmd.strategy === 'WARMING') tags.push('FORECAST_WARMING');
  if (cmd.isPriceCheap) tags.push('CHEAP_WINDOW_CHARGE');
  if (cmd.isPriceExpensive) tags.push('PEAK_AVOIDANCE');
  if (meta?.thermalCoastDeferBlocked) tags.push('COAST_DEFER_GUARD');
  if (meta?.solarCoastFlowSuppressed) tags.push('THERMAL_BUFFER_GUARD');

  let decisionKind: ControlDecisionKind;

  if (cmd.reason === 'COMPRESSOR_PROTECTION') {
    decisionKind = compressorMinKind(pump, nowMs);
  } else if (cmd.action === 'START' && cmd.reason === 'PREHEAT_REQUIRED') {
    if (cmd.isPriceCheap && meta?.priceCheapAggressionApplied) {
      decisionKind = 'PRICE_PREHEAT';
    } else if (cmd.isPriceCheap && meta && !meta.priceCheapAggressionApplied) {
      decisionKind = 'COMFORT_RECOVERY';
    } else {
      decisionKind = cmd.isPriceCheap ? 'PRICE_PREHEAT' : 'COMFORT_RECOVERY';
    }
  } else if (cmd.action === 'STOP') {
    decisionKind = 'NO_HEAT_DEMAND';
  } else if (cmd.action === 'HOLD' && cmd.strategy === 'NIGHT_SETBACK') {
    decisionKind = 'NIGHT_SETBACK';
  } else if (cmd.action === 'HOLD' && cmd.strategy === 'SOLAR_COAST') {
    decisionKind = 'SOLAR_EXPECTED';
  } else if (
    cmd.action === 'HOLD' &&
    cmd.isPriceExpensive &&
    cmd.reason === 'ALL_COMFORTABLE' &&
    meta?.priceDeferWideningApplied
  ) {
    decisionKind = 'PRICE_DEFER';
  } else {
    decisionKind = 'NO_HEAT_DEMAND';
  }

  let priceBand: 'CHEAP' | 'EXPENSIVE' | 'NEUTRAL' | undefined;
  if (cmd.isPriceCheap === true) priceBand = 'CHEAP';
  else if (cmd.isPriceExpensive === true) priceBand = 'EXPENSIVE';
  else if (cmd.currentPriceEurKwh !== undefined) priceBand = 'NEUTRAL';

  return {
    decisionKind,
    insightTags: tags.length > 0 ? tags : undefined,
    diagnostics: {
      requestedFlowTempC: cmd.flowTempC,
      forecastWindowHours: cmd.forecastHorizonH,
      strategyName: cmd.strategy,
      estimatedCOP: cmd.estimatedCOP,
      currentPriceEurKwh: cmd.currentPriceEurKwh,
      priceBand,
      compressorProtectionActive: cmd.reason === 'COMPRESSOR_PROTECTION',
    },
  };
}

export function observabilityFromNaivePolicy(
  action: ControlDecision['action'],
  pump: HeatPumpState,
  nowMs: number,
): Pick<ControlDecision, 'decisionKind' | 'insightTags' | 'diagnostics'> {
  if (action === 'START') {
    return {
      decisionKind: 'COMFORT_RECOVERY',
      diagnostics: { comfortMarginC: 1.0 },
    };
  }
  if (action === 'STOP') {
    return {
      decisionKind: 'NO_HEAT_DEMAND',
      diagnostics: { comfortMarginC: 1.5 },
    };
  }
  const kind = compressorMinKind(pump, nowMs);
  return {
    decisionKind: kind,
    diagnostics: {
      compressorProtectionActive: kind === 'COMPRESSOR_MIN_ON' || kind === 'COMPRESSOR_MIN_OFF',
    },
  };
}
