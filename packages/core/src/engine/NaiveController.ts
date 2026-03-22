import type { Room, HeatPumpState, DecisionAction } from '@hc/shared';

type NaiveControllerConfig = {
  hysteresisC: number;
  minRuntimeMinutes: number;
  minOffTimeMinutes: number;
};

const DEFAULT_CONFIG: NaiveControllerConfig = {
  hysteresisC: 0.5,
  minRuntimeMinutes: 10,
  minOffTimeMinutes: 5,
};

/**
 * Baseline “Salus” thermostat: **fixed room setpoint 24/7** from each room’s `targetTempC`.
 * Does **not** apply night setback — unlike {@link ForecastAwareController}, which lowers
 * effective targets during configured night hours. That keeps A/B comparison fair: naive
 * always chases full comfort; smart may save energy via setback + forecast-aware flow.
 */
export class NaiveController {
  private readonly config: NaiveControllerConfig;

  /**
   * Salus-style **fixed** flow temperature — no weather compensation / no flow optimisation.
   *
   * Observed behaviour: room temp drops below setpoint → thermostat calls for heat → heat pump
   * runs at a **fixed design** flow. Radiator systems are often ~42 °C; underfloor is commonly
   * ~38–40 °C in practice (this value models the high fixed-temp case; tune for your UFH curve).
   *
   * Energy penalty vs smart control: COP at flow≈40 °C might be ~3.5 vs ~4.5 at a lower optimal
   * flow (~32 °C) for the same outdoor conditions. Use this value (not weather-compensation flow)
   * when simulating the naive / Salus heat pump output and COP.
   */
  readonly naiveFlowTempC = 42;

  constructor(config: Partial<NaiveControllerConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  evaluate(rooms: Room[], pump: HeatPumpState, now: Date): DecisionAction {
    const nowMs = now.getTime();

    // Compressor protection
    if (pump.running && pump.lastStartedAt !== null) {
      const runtimeMinutes = (nowMs - pump.lastStartedAt.getTime()) / 60_000;
      if (runtimeMinutes < this.config.minRuntimeMinutes) return 'HOLD';
    }

    if (!pump.running && pump.lastStoppedAt !== null) {
      const minutesSinceStop = (nowMs - pump.lastStoppedAt.getTime()) / 60_000;
      if (minutesSinceStop < this.config.minOffTimeMinutes) return 'HOLD';
    }

    // All rooms at or above target — skip pump start; solar/outdoor may be heating
    const allAboveTarget = rooms.every((r) => r.currentTempC >= r.targetTempC);
    if (allAboveTarget && !pump.running) return 'HOLD';

    // All rooms above target+1.5°C → STOP (wide upper hysteresis reduces cycles)
    const allRoomsWarm = rooms.every((r) => r.currentTempC > r.targetTempC + 1.5);
    if (pump.running && allRoomsWarm) return 'STOP';

    // Any room below target−1.0°C → START (wide lower hysteresis reduces cycles)
    const anyRoomCold = rooms.some((r) => r.currentTempC < r.targetTempC - 1.0);
    if (!pump.running && anyRoomCold) return 'START';

    return 'HOLD';
  }
}
