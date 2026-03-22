import type { WeatherPoint } from '@hc/shared';
import type { IWeatherProvider } from './providers/IWeatherProvider.js';
import { OpenMeteoProvider } from './providers/OpenMeteoProvider.js';
import { SimulatedProvider } from './providers/SimulatedProvider.js';

export type ForecastServiceConfig = {
  latitude: number;
  longitude: number;
  locationName?: string;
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
  private readonly openMeteo: OpenMeteoProvider;

  constructor(private readonly config: ForecastServiceConfig) {
    this.openMeteo = new OpenMeteoProvider({
      latitude: config.latitude,
      longitude: config.longitude,
    });
    this.provider = this.openMeteo;
  }

  /** Historical hourly archive (Open-Meteo); dates YYYY-MM-DD in Europe/Tallinn. */
  async getHistoricalForecast(startDate: string, endDate: string): Promise<WeatherPoint[]> {
    return this.openMeteo.getHistoricalForecast(startDate, endDate);
  }

  private isCacheValid(): boolean {
    if (this.cache === null) return false;
    const ageMs = Date.now() - this.cache.fetchedAt.getTime();
    return ageMs <= this.config.cacheTtlMinutes * 60_000;
  }

  async getForecast(horizonHours = 168): Promise<WeatherPoint[]> {
    if (this.isCacheValid()) {
      return this.cache!.points.slice(0, Math.min(horizonHours, this.cache!.points.length));
    }

    try {
      const points = await this.provider.getForecast(168);
      this.cache = { points, fetchedAt: new Date() };
      console.log(
        `[ForecastService] Fetched ${points.length} points from ${this.provider.name}`,
      );
      return points.slice(0, Math.min(horizonHours, points.length));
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
    return this.provider.getCurrent();
  }

  getProviderName(): string {
    return this.provider.name;
  }

  getLocationName(): string | undefined {
    return this.config.locationName;
  }

  invalidateCache(): void {
    this.cache = null;
  }
}
