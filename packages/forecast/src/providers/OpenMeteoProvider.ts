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
const ARCHIVE_URL = 'https://archive-api.open-meteo.com/v1/archive';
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
      forecast_days: '7',
      timezone: 'Europe/Tallinn',
    });
    return `${BASE_URL}?${params.toString()}`;
  }

  private mapResponse(raw: OpenMeteoResponse): WeatherPoint[] {
    // Store the raw time string as-is ("2026-03-20T14:00" in Tallinn local time).
    // We do NOT convert to Date here because Node.js parses bare ISO strings
    // without a timezone suffix as UTC, causing a 2–3 hour offset for Tallinn.
    return raw.hourly.time.map((timeStr, i) => ({
      timestamp: timeStr,
      outdoorTempC: raw.hourly.temperature_2m[i] ?? 0,
      windSpeedKph: raw.hourly.windspeed_10m[i] ?? 0,
      cloudCoverPercent: raw.hourly.cloudcover[i] ?? 0,
      precipitationMm: raw.hourly.precipitation[i] ?? 0,
      solarIrradianceWm2: raw.hourly.shortwave_radiation[i] ?? 0,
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

  /**
   * Historical hourly archive (YYYY-MM-DD, Europe/Tallinn). Not cached — archive is immutable.
   */
  async getHistoricalForecast(
    startDate: string,
    endDate: string,
  ): Promise<WeatherPoint[]> {
    const url =
      `${ARCHIVE_URL}?latitude=${this.config.latitude}` +
      `&longitude=${this.config.longitude}` +
      `&start_date=${encodeURIComponent(startDate)}` +
      `&end_date=${encodeURIComponent(endDate)}` +
      `&hourly=${HOURLY_PARAMS}` +
      '&timezone=Europe/Tallinn';
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(
        `OpenMeteo archive API error: ${response.status} ${response.statusText}`,
      );
    }
    const data = (await response.json()) as OpenMeteoResponse;
    if (!data.hourly?.time?.length) {
      throw new Error('OpenMeteo archive: empty hourly data');
    }
    return this.mapResponse(data);
  }

  async getCurrent(): Promise<WeatherPoint> {
    const points = await this.getForecast(168);

    // Build a target string "YYYY-MM-DDTHH:MM" in Tallinn local time.
    // This matches the raw strings stored by mapResponse(), avoiding any
    // Date-parsing timezone ambiguity.
    const now = new Date();
    const tallinnDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Tallinn',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now); // "2026-03-20"

    const tallinnHour = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Tallinn',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(now); // "14:00"

    // API points are on the hour ("T13:00"), truncate wall-clock minutes to "HH:00".
    const tallinnHourOnly = tallinnHour.substring(0, 2); // "13" from "13:57"
    const targetTimeStr = `${tallinnDate}T${tallinnHourOnly}:00`; // "2026-03-20T13:00"

    const match = points.find((p) => String(p.timestamp).startsWith(targetTimeStr));
    if (match) return match;

    // Fallback: find closest point by numeric ms distance.
    // Append ":00+02:00" so new Date() parses the Tallinn string unambiguously.
    const targetMs = new Date(targetTimeStr + ':00+02:00').getTime();
    return points.reduce((prev, curr) => {
      const prevMs = new Date(String(prev.timestamp) + ':00+02:00').getTime();
      const currMs = new Date(String(curr.timestamp) + ':00+02:00').getTime();
      return Math.abs(currMs - targetMs) < Math.abs(prevMs - targetMs) ? curr : prev;
    });
  }
}
