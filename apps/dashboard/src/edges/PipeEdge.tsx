import { BaseEdge, getBezierPath } from 'reactflow';
import type { EdgeProps } from 'reactflow';
import { useHeatingStore } from '../store/useHeatingStore';

export type PipeEdgeData = Record<string, never>;

// Max nominal output from heat pump config
const MAX_KW = 4.5;

/** Interpolates between #0066ff (cold/low) → #ff3300 (hot/high) */
function heatColor(t: number): string {
  const clamped = Math.min(1, Math.max(0, t));
  const r = Math.round(clamped * 255);
  const g = Math.round(102 - clamped * 51);  // 102 → 51
  const b = Math.round(255 - clamped * 255); // 255 → 0
  return `rgb(${r},${g},${b})`;
}

export function PipeEdge({
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerEnd,
}: EdgeProps<PipeEdgeData>) {
  const pump = useHeatingStore((s) => s.snapshot?.heatPumpState ?? null);

  const outputKW = pump?.outputKW ?? 0;
  const t = outputKW / MAX_KW;
  const strokeColor = heatColor(t);
  // valveOpenPercent not yet in snapshot — default 100% → 10px max
  const strokeWidth = pump?.running ? 6 : 2;

  const [edgePath] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });

  return (
    <BaseEdge
      path={edgePath}
      markerEnd={markerEnd}
      style={{
        stroke: strokeColor,
        strokeWidth,
        transition: 'stroke 0.4s ease, stroke-width 0.3s ease',
        opacity: pump?.running ? 1 : 0.35,
      }}
    />
  );
}
