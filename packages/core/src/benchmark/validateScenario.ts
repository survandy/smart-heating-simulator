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
}
