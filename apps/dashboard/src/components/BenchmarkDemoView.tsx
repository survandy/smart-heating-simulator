import { useCallback, useEffect, useMemo, useState } from 'react';
import type { BenchmarkEvaluationMetrics, ComparisonReport } from '@hc/core';
import type { RoomId } from '@hc/shared';
import { useHeatingStore } from '../store/useHeatingStore.js';
import { PumpEventLog } from './efficiency/PumpEventLog.js';
import { RoomTempChart } from './efficiency/RoomTempChart.js';
import {
  ACCENT_BLUE,
  BORDER,
  DIM,
  EXTRA_COST_C,
  FONT,
  MUTED,
  NAIVE_C,
  SMART_C,
  SURFACE,
  TEXT,
} from './efficiency/theme.js';
import { fmtRuntime } from './efficiency/format.js';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:3000';

type DemoScenarioMeta = {
  id: string;
  description: string;
  horizonHours: number;
  dtMinutes: number;
  tags?: string[];
  hasDhw: boolean;
};

type DemoMeta = {
  scenarioId: string;
  description: string;
  smartMode: 'heuristic' | 'mpc';
  hasDhw: boolean;
  tags?: string[];
  horizonHours: number;
  startTimeIso: string;
};

type DemoPayload = {
  report: ComparisonReport;
  evaluation: { naive: BenchmarkEvaluationMetrics; smart: BenchmarkEvaluationMetrics };
  demo: DemoMeta;
};

const ROOM_IDS: RoomId[] = ['living_room', 'bedroom', 'bathroom', 'office'];
const ROOM_LABELS: Record<RoomId, string> = {
  living_room: 'Living',
  bedroom: 'Bedroom',
  bathroom: 'Bath',
  office: 'Office',
};

function heatingEnergyKWh(m: BenchmarkEvaluationMetrics): number {
  const d = m.dhwEnergyConsumedKWh ?? 0;
  return Math.max(0, m.energyConsumedKWh - d);
}

function heatingCostEur(m: BenchmarkEvaluationMetrics): number {
  const d = m.dhwTotalCostEur ?? 0;
  return Math.max(0, m.totalCostEur - d);
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <div style={{
      fontSize: 11,
      fontWeight: 700,
      letterSpacing: '0.14em',
      color: ACCENT_BLUE,
      textTransform: 'uppercase',
      marginBottom: 12,
      paddingBottom: 8,
      borderBottom: `1px solid ${BORDER}`,
    }}>
      {children}
    </div>
  );
}

function MetricRow({ label, naive, smart, delta }: { label: string; naive: string; smart: string; delta: string }) {
  return (
    <div style={{ padding: '8px 0', borderBottom: `1px solid ${DIM}` }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(100px,140px) 1fr 1fr', gap: 10, fontSize: 12, alignItems: 'baseline' }}>
        <span style={{ color: MUTED }}>{label}</span>
        <span style={{ color: NAIVE_C }}>{naive}</span>
        <span style={{ color: SMART_C }}>{smart}</span>
      </div>
      <div style={{ fontSize: 10, color: MUTED, marginTop: 4, marginLeft: 2 }}>Change: {delta}</div>
    </div>
  );
}

function ExperimentalBadge({ compact }: { compact?: boolean }) {
  return (
    <span style={{
      fontSize: compact ? 8 : 9,
      padding: compact ? '2px 6px' : '3px 8px',
      borderRadius: 4,
      background: '#3a2510',
      color: '#ffaa55',
      letterSpacing: '0.08em',
      fontWeight: 700,
      border: '1px solid #5a4020',
    }}>
      EXPERIMENTAL
    </span>
  );
}

function SummaryHero({
  label,
  naiveVal,
  smartVal,
  unit,
}: {
  label: string;
  naiveVal: string;
  smartVal: string;
  unit: string;
}) {
  return (
    <div style={{
      background: 'linear-gradient(165deg, #0a1428 0%, #0d1525 100%)',
      border: `1px solid ${BORDER}`,
      borderRadius: 12,
      padding: '18px 20px',
      minHeight: 112,
      display: 'flex',
      flexDirection: 'column',
      justifyContent: 'space-between',
    }}>
      <div style={{ fontSize: 10, color: MUTED, letterSpacing: '0.14em', fontWeight: 600 }}>{label}</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'flex-end', marginTop: 10 }}>
        <div>
          <div style={{ fontSize: 10, color: NAIVE_C, marginBottom: 4, letterSpacing: '0.06em' }}>Naive</div>
          <div style={{ fontSize: 26, fontWeight: 700, color: TEXT, lineHeight: 1.1 }}>
            {naiveVal}
            <span style={{ fontSize: 14, color: MUTED, fontWeight: 500, marginLeft: 4 }}>{unit}</span>
          </div>
        </div>
        <div>
          <div style={{ fontSize: 10, color: SMART_C, marginBottom: 4, letterSpacing: '0.06em' }}>Smart</div>
          <div style={{ fontSize: 26, fontWeight: 700, color: SMART_C, lineHeight: 1.1 }}>
            {smartVal}
            <span style={{ fontSize: 14, color: MUTED, fontWeight: 500, marginLeft: 4 }}>{unit}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function InsightBadge({ text }: { text: string }) {
  return (
    <span style={{
      display: 'inline-block',
      fontSize: 10,
      fontWeight: 600,
      letterSpacing: '0.04em',
      padding: '5px 10px',
      borderRadius: 999,
      background: '#0a1a2e',
      color: ACCENT_BLUE,
      border: `1px solid ${BORDER}`,
    }}>
      {text}
    </span>
  );
}

function buildInsightBadges(
  n: BenchmarkEvaluationMetrics,
  s: BenchmarkEvaluationMetrics,
  demo: DemoMeta,
): string[] {
  const badges: string[] = [];
  const savedEur = n.totalCostEur - s.totalCostEur;
  const expAvoid = n.expensiveHourConsumptionKWh - s.expensiveHourConsumptionKWh;
  const dhwExp =
    (n.dhwHeatingExpensiveHourKWh ?? 0) - (s.dhwHeatingExpensiveHourKWh ?? 0);
  const cycleDelta = s.cycleCount - n.cycleCount;

  if (savedEur > 0.02) badges.push('Lower total cost vs naive');
  else if (savedEur < -0.02) badges.push('Higher total cost vs naive');

  if (expAvoid > 0.05) badges.push('Reduced expensive-hour load');

  if (demo.hasDhw && dhwExp > 0.05) badges.push('Shifted DHW out of expensive hours');

  if (demo.hasDhw && (s.dhwDeferredDueToCheapWindowCount ?? 0) > 0) {
    badges.push('DHW heating moved to cheaper window');
  }

  if (n.comfortViolationMinutes === 0 && s.comfortViolationMinutes === 0) {
    badges.push('No room comfort violations');
  } else if (s.comfortViolationMinutes < n.comfortViolationMinutes) {
    badges.push('Fewer room comfort misses on smart');
  }

  if (demo.hasDhw) {
    const nd = n.dhwComfortViolationMinutes ?? 0;
    const sd = s.dhwComfortViolationMinutes ?? 0;
    if (nd === 0 && sd === 0) badges.push('No DHW comfort violations');
  }

  if (demo.smartMode === 'mpc') {
    if (savedEur > 0.02 && cycleDelta > 0) {
      badges.push('MPC lowered cost but increased cycling');
    } else {
      if (cycleDelta > 0) badges.push('MPC: more pump cycles than naive');
      else if (cycleDelta < -1) badges.push('MPC: fewer pump cycles than naive');
    }
  }

  if (demo.scenarioId.includes('flat_price') && demo.hasDhw) {
    badges.push('Flat-price scenario: limited DHW price-shaping');
  }

  return [...new Set(badges)].slice(0, 8);
}

function buildInsights(
  n: BenchmarkEvaluationMetrics,
  s: BenchmarkEvaluationMetrics,
  demo: DemoMeta,
): string[] {
  const lines: string[] = [];
  const savedEur = n.totalCostEur - s.totalCostEur;
  const expAvoid = n.expensiveHourConsumptionKWh - s.expensiveHourConsumptionKWh;
  const dhwExp =
    (n.dhwHeatingExpensiveHourKWh ?? 0) - (s.dhwHeatingExpensiveHourKWh ?? 0);

  if (demo.smartMode === 'mpc') {
    lines.push('MPC replans over the horizon: cost / cycling / comfort trade-offs may differ from the heuristic.');
  } else {
    lines.push('Heuristic: weather forecast and (when available) Nord Pool prices to shift heating.');
  }

  if (savedEur > 0.005) {
    lines.push(`Smart is cheaper than naive by about €${savedEur.toFixed(2)} for this scenario.`);
  } else if (savedEur < -0.005) {
    lines.push(`Smart costs €${Math.abs(savedEur).toFixed(2)} more than naive; check cycles and comfort.`);
  }

  if (expAvoid > 0.05) {
    lines.push(`Less electricity in expensive hours (estimate): about ${expAvoid.toFixed(2)} kWh shifted.`);
  }

  if (demo.hasDhw && (s.dhwDeferredDueToCheapWindowCount ?? 0) > 0) {
    lines.push(`DHW: heating deferred into a cheap window (${s.dhwDeferredDueToCheapWindowCount} simulation steps).`);
  }

  if (demo.hasDhw && dhwExp > 0.05) {
    lines.push(`DHW: fewer kWh in expensive hours on smart, about ${dhwExp.toFixed(2)} kWh.`);
  }

  if (n.comfortViolationMinutes === 0 && s.comfortViolationMinutes === 0) {
    lines.push('Room comfort: no min-temperature violations on either track.');
  } else if (s.comfortViolationMinutes < n.comfortViolationMinutes) {
    lines.push('Smart reduced time below comfort vs naive.');
  }

  return lines;
}

export default function BenchmarkDemoView() {
  const snapshotRooms = useHeatingStore((s) => s.snapshot?.rooms ?? []);
  const setDemoComparison = useHeatingStore((s) => s.setDemoComparison);
  const clearDemoContext = useHeatingStore((s) => s.clearDemoContext);

  const [scenarios, setScenarios] = useState<DemoScenarioMeta[]>([]);
  const [scenarioId, setScenarioId] = useState('');
  const [smartMode, setSmartMode] = useState<'heuristic' | 'mpc'>('heuristic');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [scenariosLoading, setScenariosLoading] = useState(true);
  const [scenariosFetchFailed, setScenariosFetchFailed] = useState(false);
  const [technicalOpen, setTechnicalOpen] = useState(false);
  const [insightsDetailOpen, setInsightsDetailOpen] = useState(false);

  const report = useHeatingStore((s) => s.lastComparison);
  const evaluation = useHeatingStore((s) => s.comparisonEvaluation);
  const demo = useHeatingStore((s) => s.comparisonDemo);

  useEffect(() => {
    setScenariosLoading(true);
    setScenariosFetchFailed(false);
    void fetch(`${API_URL}/api/comparison/demo-scenarios`)
      .then((r) => {
        if (!r.ok) throw new Error(r.statusText);
        return r.json() as Promise<{ scenarios: DemoScenarioMeta[] }>;
      })
      .then((data) => {
        setScenarios(data.scenarios ?? []);
        setScenarioId((prev) => {
          if (prev) return prev;
          const list = data.scenarios ?? [];
          const preferred = list.find((x) => x.id === 'volatile_price_day')
            ?? list.find((x) => x.id === 'flat_price_day')
            ?? list[0];
          return preferred?.id ?? '';
        });
      })
      .catch(() => {
        setScenarios([]);
        setScenariosFetchFailed(true);
      })
      .finally(() => setScenariosLoading(false));
  }, []);

  const runDemo = useCallback(async () => {
    if (!scenarioId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `${API_URL}/api/comparison/demo-run?${new URLSearchParams({ scenarioId, smartMode })}`,
      );
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error ?? res.statusText);
      }
      const payload = (await res.json()) as DemoPayload;
      setDemoComparison(payload);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [scenarioId, smartMode, setDemoComparison]);

  const n = evaluation?.naive;
  const s = evaluation?.smart;

  const heatingSaveKWh = n && s ? heatingEnergyKWh(n) - heatingEnergyKWh(s) : 0;
  const heatingSaveEur = n && s ? heatingCostEur(n) - heatingCostEur(s) : 0;
  const dhwSaveKWh = n && s && demo?.hasDhw
    ? (n.dhwEnergyConsumedKWh ?? 0) - (s.dhwEnergyConsumedKWh ?? 0)
    : 0;
  const dhwSaveEur = n && s && demo?.hasDhw
    ? (n.dhwTotalCostEur ?? 0) - (s.dhwTotalCostEur ?? 0)
    : 0;
  const expAvoided = n && s ? n.expensiveHourConsumptionKWh - s.expensiveHourConsumptionKWh : 0;

  const insights = useMemo(() => {
    if (!n || !s || !demo) return [];
    return buildInsights(n, s, demo);
  }, [n, s, demo]);

  const insightBadges = useMemo(() => {
    if (!n || !s || !demo) return [];
    return buildInsightBadges(n, s, demo);
  }, [n, s, demo]);

  const [activeRoom, setActiveRoom] = useState<RoomId>('living_room');

  const roomConfigs = useMemo(
    () =>
      ROOM_IDS.map((id) => {
        const live = snapshotRooms.find((r) => r.id === id);
        return {
          id,
          targetTempC: live?.targetTempC ?? 21,
          minTempC: live?.minTempC ?? 16,
        };
      }),
    [snapshotRooms],
  );

  if (!n || !s || !demo) {
    return (
      <div style={{
        padding: '28px 24px 40px',
        maxWidth: 640,
        margin: '0 auto',
        fontFamily: FONT,
        color: TEXT,
      }}
      >
        <div style={{
          background: SURFACE,
          border: `1px solid ${BORDER}`,
          borderRadius: 12,
          padding: '24px 26px',
        }}
        >
          <div style={{ fontSize: 10, color: MUTED, letterSpacing: '0.14em', marginBottom: 8 }}>BENCHMARK DEMO</div>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: ACCENT_BLUE, letterSpacing: '0.04em' }}>
            Run a benchmark scenario
          </h2>
          <p style={{ color: MUTED, fontSize: 13, lineHeight: 1.55, marginTop: 10, marginBottom: 0 }}>
            Deterministic comparisons from <code style={{ color: ACCENT_BLUE }}>@hc/core</code>
            {' '}(same engine as CLI benchmarks). Choose a scenario, pick the smart controller, and run to see
            naive vs smart cost, energy, and comfort side by side.
          </p>
        </div>

        {scenariosFetchFailed && (
          <div style={{
            marginTop: 16,
            padding: '14px 16px',
            borderRadius: 8,
            border: `1px solid ${EXTRA_COST_C}55`,
            background: '#1a0808',
            color: '#ffaaaa',
            fontSize: 12,
            lineHeight: 1.5,
          }}
          >
            Could not load scenarios. Check that the API server is running and <code style={{ color: TEXT }}>/api/comparison/demo-scenarios</code> is reachable.
          </div>
        )}

        <div style={{ marginTop: 22, display: 'flex', flexDirection: 'column', gap: 18 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 11, color: MUTED }}>
            <span style={{ letterSpacing: '0.08em', fontWeight: 600 }}>Scenario</span>
            <select
              value={scenarioId}
              onChange={(e) => setScenarioId(e.target.value)}
              disabled={scenariosLoading || scenarios.length === 0}
              style={{
                background: '#080c12',
                border: `1px solid ${BORDER}`,
                color: TEXT,
                fontFamily: FONT,
                padding: '12px 14px',
                borderRadius: 8,
                fontSize: 13,
                opacity: scenariosLoading ? 0.7 : 1,
              }}
            >
              {scenariosLoading && <option value="">Loading scenarios...</option>}
              {!scenariosLoading && scenarios.length === 0 && (
                <option value="">No scenarios available</option>
              )}
              {scenarios.map((sc) => (
                <option key={sc.id} value={sc.id}>
                  {sc.id}
                  {sc.hasDhw ? ' (DHW)' : ''}
                  {' '}
                  - {sc.horizonHours}h
                </option>
              ))}
            </select>
          </label>

          <div>
            <div style={{ fontSize: 11, color: MUTED, letterSpacing: '0.08em', marginBottom: 10, fontWeight: 600 }}>
              Smart track
            </div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                type="button"
                onClick={() => setSmartMode('heuristic')}
                style={{
                  padding: '10px 18px',
                  borderRadius: 8,
                  border: `1px solid ${smartMode === 'heuristic' ? SMART_C : BORDER}`,
                  background: smartMode === 'heuristic' ? `${SMART_C}18` : 'transparent',
                  color: smartMode === 'heuristic' ? SMART_C : MUTED,
                  fontFamily: FONT,
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Heuristic (default)
              </button>
              <button
                type="button"
                onClick={() => setSmartMode('mpc')}
                style={{
                  padding: '10px 16px',
                  borderRadius: 8,
                  border: `1px solid ${smartMode === 'mpc' ? '#ffaa00' : BORDER}`,
                  background: smartMode === 'mpc' ? '#2a2008' : 'transparent',
                  color: smartMode === 'mpc' ? '#ffcc66' : MUTED,
                  fontFamily: FONT,
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                MPC
                <ExperimentalBadge compact />
              </button>
            </div>
            {smartMode === 'mpc' && (
              <p style={{ marginTop: 12, fontSize: 11, color: '#ccaa88', maxWidth: 520, lineHeight: 1.5 }}>
                MPC is experimental. It may trade off cost, cycling, and comfort differently than the heuristic.
                Comparisons are illustrative, not a product guarantee.
              </p>
            )}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
            <button
              type="button"
              disabled={loading || !scenarioId || scenariosLoading || scenarios.length === 0}
              onClick={() => void runDemo()}
              style={{
                padding: '12px 28px',
                borderRadius: 8,
                border: 'none',
                background: loading ? DIM : ACCENT_BLUE,
                color: '#020814',
                fontFamily: FONT,
                fontWeight: 700,
                fontSize: 12,
                letterSpacing: '0.1em',
                cursor: loading || !scenarioId || scenarios.length === 0 ? 'not-allowed' : 'pointer',
              }}
            >
              {loading ? 'Running benchmark...' : 'Run scenario'}
            </button>
            {loading && (
              <span style={{ fontSize: 11, color: MUTED }}>This may take a few seconds.</span>
            )}
          </div>

          {error && (
            <div style={{
              padding: '12px 14px',
              borderRadius: 8,
              border: `1px solid ${EXTRA_COST_C}66`,
              background: '#140808',
              color: '#ff9999',
              fontSize: 12,
              lineHeight: 1.5,
            }}
            >
              <strong style={{ color: '#ffcccc' }}>Run failed.</strong>
              {' '}
              {error}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (!report) {
    return (
      <div style={{
        padding: 32,
        maxWidth: 560,
        margin: '0 auto',
        fontFamily: FONT,
        color: MUTED,
        fontSize: 13,
        textAlign: 'center',
        border: `1px dashed ${BORDER}`,
        borderRadius: 12,
        background: SURFACE,
        lineHeight: 1.5,
      }}
      >
        <strong style={{ color: TEXT, display: 'block', marginBottom: 8 }}>Report unavailable</strong>
        Evaluation data is present but the comparison report is missing. Use Reset demo and run the scenario again.
      </div>
    );
  }

  const smartLabel = demo.smartMode === 'mpc' ? 'Smart (MPC)' : 'Smart (heuristic)';

  return (
    <div style={{
      padding: '20px 24px 48px',
      maxWidth: 1120,
      margin: '0 auto',
      fontFamily: FONT,
      color: TEXT,
    }}
    >
      {loading && (
        <div style={{
          marginBottom: 16,
          padding: '10px 14px',
          borderRadius: 8,
          background: '#0a1a30',
          border: `1px solid ${ACCENT_BLUE}55`,
          color: ACCENT_BLUE,
          fontSize: 12,
          fontWeight: 600,
        }}
        >
          Running benchmark...
        </div>
      )}
      {error && !loading && (
        <div style={{
          marginBottom: 16,
          padding: '10px 14px',
          borderRadius: 8,
          background: '#140808',
          border: `1px solid ${EXTRA_COST_C}55`,
          color: '#ffaaaa',
          fontSize: 12,
          lineHeight: 1.45,
        }}
        >
          <strong style={{ color: '#ffcccc' }}>Re-run failed.</strong>
          {' '}
          {error}
        </div>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 20, marginBottom: 24 }}>
        <div style={{ flex: '1 1 280px' }}>
          <div style={{ fontSize: 10, color: MUTED, letterSpacing: '0.12em', marginBottom: 4 }}>BENCHMARK DEMO</div>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 700, color: ACCENT_BLUE, letterSpacing: '0.04em' }}>
            {demo.scenarioId}
          </h1>
          <p style={{ margin: '10px 0 0', fontSize: 12, color: MUTED, maxWidth: 560, lineHeight: 1.5 }}>{demo.description}</p>
          <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ fontSize: 10, color: MUTED }}>
              {demo.horizonHours}
              h horizon - start
              {' '}
              {demo.startTimeIso.slice(0, 10)}
            </span>
            {demo.smartMode === 'mpc' ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 11, color: '#ffcc88', fontWeight: 700 }}>MPC</span>
                <ExperimentalBadge />
              </span>
            ) : (
              <span style={{ fontSize: 9, padding: '3px 8px', borderRadius: 4, background: '#0a2a18', color: SMART_C, fontWeight: 700 }}>
                Heuristic
              </span>
            )}
            {demo.tags?.map((t) => (
              <span key={t} style={{ fontSize: 9, color: MUTED, border: `1px solid ${BORDER}`, padding: '2px 6px', borderRadius: 4 }}>{t}</span>
            ))}
          </div>
          {demo.smartMode === 'mpc' && (
            <p style={{ margin: '12px 0 0', fontSize: 11, color: '#aa9977', maxWidth: 560, lineHeight: 1.45 }}>
              MPC may trade off cost, cycling, and comfort differently than the heuristic.
            </p>
          )}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <select
            value={scenarioId}
            onChange={(e) => setScenarioId(e.target.value)}
            style={{
              background: '#080c12',
              border: `1px solid ${BORDER}`,
              color: TEXT,
              fontFamily: FONT,
              padding: '8px 10px',
              borderRadius: 6,
              fontSize: 11,
            }}
          >
            {scenarios.map((sc) => (
              <option key={sc.id} value={sc.id}>{sc.id}</option>
            ))}
          </select>
          <select
            value={smartMode}
            onChange={(e) => setSmartMode(e.target.value === 'mpc' ? 'mpc' : 'heuristic')}
            style={{
              background: '#080c12',
              border: `1px solid ${BORDER}`,
              color: TEXT,
              fontFamily: FONT,
              padding: '8px 10px',
              borderRadius: 6,
              fontSize: 11,
            }}
          >
            <option value="heuristic">Smart: heuristic</option>
            <option value="mpc">Smart: MPC [experimental]</option>
          </select>
          <button
            type="button"
            disabled={loading}
            onClick={() => void runDemo()}
            style={{
              padding: '8px 16px',
              borderRadius: 6,
              border: `1px solid ${ACCENT_BLUE}`,
              background: '#0d1f3a',
              color: ACCENT_BLUE,
              fontFamily: FONT,
              fontSize: 11,
              fontWeight: 700,
              cursor: loading ? 'wait' : 'pointer',
            }}
          >
            {loading ? 'Running...' : 'Re-run'}
          </button>
          <button
            type="button"
            onClick={() => {
              clearDemoContext();
              setError(null);
            }}
            style={{
              padding: '8px 12px',
              borderRadius: 6,
              border: `1px solid ${BORDER}`,
              background: 'transparent',
              color: MUTED,
              fontFamily: FONT,
              fontSize: 10,
              cursor: 'pointer',
            }}
          >
            Reset demo
          </button>
        </div>
      </div>

      {/* At a glance */}
      <section style={{ marginBottom: 26 }}>
        <div style={{ fontSize: 10, color: MUTED, letterSpacing: '0.14em', marginBottom: 14, fontWeight: 600 }}>
          AT A GLANCE
        </div>
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
          gap: 14,
          marginBottom: 14,
        }}
        >
          <SummaryHero
            label="TOTAL COST (HEATING + DHW)"
            naiveVal={n.totalCostEur.toFixed(2)}
            smartVal={s.totalCostEur.toFixed(2)}
            unit="EUR"
          />
          <SummaryHero
            label="TOTAL ENERGY"
            naiveVal={n.energyConsumedKWh.toFixed(2)}
            smartVal={s.energyConsumedKWh.toFixed(2)}
            unit="kWh"
          />
        </div>
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
          gap: 12,
        }}
        >
          <div style={{
            background: heatingSaveEur >= 0 ? '#061410' : '#1a0808',
            border: `1px solid ${heatingSaveEur >= 0 ? '#0d4d28' : '#4d1515'}`,
            borderRadius: 10,
            padding: '12px 14px',
          }}
          >
            <div style={{ fontSize: 9, color: MUTED, letterSpacing: '0.1em', marginBottom: 6 }}>HEATING SAVINGS</div>
            <div style={{ fontSize: 17, fontWeight: 700, color: heatingSaveEur >= 0 ? SMART_C : EXTRA_COST_C }}>
              {heatingSaveEur >= 0 ? '-' : '+'}
              {Math.abs(heatingSaveEur).toFixed(2)}
              {' '}
              <span style={{ fontSize: 11, fontWeight: 500, color: MUTED }}>EUR est.</span>
            </div>
            <div style={{ fontSize: 10, color: MUTED, marginTop: 4 }}>
              {heatingSaveKWh >= 0 ? '-' : '+'}
              {Math.abs(heatingSaveKWh).toFixed(2)}
              {' '}
              kWh heating
            </div>
          </div>
          {demo.hasDhw ? (
            <div style={{
              background: dhwSaveEur >= 0 ? '#061410' : '#1a1008',
              border: `1px solid ${BORDER}`,
              borderRadius: 10,
              padding: '12px 14px',
            }}
            >
              <div style={{ fontSize: 9, color: MUTED, letterSpacing: '0.1em', marginBottom: 6 }}>DHW SAVINGS</div>
              <div style={{ fontSize: 17, fontWeight: 700, color: dhwSaveEur >= 0 ? SMART_C : '#ffaa66' }}>
                {dhwSaveEur >= 0 ? '-' : '+'}
                {Math.abs(dhwSaveEur).toFixed(3)}
                {' '}
                <span style={{ fontSize: 11, fontWeight: 500, color: MUTED }}>EUR</span>
              </div>
              <div style={{ fontSize: 10, color: MUTED, marginTop: 4 }}>
                DHW kWh:
                {' '}
                {dhwSaveKWh >= 0 ? '-' : '+'}
                {Math.abs(dhwSaveKWh).toFixed(2)}
              </div>
            </div>
          ) : (
            <div style={{
              background: SURFACE,
              border: `1px dashed ${BORDER}`,
              borderRadius: 10,
              padding: '12px 14px',
              color: MUTED,
              fontSize: 11,
              display: 'flex',
              alignItems: 'center',
            }}
            >
              DHW not modeled in this scenario
            </div>
          )}
          <div style={{
            background: SURFACE,
            border: `1px solid ${BORDER}`,
            borderRadius: 10,
            padding: '12px 14px',
          }}
          >
            <div style={{ fontSize: 9, color: MUTED, letterSpacing: '0.1em', marginBottom: 6 }}>EXPENSIVE-HOUR ENERGY</div>
            <div style={{ fontSize: 14, fontWeight: 700, color: expAvoided >= 0 ? SMART_C : EXTRA_COST_C }}>
              {expAvoided >= 0 ? '-' : '+'}
              {Math.abs(expAvoided).toFixed(2)}
              {' '}
              kWh
            </div>
            <div style={{ fontSize: 10, color: MUTED, marginTop: 4 }}>naive vs smart (est.)</div>
          </div>
          <div style={{
            background: n.comfortViolationMinutes === 0 && s.comfortViolationMinutes === 0 ? '#061612' : SURFACE,
            border: `1px solid ${BORDER}`,
            borderRadius: 10,
            padding: '12px 14px',
          }}
          >
            <div style={{ fontSize: 9, color: MUTED, letterSpacing: '0.1em', marginBottom: 6 }}>COMFORT STATUS</div>
            <div style={{ fontSize: 14, fontWeight: 700, color: s.comfortViolationMinutes === 0 ? SMART_C : TEXT }}>
              {n.comfortViolationMinutes === 0 && s.comfortViolationMinutes === 0
                ? 'No violations'
                : `Naive ${n.comfortViolationMinutes} min / Smart ${s.comfortViolationMinutes} min below min`}
            </div>
            <div style={{ fontSize: 10, color: MUTED, marginTop: 4 }}>room min-temperature</div>
          </div>
        </div>
      </section>

      {/* Insight badges + optional narrative */}
      <section style={{ marginBottom: 26, background: `${ACCENT_BLUE}0a`, border: `1px solid ${BORDER}`, borderRadius: 12, padding: '16px 18px' }}>
        <div style={{ fontSize: 10, color: MUTED, letterSpacing: '0.12em', marginBottom: 12, fontWeight: 600 }}>OUTCOME HIGHLIGHTS</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {insightBadges.length === 0 ? (
            <span style={{ fontSize: 11, color: MUTED }}>No strong highlights for this run (metrics are close).</span>
          ) : (
            insightBadges.map((b, i) => <InsightBadge key={`${i}-${b}`} text={b} />)
          )}
        </div>
        <button
          type="button"
          onClick={() => setInsightsDetailOpen((o) => !o)}
          style={{
            marginTop: 14,
            background: 'transparent',
            border: 'none',
            color: ACCENT_BLUE,
            fontFamily: FONT,
            fontSize: 10,
            cursor: 'pointer',
            padding: 0,
            letterSpacing: '0.06em',
          }}
        >
          {insightsDetailOpen ? 'Hide narrative insights' : 'Show narrative insights'}
        </button>
        {insightsDetailOpen && (
          <ul style={{ margin: '12px 0 0', paddingLeft: 18, color: TEXT, fontSize: 12, lineHeight: 1.6 }}>
            {insights.map((line, i) => (
              <li key={i} style={{ marginBottom: 4 }}>{line}</li>
            ))}
          </ul>
        )}
      </section>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 20, marginBottom: 28 }}>
        <section style={{ background: SURFACE, border: `1px solid ${BORDER}`, borderRadius: 12, padding: '18px 20px' }}>
          <SectionTitle>Heating (heat pump)</SectionTitle>
          <p style={{ margin: '-4px 0 14px', fontSize: 11, color: MUTED, lineHeight: 1.45 }}>
            Space heating and heat-pump electricity (DHW excluded where modeled separately).
          </p>
          <MetricRow
            label="Cost (estimate)"
            naive={`€${heatingCostEur(n).toFixed(2)}`}
            smart={`€${heatingCostEur(s).toFixed(2)}`}
            delta={`${heatingSaveEur >= 0 ? '-' : '+'}€${Math.abs(heatingSaveEur).toFixed(2)}`}
          />
          <MetricRow
            label="Energy (kWh)"
            naive={heatingEnergyKWh(n).toFixed(2)}
            smart={heatingEnergyKWh(s).toFixed(2)}
            delta={`${heatingSaveKWh >= 0 ? '-' : '+'}${Math.abs(heatingSaveKWh).toFixed(2)} kWh`}
          />
          <MetricRow
            label="Pump runtime"
            naive={fmtRuntime(report.naive.pumpRuntimeMinutes)}
            smart={fmtRuntime(report.smart.pumpRuntimeMinutes)}
            delta={`${report.naive.pumpRuntimeMinutes - report.smart.pumpRuntimeMinutes} min`}
          />
          <MetricRow
            label="Cycles"
            naive={String(report.naive.cycleCount)}
            smart={String(report.smart.cycleCount)}
            delta={`${report.naive.cycleCount - report.smart.cycleCount}`}
          />
          <MetricRow
            label="Avg paid €/kWh"
            naive={n.avgPaidPriceEurKWh.toFixed(4)}
            smart={s.avgPaidPriceEurKWh.toFixed(4)}
            delta={(n.avgPaidPriceEurKWh - s.avgPaidPriceEurKWh).toFixed(4)}
          />
        </section>

        <section style={{ background: SURFACE, border: `1px solid ${BORDER}`, borderRadius: 12, padding: '18px 20px' }}>
          <SectionTitle>DHW (tank, immersion)</SectionTitle>
          <p style={{ margin: '-4px 0 14px', fontSize: 11, color: MUTED, lineHeight: 1.45 }}>
            {demo.hasDhw
              ? 'Domestic hot water tank and immersion heater; defer/force counts apply to the smart track only.'
              : 'This scenario does not include a DHW model.'}
          </p>
          {!demo.hasDhw ? null : (
            <>
              <MetricRow
                label="DHW cost"
                naive={`€${(n.dhwTotalCostEur ?? 0).toFixed(3)}`}
                smart={`€${(s.dhwTotalCostEur ?? 0).toFixed(3)}`}
                delta={`${dhwSaveEur >= 0 ? '-' : '+'}€${Math.abs(dhwSaveEur).toFixed(3)}`}
              />
              <MetricRow
                label="DHW energy (kWh)"
                naive={(n.dhwEnergyConsumedKWh ?? 0).toFixed(2)}
                smart={(s.dhwEnergyConsumedKWh ?? 0).toFixed(2)}
                delta={`${dhwSaveKWh >= 0 ? '-' : '+'}${Math.abs(dhwSaveKWh).toFixed(2)} kWh`}
              />
              <MetricRow
                label="DHW heating time"
                naive={`${n.dhwHeatingRuntimeMinutes ?? 0} min`}
                smart={`${s.dhwHeatingRuntimeMinutes ?? 0} min`}
                delta={`${(n.dhwHeatingRuntimeMinutes ?? 0) - (s.dhwHeatingRuntimeMinutes ?? 0)} min`}
              />
              <MetricRow
                label="DHW kWh in expensive hours"
                naive={(n.dhwHeatingExpensiveHourKWh ?? 0).toFixed(2)}
                smart={(s.dhwHeatingExpensiveHourKWh ?? 0).toFixed(2)}
                delta={`${((n.dhwHeatingExpensiveHourKWh ?? 0) - (s.dhwHeatingExpensiveHourKWh ?? 0)).toFixed(2)} kWh`}
              />
              <MetricRow
                label="Defer / Force (smart)"
                naive="n/a"
                smart={`${s.dhwDeferredDueToCheapWindowCount ?? 0} / ${s.dhwForcedDueToLowReserveCount ?? 0}`}
                delta="smart track only"
              />
              <div style={{ marginTop: 10, fontSize: 10, color: MUTED }}>
                Tank temp (end): naive {(n.dhwTempEndC ?? 0).toFixed(1)}°C, smart {(s.dhwTempEndC ?? 0).toFixed(1)}°C
              </div>
            </>
          )}
        </section>
      </div>

      <button
        type="button"
        onClick={() => setTechnicalOpen((o) => !o)}
        style={{
          background: SURFACE,
          border: `1px solid ${BORDER}`,
          color: MUTED,
          fontFamily: FONT,
          fontSize: 10,
          padding: '10px 14px',
          borderRadius: 8,
          cursor: 'pointer',
          marginBottom: 14,
          width: '100%',
          textAlign: 'left',
          letterSpacing: '0.06em',
        }}
      >
        {technicalOpen ? 'Hide charts and pump log' : 'Show charts and pump log'}
      </button>

      {technicalOpen && (
        <>
          <section style={{ marginBottom: 22 }}>
            <SectionTitle>Room temperatures</SectionTitle>
            <p style={{ margin: '-4px 0 12px', fontSize: 11, color: MUTED }}>Naive vs smart trajectories; shaded bands show pump-on intervals.</p>
            <div style={{ display: 'flex', gap: 4, marginBottom: 10, flexWrap: 'wrap' }}>
              {ROOM_IDS.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveRoom(id)}
                  style={{
                    padding: '6px 12px',
                    borderRadius: 6,
                    border: `1px solid ${activeRoom === id ? SMART_C : BORDER}`,
                    background: activeRoom === id ? `${SMART_C}14` : 'transparent',
                    color: activeRoom === id ? SMART_C : MUTED,
                    fontFamily: FONT,
                    fontSize: 10,
                    cursor: 'pointer',
                  }}
                >
                  {ROOM_LABELS[id]}
                </button>
              ))}
            </div>
            <RoomTempChart
              report={report}
              roomId={activeRoom}
              rooms={roomConfigs}
              naiveLabel="Naive"
              smartLabel={smartLabel}
            />
          </section>

          <section style={{ marginBottom: 20 }}>
            <SectionTitle>Pump events (smart track)</SectionTitle>
            <p style={{ margin: '-4px 0 10px', fontSize: 11, color: MUTED }}>Controller decisions for the smart run only.</p>
            <PumpEventLog smart={report.smart} />
          </section>
        </>
      )}

      <button
        type="button"
        onClick={() => setAdvancedOpen((o) => !o)}
        style={{
          background: 'transparent',
          border: `1px solid ${BORDER}`,
          color: MUTED,
          fontFamily: FONT,
          fontSize: 10,
          padding: '8px 12px',
          borderRadius: 6,
          cursor: 'pointer',
          marginBottom: 12,
        }}
      >
        {advancedOpen ? 'Hide raw evaluation JSON' : 'Show raw evaluation JSON'}
      </button>
      {advancedOpen && (
        <pre style={{
          fontSize: 10,
          color: MUTED,
          background: '#050810',
          padding: 12,
          borderRadius: 8,
          overflow: 'auto',
          maxHeight: 240,
          border: `1px solid ${BORDER}`,
        }}
        >
          {JSON.stringify({ naive: n, smart: s }, null, 2)}
        </pre>
      )}
    </div>
  );
}
