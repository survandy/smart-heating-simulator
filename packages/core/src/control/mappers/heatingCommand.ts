import type { HeatPumpState, HeatingCommand } from '@hc/shared';
import { observabilityFromHeatingCommand } from '../reasonModel.js';
import type { ControlDecision } from '../types.js';

/** Maps legacy {@link HeatingCommand} into {@link ControlDecision} without recomputing control logic. */
export function heatingCommandToControlDecision(
  cmd: HeatingCommand,
  ctx: { pump: HeatPumpState; now: Date },
): ControlDecision {
  const obs = observabilityFromHeatingCommand(cmd, ctx.pump, ctx.now.getTime());
  const meta = cmd.thermalBatteryControlMeta;
  const diagnostics = {
    ...obs.diagnostics,
    ...(meta
      ? {
          estimatedCoastMinutes: meta.estimatedCoastMinutes,
          timeToLowerComfortBoundMinutes: meta.timeToLowerComfortBoundMinutes,
          thermalHeadroomC: meta.thermalHeadroomC,
          safePreheatMarginC: meta.safePreheatMarginC,
          thermalStorageLevelNormalized: meta.thermalStorageLevelNormalized,
          ...(meta.minutesToNextCheapWindow !== null
            ? { minutesToNextCheapWindow: meta.minutesToNextCheapWindow }
            : {}),
          thermalCoastDeferBlocked: meta.thermalCoastDeferBlocked,
          priceDeferWideningApplied: meta.priceDeferWideningApplied,
          priceCheapAggressionApplied: meta.priceCheapAggressionApplied,
          solarCoastFlowSuppressed: meta.solarCoastFlowSuppressed,
        }
      : {}),
  };
  const out: ControlDecision = {
    action: cmd.action,
    reason: cmd.reason,
    explanation: cmd.explanation,
    targetFlowTempC: cmd.flowTempC,
    strategy: cmd.strategy,
    forecastHorizonH: cmd.forecastHorizonH,
    estimatedCOP: cmd.estimatedCOP,
    estimatedSavingVsNaive: cmd.estimatedSavingVsNaive,
    roomTargets: cmd.roomTargets,
    ...obs,
    diagnostics,
  };
  if (cmd.currentPriceEurKwh !== undefined) {
    out.currentPriceEurKwh = cmd.currentPriceEurKwh;
  }
  if (cmd.isPriceCheap !== undefined) {
    out.isPriceCheap = cmd.isPriceCheap;
  }
  if (cmd.isPriceExpensive !== undefined) {
    out.isPriceExpensive = cmd.isPriceExpensive;
  }
  return out;
}
