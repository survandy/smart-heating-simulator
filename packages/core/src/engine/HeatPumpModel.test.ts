import { describe, it, expect } from 'vitest';
import { HeatPumpModel } from './HeatPumpModel.js';
import type { HeatPumpConfig } from './HeatPumpModel.js';

// Values copied verbatim from config/heat-pump.yaml
// Device: Bosch Compress 6000 4.5 LWM RF (ground source brine/water, scroll fixed compressor)
const TEST_PUMP_CONFIG: HeatPumpConfig = {
  capacity: {
    nominalHeatingKW: 4.8,
    minHeatingKW: 4.8, // fixed-output scroll compressor — no modulation
    maxHeatingKW: 4.8,
  },
  copTable: [
    {
      source: -5,
      points: [
        { flow: 35, cop: 3.5, outputKW: 4.4 },
        { flow: 45, cop: 2.8, outputKW: 4.2 },
        { flow: 55, cop: 2.2, outputKW: 4.0 },
      ],
    },
    {
      source: 0,
      points: [
        { flow: 35, cop: 4.2, outputKW: 4.8 }, // EN14511 B0/W35 reference condition
        { flow: 45, cop: 3.3, outputKW: 4.5 }, // EN14511 B0/W45
        { flow: 55, cop: 2.6, outputKW: 4.3 }, // interpolated estimate
      ],
    },
    {
      source: 5,
      points: [
        { flow: 35, cop: 4.8, outputKW: 5.0 },
        { flow: 45, cop: 3.7, outputKW: 4.8 },
        { flow: 55, cop: 2.9, outputKW: 4.6 },
      ],
    },
  ],
  // Underfloor heating weather compensation curve — flow temps 10–15°C lower than radiators
  weatherCompensation: [
    { outdoor: -25, flow: 42 },
    { outdoor: -15, flow: 38 },
    { outdoor: -5,  flow: 35 },
    { outdoor:   0, flow: 33 },
    { outdoor:   5, flow: 31 },
    { outdoor:  10, flow: 29 },
    { outdoor:  15, flow: 27 },
    { outdoor:  18, flow: 25 },
  ],
  // Horizontal collector at 1.2m depth — follows seasonal air temp with ~5 week lag
  groundLoop: {
    estimatedSourceTempC: {
      jan: -1, feb: -2, mar: -1, apr: 2,  may: 6,  jun: 10,
      jul: 12, aug: 11, sep: 8,  oct: 5,  nov: 2,  dec: 0,
    },
  },
  operatingLimits: {
    minRuntimeMinutes: 10,
    minOffTimeMinutes: 5,
    minEconomicCOP: 2.0, // below this COP the backup heater is more cost-effective
  },
};

const pump = new HeatPumpModel(TEST_PUMP_CONFIG);

describe('underfloor flow temperature', () => {
  it('returns flow 35°C at outdoor -5°C', () => {
    // Curve has exact point {outdoor: -5, flow: 35}
    expect(pump.getFlowTemp(-5)).toBeCloseTo(35, 0);
  });

  it('returns flow ~27°C at outdoor +15°C', () => {
    // Curve has exact point {outdoor: 15, flow: 27}
    const flow = pump.getFlowTemp(15);
    expect(flow).toBeGreaterThanOrEqual(25);
    expect(flow).toBeLessThanOrEqual(29);
  });

  it('clamps flow temperature to ≤42 for underfloor at extreme cold', () => {
    // Curve tops out at {outdoor: -25, flow: 42}; any colder stays at 42
    const flow = pump.getCurrentState(-30, 0, true, 'underfloor').flowTempC;
    expect(flow).toBeLessThanOrEqual(42);
  });
});

describe('horizontal collector source temperatures', () => {
  it('february source temp is -2°C (coldest point of year)', () => {
    // feb: -2 — ground has been losing heat since November
    expect(pump.getSourceTemp(1)).toBe(-2);
  });

  it('july source temp is +12°C (peak, collector recharged by summer)', () => {
    expect(pump.getSourceTemp(6)).toBe(12);
  });
});

describe('COP calculation with underfloor temps', () => {
  it('COP at source=0°C, flow=35°C matches EN14511 datasheet value 4.2', () => {
    // B0/W35 — official test condition, must match copTable exactly
    expect(pump.calcCOP(0, 35)).toBeCloseTo(4.2, 1);
  });

  it('COP at source=5°C is higher than at source=0°C (same flow temp)', () => {
    // Warmer brine → less work for compressor → better COP
    expect(pump.calcCOP(5, 35)).toBeGreaterThan(pump.calcCOP(0, 35));
  });

  it('february COP (source=-2°C) is below datasheet B0 value but above economic threshold', () => {
    // source=-2 interpolated between source=-5 (cop=3.5) and source=0 (cop=4.2)
    // ratio = 3/5 = 0.6 → cop = 3.5 + 0.6*(4.2-3.5) = 3.92
    const febCOP = pump.calcCOP(-2, 35);
    expect(febCOP).toBeLessThan(4.0);
    expect(febCOP).toBeGreaterThan(2.0); // above minEconomicCOP — pump should run
  });

  it('backup heater recommended when COP drops below minEconomicCOP=2.0', () => {
    expect(pump.isBackupRecommended(1.8, TEST_PUMP_CONFIG)).toBe(true);
    expect(pump.isBackupRecommended(2.5, TEST_PUMP_CONFIG)).toBe(false);
    // Boundary: equal is NOT below threshold
    expect(pump.isBackupRecommended(2.0, TEST_PUMP_CONFIG)).toBe(false);
  });
});
