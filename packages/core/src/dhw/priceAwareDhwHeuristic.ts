import type { PricePoint } from '@hc/forecast';
import { nordPoolProvider } from '@hc/forecast';
import { drawCoolingAtMinute } from './dhwDrawProfile.js';
import type { DhwDrawProfile, DhwHeuristicDecision, DhwHeuristicParams, DhwTankConfig } from './types.js';
import { DEFAULT_DHW_HEURISTIC_PARAMS } from './types.js';

function estimateReserveMinutes(
  tempC: number,
  tank: DhwTankConfig,
  drawCoolingCPerHour: number,
): number | null {
  const slack = tempC - tank.minTempC;
  if (slack <= 0) return 0;
  const loss = Math.max(0.05, tank.standbyLossCPerHour + drawCoolingCPerHour);
  return Math.round((slack / loss) * 60);
}

/**
 * Price-aware DHW: defer expensive reheating when reserve is sufficient and a cheap hour is soon;
 * force when near min; boost target in cheap hours (within max).
 */
export function decidePriceAwareDhw(params: {
  tempC: number;
  tank: DhwTankConfig;
  now: Date;
  simPrices: PricePoint[];
  drawProfile: DhwDrawProfile;
  heuristic?: Partial<DhwHeuristicParams>;
}): DhwHeuristicDecision {
  const h = { ...DEFAULT_DHW_HEURISTIC_PARAMS, ...params.heuristic };
  const { tempC: t, tank, now, simPrices, drawProfile } = params;
  const drawCool = drawCoolingAtMinute(drawProfile, now);
  const inDraw = drawCool > 0.5;

  const minutesToNextCheapWindow =
    simPrices.length > 0 ? nordPoolProvider.minutesUntilNextCheapHour(simPrices, now) : null;
  const current = simPrices.length > 0 ? nordPoolProvider.getPriceAt(simPrices, now) : null;

  const forcedDueToLowDhwReserve = t <= tank.minTempC + h.criticalNearMinC;

  let effectiveTarget = tank.targetTempC;
  if (current?.isCheap === true) {
    effectiveTarget = Math.min(tank.maxTempC, tank.targetTempC + h.cheapTargetBoostC);
  }

  let heatingRequested = t < effectiveTarget - h.thermostatDeadbandC;
  let deferredDueToCheapWindow = false;

  if (forcedDueToLowDhwReserve) {
    heatingRequested = t < tank.maxTempC - 0.1;
    deferredDueToCheapWindow = false;
  } else if (
    !inDraw &&
    current?.isExpensive === true &&
    t >= tank.minTempC + h.deferMarginAboveMinC &&
    minutesToNextCheapWindow !== null &&
    minutesToNextCheapWindow > 0 &&
    minutesToNextCheapWindow <= h.cheapLookaheadHours * 60 &&
    t >= tank.targetTempC - 1.5
  ) {
    heatingRequested = false;
    deferredDueToCheapWindow = true;
  }

  return {
    heatingRequested,
    effectiveTargetTempC: effectiveTarget,
    minutesToNextCheapWindow,
    deferredDueToCheapWindow,
    forcedDueToLowDhwReserve,
    dhwReserveMinutesEstimate: estimateReserveMinutes(t, tank, drawCool),
  };
}
