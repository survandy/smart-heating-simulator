import type {
  Room,
  HeatPumpState,
  WeatherPoint,
  SimulationSnapshot,
  DecisionFrame,
} from '@hc/shared';
import { ThermalModel, DecisionEngine } from '@hc/core';
import type { EngineConfig } from '@hc/core';
import { ForecastService } from '@hc/forecast';

export type OrchestratorConfig = {
  engineConfig: EngineConfig;
  pumpOutputKW: number;
  /** How often (ms) the orchestrator fires a simulation tick */
  tickIntervalMs: number;
  /** Re-fetch forecast from provider after this many minutes */
  forecastRefreshMinutes: number;
};

export class SimulationOrchestrator {
  private readonly thermalModel: ThermalModel;
  private readonly decisionEngine: DecisionEngine;

  private cachedForecast: WeatherPoint[] = [];
  private forecastFetchedAt: Date | null = null;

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
  ) {
    this.thermalModel = new ThermalModel();
    this.decisionEngine = new DecisionEngine(this.thermalModel, config.engineConfig);
    this.rooms = rooms;
    this.pumpState = initialPumpState;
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

  updateRooms(rooms: Room[]): void {
    this.rooms = rooms;
  }

  updatePumpState(state: HeatPumpState): void {
    this.pumpState = state;
  }

  // ── Core tick ──────────────────────────────────────────────────────────────

  async tick(): Promise<void> {
    const now = new Date();

    await this.refreshForecastIfNeeded();

    const currentWeather = await this.forecastService.getCurrent();

    // Advance thermal model one 15-minute step per tick
    const dtSeconds = 900;
    const updatedRooms = this.rooms.map((room) => {
      const heatInputKW = this.pumpState.running
        ? this.config.pumpOutputKW / this.rooms.length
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
    const decision = this.decisionEngine.evaluate(
      this.rooms,
      this.pumpState,
      this.cachedForecast,
      now,
    );

    this.lastDecision = decision;
    this.applyDecision(decision, now);

    this.lastSnapshot = {
      simTime: now,
      rooms: this.rooms,
      heatPumpState: this.pumpState,
      outdoorTempC: currentWeather.outdoorTempC,
      solarIrradianceWm2: currentWeather.solarIrradianceWm2,
      lastDecision: this.lastDecision,
    };
  }

  // ── Private helpers ────────────────────────────────────────────────────────

  private async refreshForecastIfNeeded(): Promise<void> {
    const staleMs = this.config.forecastRefreshMinutes * 60_000;
    const needsRefresh =
      this.forecastFetchedAt === null ||
      Date.now() - this.forecastFetchedAt.getTime() > staleMs;

    if (!needsRefresh) return;

    this.cachedForecast = await this.forecastService.getForecast(48);
    this.forecastFetchedAt = new Date();
    console.log(
      `[SimulationOrchestrator] Forecast refreshed: ${this.cachedForecast.length} points from ${this.forecastService.getProviderName()}`,
    );
  }

  private applyDecision(decision: DecisionFrame, now: Date): void {
    if (decision.action === 'START' && !this.pumpState.running) {
      this.pumpState = {
        ...this.pumpState,
        running: true,
        lastStartedAt: now,
        cycleCount: this.pumpState.cycleCount + 1,
      };
      console.log(`[SimulationOrchestrator] Pump START — ${decision.reason}: ${decision.explanation}`);
    } else if (decision.action === 'STOP' && this.pumpState.running) {
      this.pumpState = {
        ...this.pumpState,
        running: false,
        lastStoppedAt: now,
      };
      console.log(`[SimulationOrchestrator] Pump STOP — ${decision.reason}: ${decision.explanation}`);
    }
  }
}
