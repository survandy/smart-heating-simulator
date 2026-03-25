/** Hourly Nord Pool / Elering day-ahead price (Estonia zone `ee`). */
export interface PricePoint {
  timestamp: Date;
  /** Raw from API — €/MWh */
  priceEurMwh: number;
  priceEurKwh: number;
  isCheap: boolean;
  isExpensive: boolean;
}

interface EleringPriceRow {
  timestamp: number;
  price: number;
}

interface EleringNpsResponse {
  data?: {
    ee?: EleringPriceRow[];
  };
}

type CachedPrices = {
  data: PricePoint[];
  fetchedAt: number;
};

export class NordPoolProvider {
  private static readonly ELERING_API = 'https://dashboard.elering.ee/api/nps/price';
  private static readonly CACHE_TTL_MS = 30 * 60 * 1000;

  private readonly cache = new Map<string, CachedPrices>();

  /**
   * Quartile thresholds from **one** period only (e.g. simulation window).
   * Pass only `PricePoint`s that belong to that period — do not mix buffers or unrelated ranges.
   */
  static calcThresholds(prices: readonly PricePoint[]): { cheap: number; expensive: number } {
    const sorted = [...prices].map((p) => p.priceEurKwh).sort((a, b) => a - b);
    if (sorted.length === 0) {
      return { cheap: 0, expensive: 0 };
    }
    const p25 = sorted[Math.floor(sorted.length * 0.25)]!;
    const p75 = sorted[Math.floor(sorted.length * 0.75)]!;

    const spread = p75 - p25;
    if (spread < 0.03) {
      console.log(
        '[NordPool] price spread too small for optimization:',
        spread.toFixed(3),
        '€/kWh — disabling price shift',
      );
      return { cheap: -999, expensive: 999 };
    }

    return { cheap: p25, expensive: p75 };
  }

  async getPrices(startDate: Date, endDate: Date): Promise<PricePoint[]> {
    const cacheKey = startDate.toISOString() + endDate.toISOString();
    const cached = this.cache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < NordPoolProvider.CACHE_TTL_MS) {
      return cached.data;
    }

    const url =
      `${NordPoolProvider.ELERING_API}?start=${encodeURIComponent(startDate.toISOString())}` +
      `&end=${encodeURIComponent(endDate.toISOString())}`;
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Elering NPS API error: ${response.status} ${response.statusText}`);
    }

    const json = (await response.json()) as EleringNpsResponse;
    const rows = json.data?.ee;
    if (!Array.isArray(rows)) {
      throw new Error('Elering NPS API: missing or invalid data.ee array');
    }

    const preliminary: PricePoint[] = rows.map((p) => {
      const priceEurKwh = p.price / 1000;
      return {
        timestamp: new Date(p.timestamp * 1000),
        priceEurMwh: p.price,
        priceEurKwh,
        isCheap: false,
        isExpensive: false,
      };
    });

    const { cheap, expensive } = NordPoolProvider.calcThresholds(preliminary);
    const points: PricePoint[] = preliminary.map((p) => ({
      ...p,
      isCheap: p.priceEurKwh <= cheap,
      isExpensive: p.priceEurKwh >= expensive,
    }));

    const horizonHours = Math.max(1, Math.ceil((endDate.getTime() - startDate.getTime()) / 3_600_000));
    console.log(`[NordPool] requested ${horizonHours}h, got ${points.length} price points`);
    if (points.length < horizonHours) {
      console.warn(
        `[NordPool] fewer hourly points than requested window (${points.length} < ${horizonHours}) — using available data only`,
      );
    }

    this.cache.set(cacheKey, { data: points, fetchedAt: Date.now() });
    return points;
  }

  /**
   * Price active at `time`: the point with the latest `timestamp` that is still `<= time`
   * (hourly Nord Pool slots apply from each hour boundary until the next).
   */
  getPriceAt(prices: PricePoint[], time: Date): PricePoint | null {
    const active = prices
      .filter((p) => p.timestamp <= time)
      .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());

    return active[0] ?? null;
  }

  /** Prices with `timestamp` in `[from, from + hours)`. */
  getUpcoming(prices: PricePoint[], from: Date, hours: number): PricePoint[] {
    const end = new Date(from.getTime() + hours * 3600 * 1000);
    return prices.filter((p) => p.timestamp >= from && p.timestamp < end);
  }

  /**
   * Minutes from `now` until the start of the next hourly slot that is marked `isCheap`.
   * If the active price at `now` is already cheap, returns `0`.
   * If no cheaper hour exists in `prices` after `now`, returns `null`.
   */
  minutesUntilNextCheapHour(prices: readonly PricePoint[], now: Date): number | null {
    if (prices.length === 0) return null;
    const sorted = [...prices].sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
    const active = this.getPriceAt(sorted, now);
    if (active?.isCheap === true) return 0;

    const nowMs = now.getTime();
    for (const p of sorted) {
      if (p.timestamp.getTime() <= nowMs) continue;
      if (p.isCheap) {
        return Math.max(0, (p.timestamp.getTime() - nowMs) / 60_000);
      }
    }
    return null;
  }

  /**
   * Minutes until the next hourly slot marked `isExpensive`, or `0` if the active hour is expensive.
   */
  minutesUntilNextExpensiveHour(prices: readonly PricePoint[], now: Date): number | null {
    if (prices.length === 0) return null;
    const sorted = [...prices].sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
    const active = this.getPriceAt(sorted, now);
    if (active?.isExpensive === true) return 0;

    const nowMs = now.getTime();
    for (const p of sorted) {
      if (p.timestamp.getTime() <= nowMs) continue;
      if (p.isExpensive) {
        return Math.max(0, (p.timestamp.getTime() - nowMs) / 60_000);
      }
    }
    return null;
  }
}

export const nordPoolProvider = new NordPoolProvider();
