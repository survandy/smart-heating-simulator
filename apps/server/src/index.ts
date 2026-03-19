import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import express from 'express';
import type { ErrorRequestHandler } from 'express';
import cors from 'cors';
import { WebSocketServer, WebSocket } from 'ws';
import yaml from 'js-yaml';

import type { Room, RoomId, HeatPumpState, OccupancySlot } from '@hc/shared';
import { DecisionEngine, ThermalModel } from '@hc/core';
import type { EngineConfig } from '@hc/core';
import { SimulationOrchestrator } from '@hc/simulator';
import type { OrchestratorConfig } from '@hc/simulator';
import { ForecastService } from '@hc/forecast';
import { initOrchestrator, overrideState, pushDecision, decisionLog } from './state.js';

import { zonesRouter } from './routes/zones.js';
import { forecastRouter } from './routes/forecast.js';
import { heatpumpRouter } from './routes/heatpump.js';
import { decisionsRouter } from './routes/decisions.js';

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

type HeatingYaml = {
  engine: EngineConfig;
  heatPump: { nominalOutputKW: number };
  simulation: {
    clockSpeedMultiplier: number;
    forecastRefreshMinutes: number;
    latitude: number;
    longitude: number;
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
      currentTempC: r.targetTempC,
      targetTempC: r.targetTempC,
      minTempC: r.minTempC,
      occupancySchedule,
    };
  });
}

const heatingCfg = yaml.load(
  fs.readFileSync(path.join(CONFIG_DIR, 'heating.yaml'), 'utf8'),
) as HeatingYaml;

const { engine: engineConfig, heatPump: heatPumpCfg, simulation: simCfg } = heatingCfg;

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
  cacheTtlMinutes: simCfg.forecastRefreshMinutes,
  fallbackToSimulated: true,
});

const orchestratorConfig: OrchestratorConfig = {
  engineConfig,
  pumpOutputKW: heatPumpCfg.nominalOutputKW,
  tickIntervalMs: TICK_INTERVAL_MS,
  forecastRefreshMinutes: simCfg.forecastRefreshMinutes,
};

const orchestrator = new SimulationOrchestrator(
  forecastService,
  orchestratorConfig,
  rooms,
  initialPumpState,
);

// Server-level decision engine — evaluates independently for the control loop
const thermalModel = new ThermalModel();
const decisionEngine = new DecisionEngine(thermalModel, engineConfig);

// Expose orchestrator to route handlers via shared state module
initOrchestrator(orchestrator);

// ── Control loop ─────────────────────────────────────────────────────────────

setInterval(() => {
  if (overrideState.active) return;

  const snapshot = orchestrator.getLastSnapshot();
  if (!snapshot) return;

  void (async () => {
    const forecast = await forecastService.getForecast(24);
    const decision = decisionEngine.evaluate(
      snapshot.rooms,
      snapshot.heatPumpState,
      forecast,
      snapshot.simTime,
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

app.use('/api/zones', zonesRouter);
app.use('/api/forecast', forecastRouter);
app.use('/api/heatpump', heatpumpRouter);
app.use('/api/decisions', decisionsRouter);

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
