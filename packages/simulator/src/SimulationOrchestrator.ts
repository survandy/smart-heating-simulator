import type {
  Room,
  HeatPumpState,
  WeatherPoint,
  SimulationSnapshot,
  DecisionFrame,
} from '@hc/shared';
import {
  ThermalModel,
  HeatPumpModel,
  createDefaultLivePolicy,
  controlDecisionToDecisionFrame,
} from '@hc/core';
import type { EngineConfig, HeatPumpConfig, HeatingControlPolicy, ControlDecision } from '@hc/core';
import { ForecastService } from '@hc/forecast';

/** Default simulation epoch if `initialSimTime` is not configured (wall-clock–neutral). */
export const DEFAULT_INITIAL_SIM_TIME = new Date(Date.UTC(2024, 5, 1, 6, 0, 0, 0));

export type OrchestratorConfig = {
  engineConfig: EngineConfig;
  heatPumpConfig: HeatPumpConfig;
  /** Nominal output used for heat distribution before first physics tick */
  pumpOutputKW: number;
  /** How often (ms) the orchestrator fires a simulation tick */
  tickIntervalMs: number;
  /** Re-fetch forecast after this many *simulated* minutes since the last fetch */
  forecastRefreshMinutes: number;
  /**
   * Explicit simulation clock; control and physics use this, advanced by `simulationStepSeconds` each tick.
   * When omitted, {@link DEFAULT_INITIAL_SIM_TIME} is used so runs do not depend on machine time.
   */
  initialSimTime?: Date;
};

const SIMULATION_STEP_SECONDS = 900;

export class SimulationOrchestrator {
  private readonly thermalModel: ThermalModel;
  private readonly controlPolicy: HeatingControlPolicy;
  private readonly heatPumpModel: HeatPumpModel;

  private cachedForecast: WeatherPoint[] = [];
  /** Simulated instant when forecast was last refreshed (not wall clock). */
  private lastForecastFetchSimTime: Date | null = null;

  private simTime: Date;

  private rooms: Room[];
  private pumpState: HeatPumpState;
  private lastSnapshot: SimulationSnapshot | null = null;
  private lastDecision: DecisionFrame | null = null;

  private tickTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly forecastService: ForecastService,
    private readonly config: OrchestratorConfig,
    rooms: Room[],
    initialPumpState: HeatPumpState,
    controlPolicy?: HeatingControlPolicy,
  ) {
    this.thermalModel = new ThermalModel();
    this.heatPumpModel = new HeatPumpModel(config.heatPumpConfig);
    this.controlPolicy =
      controlPolicy ??
      createDefaultLivePolicy({
        thermalModel: this.thermalModel,
        engineConfig: config.engineConfig,
        heatPumpModel: this.heatPumpModel,
      });
    // Ensure every room starts with a meaningful temperature.
    // currentTempC is set from initialTempC by the config loader; fall back to
    // targetTempC here as a safety guard if it arrives as 0 or unset.
    this.rooms = rooms.map((r) => ({
      ...r,
      currentTempC: r.currentTempC || r.targetTempC,
    }));
    this.pumpState = initialPumpState;
    this.simTime = config.initialSimTime ?? DEFAULT_INITIAL_SIM_TIME;

    console.log('[SimulationOrchestrator] room UA coefficients:',
      this.rooms.map((r) => `${r.id}=${r.uaCoefficient}`),
    );

    // Populate COP/flow/source with real physics before the first tick.
    // Fire-and-forget — non-fatal if forecast is unavailable at startup.
    void this.initPumpState();
  }

  // ── Public API ─────────────────────────────────────────────────────────────

  start(): void {
    if (this.tickTimer !== null) return;
    this.tickTimer = setInterval(() => {
      void this.tick();
    }, this.config.tickIntervalMs);
    console.log('[SimulationOrchestrator] Started');
  }

  stop(): void {
    if (this.tickTimer !== null) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    console.log('[SimulationOrchestrator] Stopped');
  }

  getLastSnapshot(): SimulationSnapshot | null {
    return this.lastSnapshot;
  }

  getRooms(): Room[] {
    return this.rooms;
  }

  updateRooms(rooms: Room[]): void {
    this.rooms = rooms;
  }

  updatePumpState(state: HeatPumpState): void {
    this.pumpState = state;
  }

  // ── Core tick ──────────────────────────────────────────────────────────────

  async tick(): Promise<void> {
    const now = this.simTime;

    await this.refreshForecastIfNeeded(now);

    const currentWeather = await this.forecastService.getCurrent();

    // Advance thermal model one 15-minute step per tick.
    // Heat is distributed by floor area — underfloor heating delivers heat
    // proportionally to the area of each room's loop, not its thermal mass.
    const dtSeconds = SIMULATION_STEP_SECONDS;
    const totalArea = this.rooms.reduce((sum, r) => sum + r.floorAreaM2, 0);
    // Use live outputKW from physics model; fall back to nominal if pump is off.
    const activeOutputKW = this.pumpState.running
      ? this.pumpState.outputKW
      : 0;

    const updatedRooms = this.rooms.map((room) => {
      const heatInputKW = this.pumpState.running
        ? activeOutputKW * (room.floorAreaM2 / totalArea)
        : 0;

      const newTemp = this.thermalModel.stepRoom(
        room,
        heatInputKW,
        currentWeather.outdoorTempC,
        currentWeather.solarIrradianceWm2,
        0,
        dtSeconds,
      );

      return { ...room, currentTempC: newTemp };
    });

    this.rooms = updatedRooms;

    // Control loop — evaluate and potentially change pump state
    const controlDecision = this.controlPolicy.evaluate({
      now,
      rooms: this.rooms,
      pump: this.pumpState,
      weatherForecast: this.cachedForecast,
    });

    this.lastDecision = controlDecisionToDecisionFrame(controlDecision, now);
    this.applyDecision(controlDecision, now);

    // Refresh pump physics unconditionally every tick.
    // outputKW is zeroed when not running; currentCOP shows potential COP at
    // current outdoor conditions even in standby — useful for the dashboard.
    const month = now.getUTCMonth();
    const { cop, outputKW: potentialKW, flowTempC, sourceTempC } =
      this.heatPumpModel.getCurrentState(
        currentWeather.outdoorTempC,
        month,
        this.pumpState.running,
      );
    this.pumpState = {
      ...this.pumpState,
      outdoorTempC: currentWeather.outdoorTempC,
      currentCOP: cop,
      outputKW: this.pumpState.running ? potentialKW : 0,
      flowTempC,
      sourceTempC,
    };

    this.lastSnapshot = {
      simTime: now,
      rooms: this.rooms,
      heatPumpState: this.pumpState,
      outdoorTempC: currentWeather.outdoorTempC,
      solarIrradianceWm2: currentWeather.solarIrradianceWm2,
      lastDecision: this.lastDecision,
    };

    this.simTime = new Date(this.simTime.getTime() + SIMULATION_STEP_SECONDS * 1000);
  }

  // ── Private helpers ────────────────────────────────────────────────────────

  /** Fetches current weather and seeds pumpState with real physics values. */
  private async initPumpState(): Promise<void> {
    try {
      const w = await this.forecastService.getCurrent();
      const month = this.simTime.getUTCMonth();
      const { cop, flowTempC, sourceTempC } =
        this.heatPumpModel.getCurrentState(w.outdoorTempC, month, false);
      this.pumpState = {
        ...this.pumpState,
        outdoorTempC: w.outdoorTempC,
        currentCOP: cop,
        outputKW: 0,   // pump starts off
        flowTempC,
        sourceTempC,
      };
      console.log(
        `[SimulationOrchestrator] Initial pump state: outdoor=${w.outdoorTempC}°C COP=${cop.toFixed(2)} flow=${flowTempC}°C`,
      );
    } catch (err) {
      console.warn('[SimulationOrchestrator] initPumpState failed (non-fatal):', err);
    }
  }

  private async refreshForecastIfNeeded(atSimTime: Date): Promise<void> {
    const staleMs = this.config.forecastRefreshMinutes * 60_000;
    const needsRefresh =
      this.lastForecastFetchSimTime === null ||
      atSimTime.getTime() - this.lastForecastFetchSimTime.getTime() >= staleMs;

    if (!needsRefresh) return;

    this.cachedForecast = await this.forecastService.getForecast(48);
    this.lastForecastFetchSimTime = atSimTime;
    console.log(
      `[SimulationOrchestrator] Forecast refreshed: ${this.cachedForecast.length} points from ${this.forecastService.getProviderName()}`,
    );
  }

  private applyDecision(decision: ControlDecision, now: Date): void {
    if (decision.action === 'START' && !this.pumpState.running) {
      // Set running=true first, then immediately compute real physics so the
      // snapshot already carries accurate outputKW / COP / flowTempC.
      this.pumpState = {
        ...this.pumpState,
        running: true,
        lastStartedAt: now,
        cycleCount: this.pumpState.cycleCount + 1,
      };
      const outdoorTempC = this.lastSnapshot?.outdoorTempC ?? 0;
      this.pumpState = this.calcPumpPerformance(outdoorTempC, now);
      console.log(`[SimulationOrchestrator] Pump START — ${decision.reason}: ${decision.explanation}`);
    } else if (decision.action === 'STOP' && this.pumpState.running) {
      this.pumpState = {
        ...this.pumpState,
        running: false,
        lastStoppedAt: now,
        outputKW: 0,
        currentCOP: 0,
      };
      console.log(`[SimulationOrchestrator] Pump STOP — ${decision.reason}: ${decision.explanation}`);
    }
  }

  /** Calls HeatPumpModel.getCurrentState() and merges results into pumpState. */
  private calcPumpPerformance(outdoorTempC: number, now: Date): HeatPumpState {
    const month = now.getUTCMonth();
    const { flowTempC, sourceTempC, cop, outputKW } =
      this.heatPumpModel.getCurrentState(outdoorTempC, month, true);

    return {
      ...this.pumpState,
      running: true,
      outputKW,
      currentCOP: cop,
      flowTempC,
      sourceTempC,
    };
  }
}
