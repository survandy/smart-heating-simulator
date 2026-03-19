import type { WeatherPoint } from '@hc/shared';
import type { IWeatherProvider } from './IWeatherProvider.js';

interface OpenMeteoResponse {
  hourly: {
    time: string[];
    temperature_2m: number[];
    windspeed_10m: number[];
    cloudcover: number[];
    precipitation: number[];
    shortwave_radiation: number[];
  };
}

type ProviderConfig = {
  latitude: number;
  longitude: number;
};

const BASE_URL = 'https://api.open-meteo.com/v1/forecast';
const HOURLY_PARAMS =
  'temperature_2m,windspeed_10m,cloudcover,precipitation,shortwave_radiation';

export class OpenMeteoProvider implements IWeatherProvider {
  readonly name = 'OpenMeteo';

  constructor(private readonly config: ProviderConfig) {}

  private buildUrl(): string {
    const params = new URLSearchParams({
      latitude: String(this.config.latitude),
      longitude: String(this.config.longitude),
      hourly: HOURLY_PARAMS,
      current_weather: 'true',
      forecast_days: '2',
      timezone: 'Europe/Tallinn',
    });
    return `${BASE_URL}?${params.toString()}`;
  }

  private mapResponse(raw: OpenMeteoResponse): WeatherPoint[] {
    return raw.hourly.time.map((timeStr, i) => ({
      timestamp: new Date(timeStr),
      outdoorTempC: raw.hourly.temperature_2m[i],
      windSpeedKph: raw.hourly.windspeed_10m[i],
      cloudCoverPercent: raw.hourly.cloudcover[i],
      precipitationMm: raw.hourly.precipitation[i],
      solarIrradianceWm2: raw.hourly.shortwave_radiation[i],
    }));
  }

  async getForecast(horizonHours: number): Promise<WeatherPoint[]> {
    const response = await fetch(this.buildUrl());
    if (!response.ok) {
      throw new Error(
        `OpenMeteo API error: ${response.status} ${response.statusText}`,
      );
    }
    const data = (await response.json()) as OpenMeteoResponse;
    return this.mapResponse(data).slice(0, horizonHours);
  }

  async getCurrent(): Promise<WeatherPoint> {
    const points = await this.getForecast(1);
    return points[0];
  }
}
