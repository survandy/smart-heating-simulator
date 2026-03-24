import { useState, useMemo } from 'react';
import {
  LineChart, Line, XAxis, YAxis, Tooltip, Legend,
  ReferenceLine, ReferenceArea, ResponsiveContainer,
} from 'recharts';
import type { ComparisonReport, SimTrackResult } from '@hc/core';
import type { RoomId } from '@hc/shared';
import { useHeatingStore } from '../store/useHeatingStore';

// ── Constants ────────────────────────────────────────────────────────────────

const FONT = "'IBM Plex Mono', monospace";

const BG       = '#07090f';
const SURFACE  = '#0d1525';
const BORDER   = '#1a2a4a';
const DIM      = '#0f1a2e';
const TEXT     = '#c8d8f0';
const MUTED    = '#3a5a7a';
const NAIVE_C  = '#ff6633';
const SMART_C  = '#00ff88';
const TAB_INACTIVE = '#4a6a7a';
/** Muted notice (Nord Pool unavailable, etc.) */
const NOTICE_MUTED = '#4a6a7a';
const EXTRA_COST_C = '#ff4444';
const API_URL  = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:3000';

const DATE_INPUT_STYLE: React.CSSProperties = {
  background: '#080c12',
  border: '1px solid #1a2a3a',
  color: SMART_C,
  fontFamily: FONT,
  fontSize: 11,
  padding: '6px 8px',
  borderRadius: 4,
};

const HISTORICAL_PRESETS = [
  { label: 'Jan 2026', start: '2026-01-01', end: '2026-01-31' },
  { label: 'Feb 2026', start: '2026-02-01', end: '2026-02-28' },
  { label: 'Dec 2025', start: '2025-12-01', end: '2025-12-31' },
  { label: 'Cold week', start: '2026-01-13', end: '2026-01-20' },
] as const;

const ROOM_IDS: RoomId[] = ['living_room', 'bedroom', 'bathroom', 'office'];
const ROOM_LABELS: Record<RoomId, string> = {
  living_room: 'LIVING ROOM',
  bedroom: 'BEDROOM',
  bathroom: 'BATHROOM',
  office: 'OFFICE',
};
const ROOM_DEFAULTS: Record<RoomId, { target: number; min: number }> = {
  living_room: { target: 22, min: 18 },
  bedroom:     { target: 20, min: 17 },
  bathroom:    { target: 24, min: 20 },
  office:      { target: 21, min: 18 },
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function toDate(v: Date | string): Date {
  return v instanceof Date ? v : new Date(v);
}

function toHours(ms: number): number {
  return Math.round((ms / 3_600_000) * 100) / 100;
}

function fmtRuntime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h > 0 ? `${h}h ${m}min` : `${m}min`;
}

function fmtTime(d: Date | string): string {
  const dt = toDate(d);
  return dt.toTimeString().slice(0, 5);
}

type PumpSpan = { x1: number; x2: number };

function buildSpansFromTrajectory(
  trajectory: SimTrackResult['roomTempTrajectory'],
  startTime: Date,
): PumpSpan[] {
  const spans: PumpSpan[] = [];
  let onAt: number | null = null;
  for (const pt of trajectory) {
    const h = toHours(toDate(pt.simTime).getTime() - startTime.getTime());
    if (pt.pumpRunning && onAt === null) onAt = h;
    if (!pt.pumpRunning && onAt !== null) {
      spans.push({ x1: onAt, x2: h });
      onAt = null;
    }
  }
  if (onAt !== null && trajectory.length > 0) {
    const last = trajectory[trajectory.length - 1];
    spans.push({ x1: onAt, x2: toHours(toDate(last.simTime).getTime() - startTime.getTime()) });
  }
  return spans;
}

function buildChartData(
  naive: SimTrackResult,
  smart: SimTrackResult,
  roomId: RoomId,
  startTime: Date,
): { hour: number; naive: number | null; smart: number | null }[] {
  const naiveMap = new Map<number, number>();
  for (const pt of naive.roomTempTrajectory) {
    const h = toHours(toDate(pt.simTime).getTime() - startTime.getTime());
    const v = pt.temps[roomId];
    if (v !== undefined) naiveMap.set(h, v);
  }
  const smartMap = new Map<number, number>();
  for (const pt of smart.roomTempTrajectory) {
    const h = toHours(toDate(pt.simTime).getTime() - startTime.getTime());
    const v = pt.temps[roomId];
    if (v !== undefined) smartMap.set(h, v);
  }
  const hours = Array.from(new Set([...naiveMap.keys(), ...smartMap.keys()])).sort((a, b) => a - b);
  return hours.map((h) => ({
    hour: h,
    naive: naiveMap.get(h) ?? null,
    smart: smartMap.get(h) ?? null,
  }));
}

// ── Sub-components ────────────────────────────────────────────────────────────

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <div style={{
      fontSize: 10,
      fontWeight: 700,
      letterSpacing: '0.15em',
      color: MUTED,
      textTransform: 'uppercase',
      marginBottom: 10,
      borderBottom: `1px solid ${BORDER}`,
      paddingBottom: 6,
    }}>
      {children}
    </div>
  );
}

function HeaderBar({ report }: { report: ComparisonReport }) {
  const genTime = fmtTime(report.generatedAt);
  const { minTempC, maxTempC } = report.forecastSummary;
  return (
    <div style={{
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 12,
      padding: '10px 16px',
      background: SURFACE,
      border: `1px solid ${BORDER}`,
      borderRadius: 6,
      marginBottom: 16,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
        <span style={{ fontWeight: 700, fontSize: 13, color: '#7eb8ff', letterSpacing: '0.1em' }}>
          EFFICIENCY ANALYSIS
        </span>
        <span style={{ color: TEXT, fontSize: 12 }}>{report.locationLabel}</span>
      </div>
      <div style={{ display: 'flex', gap: 20, fontSize: 11, color: MUTED }}>
        <span>Generated: <span style={{ color: TEXT }}>{genTime}</span></span>
        <span>Horizon: <span style={{ color: TEXT }}>{report.horizonHours}h</span></span>
        <span>
          Forecast:{' '}
          <span style={{ color: TEXT }}>
            {minTempC.toFixed(0)}°→{maxTempC.toFixed(0)}°C
          </span>
        </span>
      </div>
    </div>
  );
}

function MetricsGrid({ report }: { report: ComparisonReport }) {
  const { naive, smart, savedKWh, savedMinutes, savedPercent } = report;
  const comfortDelta = naive.comfortViolationMinutes - smart.comfortViolationMinutes;
  const cycleDelta = naive.cycleCount - smart.cycleCount;

  const saved = (v: number, unit: string, invert = false) => {
    const better = invert ? v <= 0 : v >= 0;
    const sign = v > 0 ? '−' : v < 0 ? '+' : '=';
    const color = v === 0 ? MUTED : better ? SMART_C : '#ff4444';
    return (
      <span style={{ color, fontWeight: 600 }}>
        {sign}{v !== 0 ? `${Math.abs(v).toFixed(unit === 'kWh' ? 2 : 0)} ${unit}` : ''}
      </span>
    );
  };

  const cell = (content: React.ReactNode, align: 'left' | 'right' | 'center' = 'right') => (
    <td style={{ padding: '8px 12px', textAlign: align, color: TEXT, fontSize: 12, borderBottom: `1px solid ${DIM}` }}>
      {content}
    </td>
  );
  const head = (content: React.ReactNode, color = MUTED) => (
    <th style={{ padding: '6px 12px', textAlign: 'right', color, fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', borderBottom: `1px solid ${BORDER}` }}>
      {content}
    </th>
  );

  return (
    <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
      <div style={{ flex: 1, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontFamily: FONT }}>
          <thead>
            <tr>
              <th style={{ padding: '6px 12px', textAlign: 'left', color: MUTED, fontSize: 11, fontWeight: 400, borderBottom: `1px solid ${BORDER}` }} />
              {head('NAIVE (Salus)', NAIVE_C)}
              {head('SMART (Forecast)', SMART_C)}
              {head('SAVED')}
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style={{ padding: '8px 12px', color: MUTED, fontSize: 11, borderBottom: `1px solid ${DIM}` }}>Runtime</td>
              {cell(fmtRuntime(naive.pumpRuntimeMinutes))}
              {cell(fmtRuntime(smart.pumpRuntimeMinutes))}
              {cell(saved(savedMinutes, 'min'))}
            </tr>
            <tr>
              <td style={{ padding: '8px 12px', color: MUTED, fontSize: 11, borderBottom: `1px solid ${DIM}` }}>Electricity</td>
              {cell(`${naive.energyConsumedKWh.toFixed(2)} kWh`)}
              {cell(`${smart.energyConsumedKWh.toFixed(2)} kWh`)}
              {cell(saved(savedKWh, 'kWh'))}
            </tr>
            <tr>
              <td style={{ padding: '8px 12px', color: MUTED, fontSize: 11, borderBottom: `1px solid ${DIM}` }}>Cycles</td>
              {cell(String(naive.cycleCount))}
              {cell(String(smart.cycleCount))}
              {cell(saved(cycleDelta, ''))}
            </tr>
            <tr>
              <td style={{ padding: '8px 12px', color: MUTED, fontSize: 11, borderBottom: `1px solid ${DIM}` }}>Comfort miss</td>
              {cell(naive.comfortViolationMinutes > 0 ? `${naive.comfortViolationMinutes} min` : '—')}
              {cell(smart.comfortViolationMinutes > 0 ? `${smart.comfortViolationMinutes} min` : '—')}
              {cell(comfortDelta === 0
                ? <span style={{ color: MUTED }}>—</span>
                : saved(comfortDelta, 'min')
              )}
            </tr>
          </tbody>
        </table>
      </div>

      {/* Savings badge */}
      <div style={{
        minWidth: 110,
        padding: '14px 18px',
        background: savedKWh >= 0 ? '#001a08' : '#1a0000',
        border: `1px solid ${savedKWh >= 0 ? '#004d20' : '#4d0000'}`,
        borderRadius: 8,
        textAlign: 'center',
        flexShrink: 0,
      }}>
        <div style={{ fontSize: 10, color: MUTED, letterSpacing: '0.1em', marginBottom: 4 }}>ENERGY</div>
        <div style={{
          fontSize: 30,
          fontWeight: 700,
          lineHeight: 1,
          color: savedPercent >= 0 ? SMART_C : '#ff4444',
        }}>
          {savedPercent >= 0 ? '−' : '+'}{Math.abs(savedPercent).toFixed(1)}%
        </div>
        <div style={{ fontSize: 10, color: MUTED, marginTop: 4 }}>
          {savedKWh >= 0 ? 'saved' : 'extra'}
        </div>
      </div>
    </div>
  );
}

/** €/kWh → cents/kWh for display */
function eurKwhToCents(eurPerKwh: number): number {
  return eurPerKwh * 100;
}

const BANNER_INSUFFICIENT_BORDER = '#1a3a2a';
const BANNER_INSUFFICIENT_BG = '#0a1a12';
const BANNER_INSUFFICIENT_TEXT = '#4a8a6a';
const BANNER_API_BORDER = '#3a2a1a';
const BANNER_API_BG = '#1a1208';

/** Nord Pool day-ahead: UI hint uses local wall clock ≥ this hour (align browser to CET when checking). */
const NORD_POOL_PUBLISH_HOUR_LOCAL = 13;

function CostAnalysisSectionTitle() {
  return (
    <div
      style={{
        fontSize: 10,
        fontWeight: 700,
        letterSpacing: '0.12em',
        color: MUTED,
        textTransform: 'uppercase',
        marginBottom: 8,
      }}
    >
      Cost analysis <span style={{ color: NOTICE_MUTED, fontWeight: 500 }}>(Nord Pool prices)</span>
    </div>
  );
}

function CostAnalysisBlock({
  report,
  mode,
  selectedHorizon,
}: {
  report: ComparisonReport;
  mode: 'live' | 'historical';
  selectedHorizon: number;
}) {
  if (mode === 'live') {
    const now = new Date();
    const pricesPublished = now.getHours() >= NORD_POOL_PUBLISH_HOUR_LOCAL;
    const horizonHours = selectedHorizon;
    const showCostAnalysis =
      report.pricesAvailable && horizonHours <= 48 && pricesPublished;

    if (!showCostAnalysis) {
      const reason = !pricesPublished
        ? 'Nord Pool publishes next-day prices at 13:00 CET. Available today after 13:00.'
        : horizonHours > 48
          ? 'Cost analysis available for 24h and 48h horizons only. Nord Pool publishes prices 24h ahead.'
          : 'Price data unavailable for this period.';

      return (
        <div style={{ marginTop: 22 }}>
          <CostAnalysisSectionTitle />
          <div
            style={{
              border: '1px solid #1a3a2a',
              background: '#0a1a12',
              borderRadius: 4,
              padding: '12px 16px',
              marginTop: 8,
              color: '#4a8a6a',
              fontSize: 11,
              fontFamily: FONT,
            }}
          >
            <span style={{ color: '#00ff88' }}>⚡ NORD POOL PRICES</span>
            <br />
            <br />
            {reason}
          </div>
        </div>
      );
    }
  }

  const reason = report.pricesUnavailableReason;

  if (mode === 'historical' && !report.pricesAvailable && reason === 'INSUFFICIENT_COVERAGE') {
    const cov = report.pricesCoverageHours ?? 0;
    const horizon = report.horizonHours;
    const reqH = report.pricesRequiredHours;
    const reqLabel =
      reqH !== undefined ? `${Math.ceil(reqH)}h (80% of ${horizon}h)` : `${horizon}h`;
    return (
      <div style={{ marginTop: 22 }}>
        <CostAnalysisSectionTitle />
        <div
          style={{
            border: `1px solid ${BANNER_INSUFFICIENT_BORDER}`,
            background: BANNER_INSUFFICIENT_BG,
            borderRadius: 6,
            padding: '14px 18px',
            fontFamily: FONT,
          }}
        >
          <div style={{ fontSize: 12, fontWeight: 700, color: SMART_C, letterSpacing: '0.08em', marginBottom: 10 }}>
            <span aria-hidden>⚡</span> NORD POOL PRICES
          </div>
          <div style={{ fontSize: 11, color: BANNER_INSUFFICIENT_TEXT, lineHeight: 1.55 }}>
            <div>Insufficient price data for this horizon.</div>
            <div style={{ marginTop: 6 }}>Nord Pool publishes next-day prices at 13:00 CET.</div>
            <div style={{ marginTop: 6 }}>
              Available: {cov}h of {horizon}h required
              {reqH !== undefined ? (
                <span style={{ opacity: 0.85 }}> (min {reqLabel})</span>
              ) : null}
            </div>
            <div style={{ marginTop: 10 }}>Showing energy savings only (COP optimization).</div>
          </div>
        </div>
      </div>
    );
  }

  if (mode === 'historical' && !report.pricesAvailable && reason === 'API_ERROR') {
    return (
      <div style={{ marginTop: 22 }}>
        <CostAnalysisSectionTitle />
        <div
          style={{
            border: `1px solid ${BANNER_API_BORDER}`,
            background: BANNER_API_BG,
            borderRadius: 6,
            padding: '14px 18px',
            fontFamily: FONT,
          }}
        >
          <div style={{ fontSize: 12, fontWeight: 700, color: '#ff8800', letterSpacing: '0.08em', marginBottom: 8 }}>
            <span aria-hidden>⚠</span> NORD POOL UNAVAILABLE
          </div>
          <div style={{ fontSize: 11, color: BANNER_INSUFFICIENT_TEXT, lineHeight: 1.55 }}>
            <div>Could not fetch electricity prices.</div>
            <div style={{ marginTop: 8 }}>Showing energy savings only.</div>
          </div>
        </div>
      </div>
    );
  }

  if (mode === 'historical' && !report.pricesAvailable && reason === 'HISTORICAL_ONLY') {
    return (
      <div style={{ marginTop: 22 }}>
        <CostAnalysisSectionTitle />
        <div
          style={{
            border: `1px solid ${BANNER_INSUFFICIENT_BORDER}`,
            background: BANNER_INSUFFICIENT_BG,
            borderRadius: 6,
            padding: '14px 18px',
            fontFamily: FONT,
            fontSize: 11,
            color: BANNER_INSUFFICIENT_TEXT,
            lineHeight: 1.55,
          }}
        >
          Historical replay uses archived weather; day-ahead Nord Pool series is not applied for past dates.
          Showing energy savings only (COP optimization).
        </div>
      </div>
    );
  }

  if (mode === 'historical' && !report.pricesAvailable) {
    return (
      <div
        style={{
          marginTop: 18,
          padding: '10px 12px',
          fontSize: 11,
          color: NOTICE_MUTED,
          fontFamily: FONT,
          letterSpacing: '0.04em',
          borderLeft: `3px solid ${BORDER}`,
        }}
      >
        Nord Pool prices unavailable for this period — showing energy only
      </div>
    );
  }

  const { naive, smart, savedEur, savedEurPct } = report;
  const costBetter = savedEur >= 0;
  const deltaAvgCents = eurKwhToCents(naive.avgPriceEurKwh - smart.avgPriceEurKwh);

  const savedMoneyCell = (eur: number) => {
    const better = eur >= 0;
    const color = eur === 0 ? MUTED : better ? SMART_C : EXTRA_COST_C;
    if (eur === 0) {
      return <span style={{ color: MUTED }}>—</span>;
    }
    const abs = Math.abs(eur);
    const sign = better ? '−' : '+';
    return (
      <span style={{ color, fontWeight: 600 }}>
        {sign}€{abs.toFixed(2)}
      </span>
    );
  };

  const savedCentsCell = (deltaC: number) => {
    const better = deltaC >= 0;
    const color = deltaC === 0 ? MUTED : better ? SMART_C : EXTRA_COST_C;
    if (deltaC === 0) {
      return <span style={{ color: MUTED }}>—</span>;
    }
    const abs = Math.abs(deltaC);
    const sign = better ? '−' : '+';
    return (
      <span style={{ color, fontWeight: 600 }}>
        {sign}{abs.toFixed(1)} ¢
      </span>
    );
  };

  const cell = (content: React.ReactNode, align: 'left' | 'right' | 'center' = 'right') => (
    <td style={{ padding: '8px 12px', textAlign: align, color: TEXT, fontSize: 12, borderBottom: `1px solid ${DIM}` }}>
      {content}
    </td>
  );
  const head = (content: React.ReactNode, color = MUTED) => (
    <th style={{ padding: '6px 12px', textAlign: 'right', color, fontSize: 10, fontWeight: 700, letterSpacing: '0.06em', borderBottom: `1px solid ${BORDER}` }}>
      {content}
    </th>
  );

  return (
    <div style={{ marginTop: 22 }}>
      <CostAnalysisSectionTitle />
      <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
        <div style={{ flex: 1, overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontFamily: FONT }}>
            <thead>
              <tr>
                <th style={{ padding: '6px 12px', textAlign: 'left', color: MUTED, fontSize: 10, fontWeight: 400, borderBottom: `1px solid ${BORDER}` }} />
                {head('NAIVE (Salus)', NAIVE_C)}
                {head('SMART (Forecast)', SMART_C)}
                {head('SAVED')}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td style={{ padding: '8px 12px', color: MUTED, fontSize: 11, borderBottom: `1px solid ${DIM}` }}>
                  Electricity cost
                </td>
                {cell(`€${naive.totalCostEur.toFixed(2)}`)}
                {cell(`€${smart.totalCostEur.toFixed(2)}`)}
                {cell(savedMoneyCell(savedEur))}
              </tr>
              <tr>
                <td style={{ padding: '8px 12px', color: MUTED, fontSize: 11, borderBottom: `1px solid ${DIM}` }}>
                  Avg price paid
                </td>
                {cell(`${eurKwhToCents(naive.avgPriceEurKwh).toFixed(1)} ¢/kWh`)}
                {cell(`${eurKwhToCents(smart.avgPriceEurKwh).toFixed(1)} ¢/kWh`)}
                {cell(savedCentsCell(deltaAvgCents))}
              </tr>
            </tbody>
          </table>
        </div>
        <div
          style={{
            minWidth: 120,
            padding: '14px 18px',
            background: costBetter ? '#001a08' : '#1a0000',
            border: `1px solid ${costBetter ? '#004d20' : '#4d0000'}`,
            borderRadius: 8,
            textAlign: 'center',
            flexShrink: 0,
          }}
        >
          <div style={{ fontSize: 10, color: MUTED, letterSpacing: '0.1em', marginBottom: 4 }}>
            {costBetter ? 'COST SAVED' : 'EXTRA COST'}
          </div>
          <div
            style={{
              fontSize: 26,
              fontWeight: 700,
              lineHeight: 1.1,
              color: costBetter ? SMART_C : EXTRA_COST_C,
            }}
          >
            {costBetter ? '−' : '+'}€{Math.abs(savedEur).toFixed(2)}
          </div>
          <div
            style={{
              fontSize: 10,
              color: savedEurPct >= 0 ? MUTED : EXTRA_COST_C,
              marginTop: 6,
            }}
          >
            {Math.abs(savedEurPct).toFixed(1)}% {savedEurPct >= 0 ? 'saved' : 'extra vs naive'}
          </div>
        </div>
      </div>
    </div>
  );
}

function TempChart({
  report,
  roomId,
  rooms,
}: {
  report: ComparisonReport;
  roomId: RoomId;
  rooms: { id: RoomId; targetTempC: number; minTempC: number }[];
}) {
  const startTime = useMemo(() => {
    const first = report.naive.roomTempTrajectory[0]?.simTime;
    if (first !== undefined) return toDate(first);
    return toDate(report.generatedAt);
  }, [report]);

  const found = rooms.find((r) => r.id === roomId);
  const roomConfig = found ?? { targetTempC: ROOM_DEFAULTS[roomId].target, minTempC: ROOM_DEFAULTS[roomId].min };

  const data = useMemo(
    () => buildChartData(report.naive, report.smart, roomId, startTime),
    [report, roomId, startTime],
  );

  const naiveSpans = useMemo(
    () => buildSpansFromTrajectory(report.naive.roomTempTrajectory, startTime),
    [report.naive.roomTempTrajectory, startTime],
  );
  const smartSpans = useMemo(
    () => buildSpansFromTrajectory(report.smart.roomTempTrajectory, startTime),
    [report.smart.roomTempTrajectory, startTime],
  );

  const { target, min } = { target: roomConfig.targetTempC, min: roomConfig.minTempC };
  const allTemps = data.flatMap((d) => [d.naive, d.smart]).filter((v): v is number => v !== null);
  const yMin = allTemps.length ? Math.floor(Math.min(...allTemps, min) - 2) : min - 2;
  const yMax = allTemps.length ? Math.ceil(Math.max(...allTemps, target) + 3) : target + 3;

  return (
    <ResponsiveContainer width="100%" height={220}>
      <LineChart data={data} margin={{ top: 4, right: 12, left: -16, bottom: 0 }}>
        <XAxis
          dataKey="hour"
          type="number"
          domain={[0, report.horizonHours]}
          ticks={Array.from({ length: Math.floor(report.horizonHours / 4) + 1 }, (_, i) => i * 4)}
          tickFormatter={(v: number) => `${v}h`}
          tick={{ fill: MUTED, fontSize: 10, fontFamily: FONT }}
          stroke={BORDER}
        />
        <YAxis
          domain={[yMin, yMax]}
          tickFormatter={(v: number) => `${v}°`}
          tick={{ fill: MUTED, fontSize: 10, fontFamily: FONT }}
          stroke={BORDER}
        />
        <Tooltip
          contentStyle={{
            background: SURFACE,
            border: `1px solid ${BORDER}`,
            fontFamily: FONT,
            fontSize: 11,
            color: TEXT,
          }}
          labelFormatter={(v: number) => `+${v}h`}
          formatter={(value: number, name: string) => [`${value.toFixed(1)}°C`, name]}
        />
        <Legend
          wrapperStyle={{ fontSize: 10, fontFamily: FONT, paddingTop: 4 }}
        />

        {/* Pump ON reference areas */}
        {naiveSpans.map((s, i) => (
          <ReferenceArea key={`n${i}`} x1={s.x1} x2={s.x2} fill="#ff663311" stroke="none" />
        ))}
        {smartSpans.map((s, i) => (
          <ReferenceArea key={`s${i}`} x1={s.x1} x2={s.x2} fill="#00ff8811" stroke="none" />
        ))}

        <ReferenceLine y={target} stroke="#ffffff44" strokeDasharray="3 3" label={{ value: 'target', fill: '#ffffff44', fontSize: 9, fontFamily: FONT }} />
        <ReferenceLine y={min} stroke="#ff336644" strokeDasharray="2 4" label={{ value: 'min', fill: '#ff336644', fontSize: 9, fontFamily: FONT }} />

        <Line dataKey="naive" name="Naive (Salus)" stroke={NAIVE_C} strokeDasharray="5 3" strokeWidth={1.5} dot={false} isAnimationActive={false} connectNulls />
        <Line dataKey="smart" name="Smart (Forecast)" stroke={SMART_C} strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
      </LineChart>
    </ResponsiveContainer>
  );
}

function DecisionLog({ smart }: { smart: SimTrackResult }) {
  const ACTION_COLOR: Record<string, string> = {
    START: '#00d4ff',
    STOP: '#ff9900',
    HOLD: '#444466',
  };

  return (
    <div style={{ maxHeight: 200, overflowY: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontFamily: FONT, fontSize: 11 }}>
        <thead style={{ position: 'sticky', top: 0, background: SURFACE }}>
          <tr style={{ borderBottom: `1px solid ${BORDER}` }}>
            {['TIME', 'ACTION', 'REASON', 'EXPLANATION'].map((h) => (
              <th key={h} style={{ padding: '6px 10px', textAlign: 'left', color: MUTED, fontWeight: 700, letterSpacing: '0.08em' }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {smart.pumpEvents.length === 0 && (
            <tr>
              <td colSpan={4} style={{ padding: '16px 10px', color: MUTED, textAlign: 'center' }}>No pump events in this run.</td>
            </tr>
          )}
          {smart.pumpEvents.map((ev, i) => (
            <tr key={i} style={{ borderBottom: `1px solid ${DIM}` }}>
              <td style={{ padding: '6px 10px', color: MUTED }}>{fmtTime(ev.simTime)}</td>
              <td style={{ padding: '6px 10px' }}>
                <span style={{
                  display: 'inline-block',
                  padding: '2px 7px',
                  borderRadius: 3,
                  background: `${ACTION_COLOR[ev.action] ?? '#444'}22`,
                  color: ACTION_COLOR[ev.action] ?? '#aaa',
                  fontWeight: 700,
                  letterSpacing: '0.06em',
                  fontSize: 10,
                }}>
                  {ev.action}
                </span>
              </td>
              <td style={{ padding: '6px 10px', color: TEXT }}>{ev.reason}</td>
              <td style={{ padding: '6px 10px', color: MUTED }}>{ev.explanation || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── Horizon selector ──────────────────────────────────────────────────────────

const HORIZON_OPTIONS = [
  { label: '24h',    value: 24 },
  { label: '48h',    value: 48 },
  { label: '72h',    value: 72 },
  { label: '7 days', value: 168 },
];

function ModeToggle({
  mode,
  setMode,
}: {
  mode: 'live' | 'historical';
  setMode: (m: 'live' | 'historical') => void;
}) {
  const tab = (key: 'live' | 'historical', label: string) => (
    <button
      type="button"
      onClick={() => setMode(key)}
      style={{
        padding: '8px 14px 6px',
        background: 'transparent',
        border: 'none',
        borderBottom: mode === key ? `2px solid ${SMART_C}` : '2px solid transparent',
        color: mode === key ? SMART_C : TAB_INACTIVE,
        fontFamily: FONT,
        fontSize: 11,
        fontWeight: mode === key ? 700 : 500,
        letterSpacing: '0.12em',
        cursor: 'pointer',
        transition: 'color 0.12s, border-color 0.12s',
      }}
    >
      {label}
    </button>
  );
  return (
    <div style={{ display: 'flex', gap: 4, alignItems: 'stretch', borderBottom: `1px solid ${BORDER}` }}>
      {tab('live', 'LIVE FORECAST')}
      {tab('historical', 'HISTORICAL')}
    </div>
  );
}

function HistoricalControls({
  startDate,
  endDate,
  setStartDate,
  setEndDate,
  loading,
  onRunHistorical,
}: {
  startDate: string;
  endDate: string;
  setStartDate: (s: string) => void;
  setEndDate: (s: string) => void;
  loading: boolean;
  onRunHistorical: () => void;
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'flex-start' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        {HISTORICAL_PRESETS.map((p) => (
          <button
            key={p.label}
            type="button"
            onClick={() => {
              setStartDate(p.start);
              setEndDate(p.end);
            }}
            style={{
              padding: '4px 10px',
              background: 'transparent',
              border: `1px solid #1a2a3a`,
              borderRadius: 4,
              color: MUTED,
              fontFamily: FONT,
              fontSize: 10,
              letterSpacing: '0.06em',
              cursor: 'pointer',
            }}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 9, color: MUTED, letterSpacing: '0.08em' }}>
          START
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            style={DATE_INPUT_STYLE}
          />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 9, color: MUTED, letterSpacing: '0.08em' }}>
          END
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            style={DATE_INPUT_STYLE}
          />
        </label>
        <button
          type="button"
          onClick={onRunHistorical}
          disabled={loading}
          style={{
            marginTop: 14,
            padding: '6px 18px',
            background: loading ? '#0a1525' : '#0d1f3a',
            border: `1px solid ${loading ? BORDER : '#2a5a9a'}`,
            borderRadius: 4,
            color: loading ? MUTED : SMART_C,
            fontFamily: FONT,
            fontSize: 10,
            fontWeight: 700,
            letterSpacing: '0.1em',
            cursor: loading ? 'not-allowed' : 'pointer',
          }}
        >
          {loading ? 'RUNNING…' : 'RUN HISTORICAL'}
        </button>
      </div>
    </div>
  );
}

function HorizonSelector({
  horizon,
  setHorizon,
  loading,
  onRun,
}: {
  horizon: number;
  setHorizon: (h: number) => void;
  loading: boolean;
  onRun: () => void;
}) {
  return (
    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
      {HORIZON_OPTIONS.map((opt) => (
        <button
          key={opt.value}
          onClick={() => setHorizon(opt.value)}
          style={{
            padding: '4px 10px',
            background: 'transparent',
            border: `1px solid ${horizon === opt.value ? SMART_C : '#1a2a3a'}`,
            borderRadius: 4,
            color: horizon === opt.value ? SMART_C : MUTED,
            fontFamily: FONT,
            fontSize: 10,
            fontWeight: horizon === opt.value ? 700 : 400,
            letterSpacing: '0.08em',
            cursor: 'pointer',
            transition: 'all 0.12s',
          }}
        >
          {opt.label}
        </button>
      ))}
      <button
        onClick={onRun}
        disabled={loading}
        style={{
          padding: '4px 16px',
          background: loading ? '#0a1525' : '#0d1f3a',
          border: `1px solid ${loading ? BORDER : '#2a5a9a'}`,
          borderRadius: 4,
          color: loading ? MUTED : '#7eb8ff',
          fontFamily: FONT,
          fontSize: 10,
          fontWeight: 700,
          letterSpacing: '0.1em',
          cursor: loading ? 'not-allowed' : 'pointer',
          transition: 'all 0.12s',
          marginLeft: 4,
        }}
      >
        {loading ? 'RUNNING…' : 'RUN ANALYSIS'}
      </button>
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export default function EfficiencyPanel() {
  const report = useHeatingStore((s) => s.lastComparison);
  const snapshotRooms = useHeatingStore((s) => s.snapshot?.rooms ?? []);
  const setComparison = useHeatingStore((s) => s.setComparison);
  const [activeRoom, setActiveRoom] = useState<RoomId>('living_room');
  const [mode, setMode] = useState<'live' | 'historical'>('live');
  const [horizon, setHorizon] = useState(48);
  const [startDate, setStartDate] = useState('2026-01-15');
  const [endDate, setEndDate] = useState('2026-01-22');
  const [loading, setLoading] = useState(false);

  const runAnalysis = async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_URL}/api/comparison/run?horizonHours=${horizon}`);
      if (res.ok) {
        const r = await res.json() as ComparisonReport;
        setComparison(r);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleRunHistorical = async () => {
    setLoading(true);
    try {
      await fetch(
        `${API_URL}/api/comparison/run-historical?startDate=${encodeURIComponent(startDate)}&endDate=${encodeURIComponent(endDate)}`,
      );
    } finally {
      setLoading(false);
    }
  };

  const roomConfigs = useMemo(
    () =>
      ROOM_IDS.map((id) => {
        const live = snapshotRooms.find((r) => r.id === id);
        return { id, targetTempC: live?.targetTempC ?? ROOM_DEFAULTS[id].target, minTempC: live?.minTempC ?? ROOM_DEFAULTS[id].min };
      }),
    [snapshotRooms],
  );

  if (!report) {
    return (
      <div style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 20,
        padding: 64,
        color: MUTED,
        fontFamily: FONT,
        maxWidth: 560,
        margin: '0 auto',
      }}>
        <div style={{ fontSize: 14, letterSpacing: '0.15em', color: '#2a4a6a' }}>ANALYSIS PENDING</div>
        <div style={{ width: '100%' }}>
          <ModeToggle mode={mode} setMode={setMode} />
          <div style={{ marginTop: 16 }}>
            {mode === 'live' ? (
              <HorizonSelector
                horizon={horizon}
                setHorizon={setHorizon}
                loading={loading}
                onRun={() => void runAnalysis()}
              />
            ) : (
              <HistoricalControls
                startDate={startDate}
                endDate={endDate}
                setStartDate={setStartDate}
                setEndDate={setEndDate}
                loading={loading}
                onRunHistorical={() => void handleRunHistorical()}
              />
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={{
      padding: '20px 24px',
      maxWidth: 1120,
      margin: '0 auto',
      fontFamily: FONT,
      color: TEXT,
      display: 'flex',
      flexDirection: 'column',
      gap: 24,
    }}>
      {/* Section 1 — Mode + header + controls */}
      <div>
        <div style={{ marginBottom: 12, maxWidth: 360 }}>
          <ModeToggle mode={mode} setMode={setMode} />
        </div>
        <HeaderBar report={report} />
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
          {mode === 'live' ? (
            <HorizonSelector
              horizon={horizon}
              setHorizon={setHorizon}
              loading={loading}
              onRun={() => void runAnalysis()}
            />
          ) : (
            <HistoricalControls
              startDate={startDate}
              endDate={endDate}
              setStartDate={setStartDate}
              setEndDate={setEndDate}
              loading={loading}
              onRunHistorical={() => void handleRunHistorical()}
            />
          )}
        </div>
      </div>

      {/* Section 2 — Metrics */}
      <section>
        <SectionLabel>Summary</SectionLabel>
        <MetricsGrid report={report} />
        <CostAnalysisBlock report={report} mode={mode} selectedHorizon={horizon} />
      </section>

      {/* Section 3 — Temperature chart */}
      <section>
        <SectionLabel>Room temperature trajectories</SectionLabel>

        {/* Room tabs */}
        <div style={{ display: 'flex', gap: 2, marginBottom: 12 }}>
          {ROOM_IDS.map((id) => (
            <button
              key={id}
              onClick={() => setActiveRoom(id)}
              style={{
                padding: '4px 12px',
                borderRadius: 4,
                border: `1px solid ${activeRoom === id ? SMART_C : BORDER}`,
                background: activeRoom === id ? `${SMART_C}12` : 'transparent',
                color: activeRoom === id ? SMART_C : MUTED,
                fontFamily: FONT,
                fontSize: 10,
                fontWeight: activeRoom === id ? 700 : 400,
                letterSpacing: '0.08em',
                cursor: 'pointer',
                transition: 'all 0.12s',
              }}
            >
              {ROOM_LABELS[id]}
            </button>
          ))}
        </div>

        {/* Legend */}
        <div style={{ display: 'flex', gap: 14, fontSize: 10, color: MUTED, marginBottom: 6, flexWrap: 'wrap' }}>
          <span style={{ color: NAIVE_C }}>── ─ Naive (Salus)</span>
          <span style={{ color: SMART_C }}>─── Smart (Forecast)</span>
          <span style={{ color: '#ffffff44' }}>╌╌ target</span>
          <span style={{ color: '#ff336688' }}>┄┄ min</span>
          <span style={{ background: '#ff663311', border: '1px solid #ff663330', padding: '0 5px', borderRadius: 2 }}>naive pump on</span>
          <span style={{ background: '#00ff8811', border: '1px solid #00ff8830', padding: '0 5px', borderRadius: 2 }}>smart pump on</span>
        </div>

        <TempChart report={report} roomId={activeRoom} rooms={roomConfigs} />
      </section>

      {/* Section 4 — Decision log */}
      <section>
        <SectionLabel>Smart controller pump events</SectionLabel>
        <DecisionLog smart={report.smart} />
      </section>
    </div>
  );
}
