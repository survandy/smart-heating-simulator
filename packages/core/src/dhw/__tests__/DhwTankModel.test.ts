import { describe, expect, it } from 'vitest';
import { stepDhwTank } from '../DhwTankModel.js';
import type { DhwTankConfig } from '../types.js';

const tank: DhwTankConfig = {
  minTempC: 42,
  targetTempC: 50,
  maxTempC: 58,
  heatingPowerKW: 2,
  thermalMassKJperC: 840,
  coldWaterTempC: 10,
  standbyLossCPerHour: 0.36,
};

describe('stepDhwTank', () => {
  it('cools down deterministically with standby loss only', () => {
    const dt = 3600;
    const a = stepDhwTank({
      tempC: 55,
      dtSeconds: dt,
      heatingOn: false,
      tank,
      drawCoolingCPerHour: 0,
    });
    const b = stepDhwTank({
      tempC: 55,
      dtSeconds: dt,
      heatingOn: false,
      tank,
      drawCoolingCPerHour: 0,
    });
    expect(a).toBe(b);
    expect(a).toBeLessThan(55);
    expect(a).toBeGreaterThan(tank.coldWaterTempC);
  });

  it('applies draw cooling on top of loss', () => {
    const noDraw = stepDhwTank({
      tempC: 50,
      dtSeconds: 3600,
      heatingOn: false,
      tank,
      drawCoolingCPerHour: 0,
    });
    const withDraw = stepDhwTank({
      tempC: 50,
      dtSeconds: 3600,
      heatingOn: false,
      tank,
      drawCoolingCPerHour: 8,
    });
    expect(withDraw).toBeLessThan(noDraw);
  });

  it('recharges when heating is on', () => {
    const dt = 900;
    const out = stepDhwTank({
      tempC: 48,
      dtSeconds: dt,
      heatingOn: true,
      tank,
      drawCoolingCPerHour: 0,
    });
    expect(out).toBeGreaterThan(48);
  });
});
