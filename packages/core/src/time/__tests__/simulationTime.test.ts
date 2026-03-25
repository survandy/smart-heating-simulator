import { describe, it, expect, vi } from 'vitest';
import type { WeatherPoint } from '@hc/shared';
import { filterForecastFromSimTime, weatherPointTimeMs } from '../simulationTime.js';

describe('weatherPointTimeMs', () => {
  it('parses 16-char Open-Meteo local stamps as Europe/Tallinn', () => {
    const p: WeatherPoint = {
      timestamp: '2025-03-15T12:00',
      outdoorTempC: 0,
      windSpeedKph: 0,
      cloudCoverPercent: 0,
      precipitationMm: 0,
      solarIrradianceWm2: 0,
    };
    const ms = weatherPointTimeMs(p);
    expect(new Date(ms).toISOString()).toBe('2025-03-15T10:00:00.000Z');
  });

  it('parses full ISO with Z unchanged', () => {
    const p: WeatherPoint = {
      timestamp: '2025-03-15T12:00:00.000Z',
      outdoorTempC: 0,
      windSpeedKph: 0,
      cloudCoverPercent: 0,
      precipitationMm: 0,
      solarIrradianceWm2: 0,
    };
    expect(weatherPointTimeMs(p)).toBe(new Date('2025-03-15T12:00:00.000Z').getTime());
  });

  it('accepts Date instances', () => {
    const d = new Date('2024-01-01T00:00:00.000Z');
    const p: WeatherPoint = {
      timestamp: d,
      outdoorTempC: 0,
      windSpeedKph: 0,
      cloudCoverPercent: 0,
      precipitationMm: 0,
      solarIrradianceWm2: 0,
    };
    expect(weatherPointTimeMs(p)).toBe(d.getTime());
  });
});

describe('filterForecastFromSimTime', () => {
  it('keeps points within tolerance before simTime', () => {
    const simTime = new Date('2025-03-15T12:00:00.000Z');
    const pts: WeatherPoint[] = [
      {
        timestamp: '2025-03-15T11:30:00.000Z',
        outdoorTempC: 1,
        windSpeedKph: 0,
        cloudCoverPercent: 0,
        precipitationMm: 0,
        solarIrradianceWm2: 0,
      },
      {
        timestamp: '2025-03-15T10:20:00.000Z',
        outdoorTempC: 2,
        windSpeedKph: 0,
        cloudCoverPercent: 0,
        precipitationMm: 0,
        solarIrradianceWm2: 0,
      },
    ];
    const tol = 45 * 60_000;
    const out = filterForecastFromSimTime(pts, simTime, tol);
    expect(out).toHaveLength(1);
    expect(out[0]!.outdoorTempC).toBe(1);
  });
});

describe('determinism guard', () => {
  it('weather lookups do not call Date.now', () => {
    const spy = vi.spyOn(Date, 'now').mockReturnValue(9_999_999_999_999);
    try {
      const p: WeatherPoint = {
        timestamp: '2025-06-01T06:00:00.000Z',
        outdoorTempC: 0,
        windSpeedKph: 0,
        cloudCoverPercent: 0,
        precipitationMm: 0,
        solarIrradianceWm2: 0,
      };
      expect(weatherPointTimeMs(p)).toBe(new Date('2025-06-01T06:00:00.000Z').getTime());
      filterForecastFromSimTime([p], new Date('2025-06-01T07:00:00.000Z'), 30 * 60_000);
    } finally {
      spy.mockRestore();
    }
  });
});
