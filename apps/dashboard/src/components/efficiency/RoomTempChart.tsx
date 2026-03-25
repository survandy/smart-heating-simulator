import { useMemo } from 'react';
import {
  LineChart, Line, XAxis, YAxis, Tooltip, Legend,
  ReferenceLine, ReferenceArea, ResponsiveContainer,
} from 'recharts';
import type { ComparisonReport, SimTrackResult } from '@hc/core';
import type { RoomId } from '@hc/shared';
import { BORDER, FONT, MUTED, NAIVE_C, SMART_C, SURFACE, TEXT } from './theme.js';
import { toDate, toHours } from './format.js';

export type PumpSpan = { x1: number; x2: number };

export function buildSpansFromTrajectory(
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
    spans.push({ x1: onAt, x2: toHours(toDate(last!.simTime).getTime() - startTime.getTime()) });
  }
  return spans;
}

export function buildChartData(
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

type RoomTempChartProps = {
  report: ComparisonReport;
  roomId: RoomId;
  rooms: { id: RoomId; targetTempC: number; minTempC: number }[];
  naiveLabel?: string;
  smartLabel?: string;
};

const ROOM_DEFAULTS: Record<RoomId, { target: number; min: number }> = {
  living_room: { target: 22, min: 18 },
  bedroom: { target: 20, min: 17 },
  bathroom: { target: 24, min: 20 },
  office: { target: 21, min: 18 },
};

export function RoomTempChart({
  report,
  roomId,
  rooms,
  naiveLabel = 'Naive (Salus)',
  smartLabel = 'Smart (Forecast)',
}: RoomTempChartProps) {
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
        <Legend wrapperStyle={{ fontSize: 10, fontFamily: FONT, paddingTop: 4 }} />

        {naiveSpans.map((s, i) => (
          <ReferenceArea key={`n${i}`} x1={s.x1} x2={s.x2} fill="#ff663311" stroke="none" />
        ))}
        {smartSpans.map((s, i) => (
          <ReferenceArea key={`s${i}`} x1={s.x1} x2={s.x2} fill="#00ff8811" stroke="none" />
        ))}

        <ReferenceLine y={target} stroke="#ffffff44" strokeDasharray="3 3" label={{ value: 'target', fill: '#ffffff44', fontSize: 9, fontFamily: FONT }} />
        <ReferenceLine y={min} stroke="#ff336644" strokeDasharray="2 4" label={{ value: 'min', fill: '#ff336644', fontSize: 9, fontFamily: FONT }} />

        <Line dataKey="naive" name={naiveLabel} stroke={NAIVE_C} strokeDasharray="5 3" strokeWidth={1.5} dot={false} isAnimationActive={false} connectNulls />
        <Line dataKey="smart" name={smartLabel} stroke={SMART_C} strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
      </LineChart>
    </ResponsiveContainer>
  );
}
