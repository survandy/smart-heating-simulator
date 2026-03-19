import type { WeatherPoint } from '@hc/shared';
import type { IWeatherProvider } from './providers/IWeatherProvider.js';
import { OpenMeteoProvider } from './providers/OpenMeteoProvider.js';
import { SimulatedProvider } from './providers/SimulatedProvider.js';

export type ForecastServiceConfig = {
  latitude: number;
  longitude: number;
  cacheTtlMinutes: number;
  fallbackToSimulated: boolean;
};

type Cache = {
  points: WeatherPoint[];
  fetchedAt: Date;
};

export class ForecastService {
  private cache: Cache | null = null;
  private readonly provider: IWeatherProvider;

  constructor(private readonly config: ForecastServiceConfig) {
    this.provider = new OpenMeteoProvider({
      latitude: config.latitude,
      longitude: config.longitude,
    });
  }

  private isCacheValid(): boolean {
    if (this.cache === null) return false;
    const ageMs = Date.now() - this.cache.fetchedAt.getTime();
    return ageMs <= this.config.cacheTtlMinutes * 60_000;
  }

  async getForecast(horizonHours = 24): Promise<WeatherPoint[]> {
    if (this.isCacheValid()) {
      return this.cache!.points.slice(0, horizonHours);
    }

    try {
      const points = await this.provider.getForecast(48);
      this.cache = { points, fetchedAt: new Date() };
      console.log(
        `[ForecastService] Fetched ${points.length} points from ${this.provider.name}`,
      );
      return points.slice(0, horizonHours);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(`[ForecastService] ${this.provider.name} failed: ${message}`);

      if (this.config.fallbackToSimulated) {
        console.warn('[ForecastService] Falling back to SimulatedProvider');
        const fallback = new SimulatedProvider();
        return fallback.getForecast(horizonHours);
      }

      throw err;
    }
  }

  async getCurrent(): Promise<WeatherPoint> {
    const points = await this.getForecast(1);
    return points[0];
  }

  getProviderName(): string {
    return this.provider.name;
  }

  invalidateCache(): void {
    this.cache = null;
  }
}
