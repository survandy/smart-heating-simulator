import type { BenchmarkScenario } from './types.js';

export class BenchmarkScenarioValidationError extends Error {
  constructor(
    message: string,
    public readonly scenarioId?: string,
  ) {
    super(message);
    this.name = 'BenchmarkScenarioValidationError';
  }
}

/**
 * Structural checks so bad fixtures fail fast (tests + runner).
 * Does not validate physical consistency beyond horizon/forecast coverage.
 */
export function validateScenario(scenario: BenchmarkScenario): void {
  if (!scenario.id || typeof scenario.id !== 'string') {
    throw new BenchmarkScenarioValidationError('scenario.id is required');
  }
  if (!scenario.description) {
    throw new BenchmarkScenarioValidationError('scenario.description is required', scenario.id);
  }
  if (!(scenario.startTime instanceof Date) || Number.isNaN(scenario.startTime.getTime())) {
    throw new BenchmarkScenarioValidationError('scenario.startTime must be a valid Date', scenario.id);
  }
  if (!Number.isFinite(scenario.horizonHours) || scenario.horizonHours <= 0) {
    throw new BenchmarkScenarioValidationError('scenario.horizonHours must be > 0', scenario.id);
  }
  if (!Number.isFinite(scenario.dtMinutes) || scenario.dtMinutes <= 0) {
    throw new BenchmarkScenarioValidationError('scenario.dtMinutes must be > 0', scenario.id);
  }
  const steps = Math.floor((scenario.horizonHours * 60) / scenario.dtMinutes);
  if (steps < 1) {
    throw new BenchmarkScenarioValidationError('horizon/dt yields zero steps', scenario.id);
  }
  if (!Array.isArray(scenario.rooms) || scenario.rooms.length === 0) {
    throw new BenchmarkScenarioValidationError('scenario.rooms must be non-empty', scenario.id);
  }
  if (!Array.isArray(scenario.weatherForecast) || scenario.weatherForecast.length < 2) {
    throw new BenchmarkScenarioValidationError('weatherForecast needs at least 2 points', scenario.id);
  }
  if (!Array.isArray(scenario.priceForecast)) {
    throw new BenchmarkScenarioValidationError('priceForecast must be an array', scenario.id);
  }
  if (scenario.priceForecast.length > 0 && scenario.priceForecast.length < scenario.horizonHours) {
    throw new BenchmarkScenarioValidationError(
      `priceForecast length (${scenario.priceForecast.length}) < horizonHours (${scenario.horizonHours})`,
      scenario.id,
    );
  }

  if (scenario.dhw) {
    const { tank, drawProfile } = scenario.dhw;
    if (!(tank.minTempC < tank.targetTempC && tank.targetTempC < tank.maxTempC)) {
      throw new BenchmarkScenarioValidationError(
        'dhw.tank requires minTempC < targetTempC < maxTempC',
        scenario.id,
      );
    }
    if (!Number.isFinite(tank.heatingPowerKW) || tank.heatingPowerKW <= 0) {
      throw new BenchmarkScenarioValidationError('dhw.tank.heatingPowerKW must be > 0', scenario.id);
    }
    if (!Number.isFinite(tank.thermalMassKJperC) || tank.thermalMassKJperC <= 0) {
      throw new BenchmarkScenarioValidationError('dhw.tank.thermalMassKJperC must be > 0', scenario.id);
    }
    for (const w of drawProfile.windows) {
      if (
        !Number.isFinite(w.startMinuteUtc) ||
        !Number.isFinite(w.endMinuteUtc) ||
        w.startMinuteUtc < 0 ||
        w.startMinuteUtc > 1440 ||
        w.endMinuteUtc < 0 ||
        w.endMinuteUtc > 1440
      ) {
        throw new BenchmarkScenarioValidationError(
          'dhw.drawProfile windows must use start/end minute-of-day in [0, 1440]',
          scenario.id,
        );
      }
    }
  }
}
