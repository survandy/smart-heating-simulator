import type { WeatherPoint } from '@hc/shared';

export interface IWeatherProvider {
  /** Returns current conditions + forecast for the next horizonHours */
  getForecast(horizonHours: number): Promise<WeatherPoint[]>;
  /** Returns only current conditions (first point of the forecast) */
  getCurrent(): Promise<WeatherPoint>;
  readonly name: string;
}
