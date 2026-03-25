import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import express from 'express';
import type { ErrorRequestHandler } from 'express';
import cors from 'cors';
import { WebSocketServer, WebSocket } from 'ws';
import yaml from 'js-yaml';

import type { Room, RoomId, HeatPumpState, OccupancySlot } from '@hc/shared';
import type { CopTableEntry, WeatherCompPoint } from '@hc/shared';
import {
  ThermalModel,
  HeatPumpModel,
  NaiveController,
  ComparisonEngine,
  ForecastAwareController,
  createDefaultLivePolicy,
  createDefaultBaselinePolicy,
  createDefaultSmartPolicy,
  controlDecisionToDecisionFrame,
} from '@hc/core';
import type { EngineConfig, HeatPumpConfig, NightSetbackConfig } from '@hc/core';
import { SimulationOrchestrator } from '@hc/simulator';
import type { OrchestratorConfig } from '@hc/simulator';
import { ForecastService } from '@hc/forecast';
import {
  initOrchestrator,
  overrideState,
  pushDecision,
  decisionLog,
  initComparison,
  initBroadcast,
  getOrchestrator,
} from './state.js';

import { zonesRouter } from './routes/zones.js';
import { forecastRouter } from './routes/forecast.js';
import { heatpumpRouter } from './routes/heatpump.js';
import { decisionsRouter } from './routes/decisions.js';
import { comparisonRouter, triggerComparison } from './routes/comparison.js';

// ── Path helpers ────────────────────────────────────────────────────────────

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_DIR = path.resolve(__dirname, '../../../config');

// ── YAML config types ───────────────────────────────────────────────────────

type RawOccupancySlot = {
  daysOfWeek: number[];
  start: string;
  end: string;
  isOvernight?: boolean;
};

type RoomsYaml = Record<
  string,
  {
    name: string;
    initialTempC: number;
    zoneId: string;
    floorAreaM2: number;
    volumeM3: number;
    thermalMassKJperC: number;
    uaCoefficient: number;
    infiltrationACH: number;
    windowAreaM2: number;
    gValue: number;
    targetTempC: number;
    minTempC: number;
    occupancy: RawOccupancySlot[];
  }
>;

type NightSetbackYaml = {
  enabled: boolean;
  startHour: number;
  endHour: number;
  offsetC: number;
  warmupMinutes: number;
  applyToRooms: RoomId[];
  excludeRooms: RoomId[];
};

type HeatingYaml = {
  engine: EngineConfig;
  heatPump: { nominalOutputKW: number };
  nightSetback: NightSetbackYaml;
  simulation: {
    clockSpeedMultiplier: number;
    forecastRefreshMinutes: number;
    latitude: number;
    longitude: number;
    locationLabel?: string;
    /** ISO-8601 start of the orchestrator simulation clock (optional; package default if omitted). */
    initialSimTimeIso?: string;
  };
};

// ── Config loading ──────────────────────────────────────────────────────────

function parseHHMM(time: string): { hh: number; mm: number } {
  const [hh = 0, mm = 0] = time.split(':').map(Number);
  return { hh, mm };
}

function loadRooms(): Room[] {
  const raw = yaml.load(
    fs.readFileSync(path.join(CONFIG_DIR, 'rooms.yaml'), 'utf8'),
  ) as RoomsYaml;

  return Object.entries(raw).map(([id, r]): Room => {
    const occupancySchedule: OccupancySlot[] = r.occupancy.map((slot) => {
      const { hh: startHH, mm: startMM } = parseHHMM(slot.start);
      const { hh: endHH, mm: endMM } = parseHHMM(slot.end);
      return {
        daysOfWeek: slot.daysOfWeek,
        startHH,
        startMM,
        endHH,
        endMM,
        isOvernight: slot.isOvernight ?? (endHH < startHH || (endHH === startHH && endMM < startMM)),
      };
    });

    return {
      id: id as RoomId,
      name: r.name,
      zoneId: r.zoneId as Room['zoneId'],
      floorAreaM2: r.floorAreaM2,
      volumeM3: r.volumeM3,
      thermalMassKJperC: r.thermalMassKJperC,
      uaCoefficient: r.uaCoefficient,
      infiltrationACH: r.infiltrationACH,
      windowAreaM2: r.windowAreaM2,
      gValue: r.gValue,
      currentTempC: r.initialTempC,
      targetTempC: r.targetTempC,
      minTempC: r.minTempC,
      occupancySchedule,
    };
  });
}

// Raw YAML shape — differs from HeatPumpModel's flat HeatPumpConfig
type RawHeatPumpYaml = {
  copTable: CopTableEntry[];
  capacity: { nominalHeatingKW: number; electricBackupKW: number };
  operatingLimits: { minRuntimeMinutes: number; minOffTimeMinutes: number; minEconomicCOP?: number };
  groundLoop: { estimatedSourceTempC: Record<string, number> };
  heatingSystem: { weatherCompensation: { curve: WeatherCompPoint[] } };
};

function parseHeatPumpConfig(raw: RawHeatPumpYaml): HeatPumpConfig {
  return {
    copTable: raw.copTable,
    weatherCompensation: raw.heatingSystem.weatherCompensation.curve,
    groundLoop: { estimatedSourceTempC: raw.groundLoop.estimatedSourceTempC },
    capacity: {
      nominalHeatingKW: raw.capacity.nominalHeatingKW,
      // Fixed-output scroll compressor: min = max = nominal
      minHeatingKW: raw.capacity.nominalHeatingKW,
      maxHeatingKW: raw.capacity.nominalHeatingKW,
    },
    operatingLimits: {
      minRuntimeMinutes: raw.operatingLimits.minRuntimeMinutes,
      minOffTimeMinutes: raw.operatingLimits.minOffTimeMinutes,
      minEconomicCOP: raw.operatingLimits.minEconomicCOP,
    },
  };
}

const heatingConfig = yaml.load(
  fs.readFileSync(path.join(CONFIG_DIR, 'heating.yaml'), 'utf8'),
) as HeatingYaml;

const heatPumpConfig = parseHeatPumpConfig(
  yaml.load(
    fs.readFileSync(path.join(CONFIG_DIR, 'heat-pump.yaml'), 'utf8'),
  ) as RawHeatPumpYaml,
);

const { engine, heatPump: heatPumpCfg, simulation: simCfg } = heatingConfig;

const nightSetbackConfig: NightSetbackConfig = {
  ...heatingConfig.nightSetback,
  applyToRooms:
    heatingConfig.nightSetback.applyToRooms.length > 0
      ? heatingConfig.nightSetback.applyToRooms
      : undefined,
  excludeRooms:
    heatingConfig.nightSetback.excludeRooms.length > 0
      ? heatingConfig.nightSetback.excludeRooms
      : undefined,
};

const engineConfig: EngineConfig = {
  ...engine,
  minUsefulRuntimeMinutes: heatingConfig.engine.minUsefulRuntimeMinutes ?? 60,
};

// ── Simulation constants ────────────────────────────────────────────────────

// Euler dt = 15 sim-minutes; at clockSpeedMultiplier×, that's:
// tickIntervalMs = (15 min × 60_000 ms/min) / multiplier
const SIM_DT_MINUTES = 15;
const TICK_INTERVAL_MS = (SIM_DT_MINUTES * 60_000) / simCfg.clockSpeedMultiplier;
const CONTROL_INTERVAL_MS = 5_000;
const BROADCAST_INTERVAL_MS = 1_000;
const DECISION_BROADCAST_EVERY_N = 10;  // broadcast decision every ~10 seconds

// ── Instantiation ───────────────────────────────────────────────────────────

const rooms = loadRooms();

const initialPumpState: HeatPumpState = {
  running: false,
  outputKW: 0,
  currentCOP: 0,
  outdoorTempC: 0,
  runtimeTodayMinutes: 0,
  cycleCount: 0,
  lastStartedAt: null,
  lastStoppedAt: null,
};

// ForecastService wraps SimulatedProvider as fallback (works offline)
const forecastService = new ForecastService({
  latitude: simCfg.latitude,
  longitude: simCfg.longitude,
  locationName: simCfg.locationLabel ?? 'Tallinn, Estonia',
  cacheTtlMinutes: simCfg.forecastRefreshMinutes,
  fallbackToSimulated: true,
});

const orchestratorConfig: OrchestratorConfig = {
  engineConfig,
  heatPumpConfig,
  pumpOutputKW: heatPumpCfg.nominalOutputKW,
  tickIntervalMs: TICK_INTERVAL_MS,
  forecastRefreshMinutes: simCfg.forecastRefreshMinutes,
  ...(typeof simCfg.initialSimTimeIso === 'string' && simCfg.initialSimTimeIso.length > 0
    ? { initialSimTime: new Date(simCfg.initialSimTimeIso) }
    : {}),
};

const orchestrator = new SimulationOrchestrator(
  forecastService,
  orchestratorConfig,
  rooms,
  initialPumpState,
);

// Shared thermal / HP models — comparison reuses thermalModel; live policy mirrors DecisionEngine defaults
const thermalModel = new ThermalModel();
const heatPumpModel = new HeatPumpModel(heatPumpConfig);
const liveControlPolicy = createDefaultLivePolicy({
  thermalModel,
  engineConfig,
  heatPumpModel,
});

// ComparisonEngine — runs parallel naive vs smart simulations
const comparisonHeatPump = new HeatPumpModel(heatPumpConfig);
const naiveController = new NaiveController();
const comparisonForecastAware = new ForecastAwareController(comparisonHeatPump, thermalModel, {
  comfortBandC: engineConfig.comfortBandC,
  minRuntimeMinutes: engineConfig.minRuntimeMinutes,
  minOffTimeMinutes: engineConfig.minOffTimeMinutes,
  nightSetback: nightSetbackConfig,
});
const comparisonEngine = new ComparisonEngine(
  thermalModel,
  comparisonHeatPump,
  createDefaultBaselinePolicy(naiveController),
  createDefaultSmartPolicy(comparisonForecastAware),
  { locationLabel: simCfg.locationLabel ?? forecastService.getLocationName() ?? 'Tallinn, Estonia' },
);

// Expose singletons to route handlers via shared state module
initOrchestrator(orchestrator);
initComparison(comparisonEngine, forecastService);

// ── Control loop ─────────────────────────────────────────────────────────────

setInterval(() => {
  if (overrideState.active) return;

  const snapshot = orchestrator.getLastSnapshot();
  if (!snapshot) return;

  void (async () => {
    const forecast = await forecastService.getForecast(24);
    const decision = controlDecisionToDecisionFrame(
      liveControlPolicy.evaluate({
        now: snapshot.simTime,
        rooms: snapshot.rooms,
        pump: snapshot.heatPumpState,
        weatherForecast: forecast,
      }),
      snapshot.simTime,
    );

    console.log(
      '[LIVE DECISION]',
      'rooms:',
      snapshot.rooms.map(
        (r) =>
          r.id.substring(0, 4) +
          '=' +
          r.currentTempC.toFixed(2) +
          '(target=' +
          r.targetTempC +
          ')',
      ),
      'pump.running:',
      snapshot.heatPumpState.running,
      'decision:',
      decision.action,
      'reason:',
      decision.reason,
    );

    pushDecision(decision);

    if (decision.action !== 'HOLD') {
      const next: HeatPumpState = {
        ...snapshot.heatPumpState,
        running: decision.action === 'START',
        ...(decision.action === 'START'
          ? { lastStartedAt: snapshot.simTime, cycleCount: snapshot.heatPumpState.cycleCount + 1 }
          : { lastStoppedAt: snapshot.simTime }),
      };
      orchestrator.updatePumpState(next);
    }
  })();
}, CONTROL_INTERVAL_MS);

// ── Express app ──────────────────────────────────────────────────────────────

const app = express();
app.use(cors());
app.use(express.json());

app.get('/health', async (_req, res) => {
  res.json({ status: 'ok', uptime: process.uptime() });
});

/**
 * Live room temps + sim clock — same source as WebSocket `snapshot` (`orchestrator.getLastSnapshot()`).
 * Example: `curl -s http://localhost:3000/api/simulation/state | jq .rooms`
 */
app.get('/api/simulation/state', (_req, res) => {
  const snap = getOrchestrator().getLastSnapshot();
  if (snap === null) {
    res.status(503).json({ error: 'No snapshot yet (orchestrator not ticked)' });
    return;
  }
  res.json({
    simTime: snap.simTime,
    outdoorTempC: snap.outdoorTempC,
    solarIrradianceWm2: snap.solarIrradianceWm2,
    rooms: snap.rooms.map((r) => ({
      id: r.id,
      name: r.name,
      currentTempC: r.currentTempC,
      targetTempC: r.targetTempC,
      minTempC: r.minTempC,
    })),
    heatPump: {
      running: snap.heatPumpState.running,
      outputKW: snap.heatPumpState.outputKW,
      flowTempC: snap.heatPumpState.flowTempC,
    },
  });
});

app.use('/api/zones', zonesRouter);
app.use('/api/forecast', forecastRouter);
app.use('/api/heatpump', heatpumpRouter);
app.use('/api/decisions', decisionsRouter);
app.use('/api/comparison', comparisonRouter);

// Global error handler — must be registered last, after all routes.
// In Express 5, async route errors propagate here automatically (no try/catch needed in handlers).
const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  const status = (err as { status?: number }).status ?? 500;
  const message = err instanceof Error ? err.message : 'Internal server error';
  console.error('[server] Unhandled error:', err);
  res.status(status).json({ error: message });
};
app.use(errorHandler);

const HTTP_PORT = 3000;
app.listen(HTTP_PORT, () => {
  console.log(`[server] HTTP listening on port ${HTTP_PORT}`);
});

// ── WebSocket server ─────────────────────────────────────────────────────────

const WS_PORT = 3001;
const wss = new WebSocketServer({ port: WS_PORT });

wss.on('listening', () => {
  console.log(`[server] WebSocket listening on port ${WS_PORT}`);
});

wss.on('connection', (ws) => {
  // Send current snapshot immediately on connect
  const snapshot = orchestrator.getLastSnapshot();
  if (snapshot) {
    ws.send(JSON.stringify({ type: 'snapshot', payload: snapshot }));
  }
});

function broadcast(message: unknown): void {
  const data = JSON.stringify(message);
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(data);
    }
  }
}

// Expose broadcast to state module so comparison reports can be pushed over WS
initBroadcast(broadcast);

let broadcastTick = 0;

setInterval(() => {
  const snapshot = orchestrator.getLastSnapshot();
  if (snapshot) {
    broadcast({ type: 'snapshot', payload: snapshot });
  }

  broadcastTick += 1;
  if (broadcastTick % DECISION_BROADCAST_EVERY_N === 0 && decisionLog.length > 0) {
    broadcast({ type: 'decision', payload: decisionLog[decisionLog.length - 1] });
  }
}, BROADCAST_INTERVAL_MS);

// ── Start simulation ─────────────────────────────────────────────────────────

orchestrator.start();
console.log(
  `[server] Simulation started — clockSpeed×${simCfg.clockSpeedMultiplier}, tick every ${TICK_INTERVAL_MS}ms`,
);

// ── Comparison auto-run ───────────────────────────────────────────────────────

const COMPARISON_INTERVAL_MS = 30 * 60_000; // every 30 minutes

// Initial run after a short delay to let the orchestrator produce its first snapshot
setTimeout(() => {
  void triggerComparison(24).catch((err: unknown) => {
    console.error('[comparison] Initial run failed:', err);
  });
}, 15_000);

setInterval(() => {
  void triggerComparison(24).catch((err: unknown) => {
    console.error('[comparison] Scheduled run failed:', err);
  });
}, COMPARISON_INTERVAL_MS);
