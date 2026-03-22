import { Handle, Position } from 'reactflow';
import type { NodeProps } from 'reactflow';
import { useHeatingStore } from '../store/useHeatingStore';

export type OutdoorNodeData = Record<string, never>;

const WIDTH = 140;
const HEIGHT = 100;

export function OutdoorNode(_props: NodeProps<OutdoorNodeData>) {
  const snapshot = useHeatingStore((s) => s.snapshot);

  const containerStyle: React.CSSProperties = {
    width: WIDTH,
    height: HEIGHT,
    background: '#0a1628',
    border: '1px solid #1e3a5f',
    borderRadius: 8,
    padding: '8px 10px',
    color: '#e2e8f0',
    fontFamily: 'monospace',
    fontSize: 11,
    boxSizing: 'border-box',
  };

  const tempC = snapshot?.outdoorTempC;
  const solarW = snapshot?.solarIrradianceWm2;
  const tempColor = tempC === undefined ? '#475569' : tempC < 0 ? '#93c5fd' : tempC < 10 ? '#e2e8f0' : '#fbbf24';

  return (
    <div style={containerStyle}>
      <Handle type="source" position={Position.Top} style={{ background: '#475569' }} />

      <div style={{ fontWeight: 700, color: '#64748b', letterSpacing: '0.05em', marginBottom: 6 }}>
        OUTDOOR
      </div>

      <div style={{ fontSize: 22, fontWeight: 700, color: tempColor, lineHeight: 1 }}>
        {tempC !== undefined ? `${tempC.toFixed(1)}°C` : '—'}
      </div>

      <div style={{ color: '#94a3b8', marginTop: 2, fontSize: 10 }}>
        Tallinn, EE
      </div>

      <div style={{ color: '#64748b', marginTop: 2 }}>
        ☀ {solarW !== undefined ? `${Math.round(solarW)} W/m²` : '—'}
      </div>
    </div>
  );
}
