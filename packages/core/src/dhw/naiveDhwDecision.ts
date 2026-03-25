import type { DhwHeuristicDecision, DhwTankConfig } from './types.js';

/** Simple thermostat: heat when below target minus deadband. */
export function decideNaiveDhw(
  tempC: number,
  tank: DhwTankConfig,
  deadbandC = 0.5,
): DhwHeuristicDecision {
  const heatingRequested = tempC < tank.targetTempC - deadbandC;
  return {
    heatingRequested,
    effectiveTargetTempC: tank.targetTempC,
    minutesToNextCheapWindow: null,
    deferredDueToCheapWindow: false,
    forcedDueToLowDhwReserve: tempC <= tank.minTempC + 0.25,
    dhwReserveMinutesEstimate: estimateReserveMinutes(tempC, tank),
  };
}

function estimateReserveMinutes(tempC: number, tank: DhwTankConfig): number | null {
  const slack = tempC - tank.minTempC;
  if (slack <= 0) return 0;
  const loss = Math.max(0.05, tank.standbyLossCPerHour);
  const hours = slack / loss;
  return Math.round(hours * 60);
}
