import type { WeatherPoint } from '@hc/shared';
import type { IWeatherProvider } from './IWeatherProvider.js';

// Tallinn mean monthly temperatures °C (Jan=0 … Dec=11)
const MONTHLY_BASE_TEMP_C = [-5, -5, -1, 5, 11, 15, 17, 16, 11, 6, 1, -3] as const;

// Peak solar irradiance W/m² at solar noon by month (linear interpolation used below)
const MONTHLY_PEAK_SOLAR_WM2 = [80, 130, 260, 390, 500, 600, 580, 490, 360, 220, 100, 60] as const;

const DIURNAL_AMPLITUDE_C = 4;
const PEAK_HOUR_UTC = 14; // local solar noon ≈ 14:00 EET (UTC+2 offset absorbed here)
const TWO_PI = 2 * Math.PI;

export class SimulatedProvider implements IWeatherProvider {
  readonly name = 'Simulated';

  private readonly baseTime: Date;

  constructor(baseTime?: Date) {
    this.baseTime = baseTime ?? new Date();
  }

  private generatePoint(t: Date): WeatherPoint {
    const month = t.getUTCMonth(); // 0–11
    const hourUtc = t.getUTCHours();

    // ── Temperature ────────────────────────────────────────────────────────
    const monthlyBase = MONTHLY_BASE_TEMP_C[month];
    const diurnal = DIURNAL_AMPLITUDE_C * Math.cos((TWO_PI * (hourUtc - PEAK_HOUR_UTC)) / 24);
    const noise = (Math.random() - 0.5) * 3; // ±1.5°C
    const outdoorTempC = monthlyBase + diurnal + noise;

    // ── Wind ───────────────────────────────────────────────────────────────
    const windSpeedKph = Math.max(0, 10 + (Math.random() - 0.5) * 16);

    // ── Cloud cover ────────────────────────────────────────────────────────
    const cloudCoverPercent = Math.random() * 100;

    // ── Precipitation ──────────────────────────────────────────────────────
    const precipitationMm = Math.random() > 0.85 ? 0.5 + Math.random() * 4.5 : 0;

    // ── Solar irradiance ──────────────────────────────────────────────────
    const solarIrradianceWm2 = this.calcSolar(month, hourUtc, cloudCoverPercent);

    return {
      timestamp: t,
      outdoorTempC,
      windSpeedKph,
      cloudCoverPercent,
      precipitationMm,
      solarIrradianceWm2,
    };
  }

  private calcSolar(month: number, hourUtc: number, cloudCoverPercent: number): number {
    // Approximate astronomical sunrise/sunset for Tallinn (59.4°N)
    // Day-length varies from ~6h (Dec) to ~18h (Jun) — interpolate simply via month
    const minDayH = 6;  // December
    const maxDayH = 18; // June
    // Peak summer is month 5 (June), shift month index to peak at 5
    const dayLengthH = minDayH + (maxDayH - minDayH) * 0.5 * (1 - Math.cos((TWO_PI * month) / 12));
    const sunriseH = 12 - dayLengthH / 2;
    const sunsetH  = 12 + dayLengthH / 2;

    if (hourUtc <= sunriseH || hourUtc >= sunsetH) return 0;

    // Solar elevation angle (simplified sinusoidal within daylight window)
    const solarAngle = Math.PI * (hourUtc - sunriseH) / (sunsetH - sunriseH);
    const elevationFactor = Math.sin(solarAngle); // 0→1→0 across the day

    // Peak irradiance interpolated by month (peaks in June = month 5)
    const peakWm2 = MONTHLY_PEAK_SOLAR_WM2[month];

    // Cloud attenuation: thick overcast reduces irradiance by up to 75%
    const cloudFactor = 1 - (cloudCoverPercent / 100) * 0.75;

    return Math.max(0, peakWm2 * elevationFactor * cloudFactor);
  }

  getForecast(horizonHours: number): Promise<WeatherPoint[]> {
    const points: WeatherPoint[] = [];
    for (let i = 0; i < horizonHours; i++) {
      const t = new Date(this.baseTime.getTime() + i * 3_600_000);
      points.push(this.generatePoint(t));
    }
    return Promise.resolve(points);
  }

  getCurrent(): Promise<WeatherPoint> {
    return this.getForecast(1).then((p) => p[0]);
  }
}
