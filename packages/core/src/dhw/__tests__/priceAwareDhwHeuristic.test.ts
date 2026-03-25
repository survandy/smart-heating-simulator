import type { PricePoint } from '@hc/forecast';
import { NordPoolProvider } from '@hc/forecast';
import { describe, expect, it } from 'vitest';
import { decidePriceAwareDhw } from '../priceAwareDhwHeuristic.js';
import type { DhwDrawProfile, DhwTankConfig } from '../types.js';

const tank: DhwTankConfig = {
  minTempC: 42,
  targetTempC: 50,
  maxTempC: 58,
  heatingPowerKW: 2,
  thermalMassKJperC: 840,
  coldWaterTempC: 10,
  standbyLossCPerHour: 0.4,
};

const emptyDraw: DhwDrawProfile = { windows: [] };

function annotatePrices(points: PricePoint[]): PricePoint[] {
  const { cheap, expensive } = NordPoolProvider.calcThresholds(points);
  return points.map((p) => ({
    ...p,
    isCheap: p.priceEurKwh <= cheap,
    isExpensive: p.priceEurKwh >= expensive,
  }));
}

describe('decidePriceAwareDhw', () => {
  it('defers expensive reheating when reserve is sufficient and cheap hour is soon', () => {
    const day0 = new Date(Date.UTC(2026, 0, 20, 8, 0, 0, 0));
    const prices = annotatePrices(
      Array.from({ length: 24 }, (_, h) => ({
        timestamp: new Date(Date.UTC(2026, 0, 20, h, 0, 0, 0)),
        priceEurMwh: h < 10 || h >= 18 ? 280 : 40,
        priceEurKwh: h < 10 || h >= 18 ? 0.28 : 0.04,
        isCheap: false,
        isExpensive: false,
      })),
    );
    const now = new Date(Date.UTC(2026, 0, 20, 8, 0, 0, 0));
    const d = decidePriceAwareDhw({
      tempC: 49,
      tank,
      now,
      simPrices: prices,
      drawProfile: emptyDraw,
    });
    expect(d.deferredDueToCheapWindow).toBe(true);
    expect(d.heatingRequested).toBe(false);
    expect(d.minutesToNextCheapWindow).not.toBeNull();
  });

  it('forces heating when near minimum reserve regardless of price', () => {
    const prices = annotatePrices(
      Array.from({ length: 24 }, (_, h) => ({
        timestamp: new Date(Date.UTC(2026, 0, 21, h, 0, 0, 0)),
        priceEurMwh: 400,
        priceEurKwh: 0.4,
        isCheap: false,
        isExpensive: false,
      })),
    );
    const now = new Date(Date.UTC(2026, 0, 21, 12, 0, 0, 0));
    const d = decidePriceAwareDhw({
      tempC: tank.minTempC + 1,
      tank,
      now,
      simPrices: prices,
      drawProfile: emptyDraw,
    });
    expect(d.forcedDueToLowDhwReserve).toBe(true);
    expect(d.heatingRequested).toBe(true);
    expect(d.deferredDueToCheapWindow).toBe(false);
  });

  it('is deterministic for identical inputs', () => {
    const prices = annotatePrices(
      Array.from({ length: 12 }, (_, h) => ({
        timestamp: new Date(Date.UTC(2026, 1, 1, h, 0, 0, 0)),
        priceEurMwh: 100,
        priceEurKwh: 0.1,
        isCheap: false,
        isExpensive: false,
      })),
    );
    const now = new Date(Date.UTC(2026, 1, 1, 3, 0, 0, 0));
    const a = decidePriceAwareDhw({
      tempC: 46,
      tank,
      now,
      simPrices: prices,
      drawProfile: emptyDraw,
    });
    const b = decidePriceAwareDhw({
      tempC: 46,
      tank,
      now,
      simPrices: prices,
      drawProfile: emptyDraw,
    });
    expect(a).toEqual(b);
  });
});
