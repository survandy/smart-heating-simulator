import { Handle, Position } from 'reactflow';
import type { NodeProps } from 'reactflow';
import type { RoomId } from '@hc/shared';
import { useHeatingStore } from '../store/useHeatingStore';

export type RoomNodeData = { roomId: RoomId; label: string };

const WIDTH = 200;
const HEIGHT = 160;

function TempBar({ current, target, min }: { current: number; target: number; min: number }) {
  const range = target - min || 1;
  const pct = Math.min(100, Math.max(0, ((current - min) / range) * 100));
  const hot = current >= target - 0.5;
  return (
    <div style={{ marginTop: 8, height: 6, borderRadius: 3, background: '#1e3a5f' }}>
      <div
        style={{
          width: `${pct}%`,
          height: '100%',
          borderRadius: 3,
          background: hot ? '#ff5a1f' : '#3b82f6',
          transition: 'width 0.4s ease',
        }}
      />
    </div>
  );
}

export function RoomNode({ data }: NodeProps<RoomNodeData>) {
  const room = useHeatingStore((s) => s.getRoomById(data.roomId));

  const containerStyle: React.CSSProperties = {
    width: WIDTH,
    height: HEIGHT,
    background: '#0d1f35',
    border: '1px solid #1e4a7a',
    borderRadius: 8,
    padding: '10px 12px',
    color: '#e2e8f0',
    fontFamily: 'monospace',
    fontSize: 12,
    boxSizing: 'border-box',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'space-between',
  };

  if (!room) {
    return (
      <div style={containerStyle}>
        <Handle type="target" position={Position.Right} />
        <span style={{ color: '#475569' }}>{data.label}</span>
      </div>
    );
  }

  const diff = room.currentTempC - room.targetTempC;
  const tempColor = diff >= -0.5 ? '#4ade80' : diff >= -2 ? '#facc15' : '#f87171';

  return (
    <div style={containerStyle}>
      <Handle type="target" position={Position.Right} style={{ background: '#3b82f6' }} />

      <div style={{ fontWeight: 700, fontSize: 13, color: '#93c5fd', letterSpacing: '0.05em' }}>
        {room.name.toUpperCase()}
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <div>
          <div style={{ fontSize: 28, fontWeight: 700, color: tempColor, lineHeight: 1 }}>
            {room.currentTempC.toFixed(1)}°
          </div>
          <div style={{ color: '#64748b', marginTop: 2 }}>
            target {room.targetTempC.toFixed(0)}°
          </div>
        </div>
        <div style={{ textAlign: 'right', color: '#64748b', fontSize: 11 }}>
          <div>min {room.minTempC}°</div>
          <div>{room.floorAreaM2} m²</div>
        </div>
      </div>

      <TempBar current={room.currentTempC} target={room.targetTempC} min={room.minTempC} />
    </div>
  );
}
