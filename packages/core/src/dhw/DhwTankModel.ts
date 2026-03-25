import type { DhwTankConfig } from './types.js';

export type DhwStepParams = {
  tempC: number;
  dtSeconds: number;
  heatingOn: boolean;
  tank: DhwTankConfig;
  /** From draw profile: total °C/h cooling while taps/showers run. */
  drawCoolingCPerHour: number;
};

/**
 * One Euler step: draw cooling, standby loss toward cold water, then resistive heat.
 * Q_kJ = P_kW * dt_s (1 kW = 1 kJ/s).
 */
export function stepDhwTank(params: DhwStepParams): number {
  const { tempC, dtSeconds, heatingOn, tank, drawCoolingCPerHour } = params;
  const dtH = dtSeconds / 3600;
  let t = tempC;

  if (drawCoolingCPerHour > 0) {
    t -= drawCoolingCPerHour * dtH;
  }

  const toward = tank.coldWaterTempC;
  if (t > toward + 0.05) {
    t -= tank.standbyLossCPerHour * dtH;
  }

  if (heatingOn && tank.heatingPowerKW > 0) {
    const qKj = tank.heatingPowerKW * dtSeconds;
    t += qKj / tank.thermalMassKJperC;
  }

  return Math.max(toward, Math.min(tank.maxTempC + 0.5, t));
}
