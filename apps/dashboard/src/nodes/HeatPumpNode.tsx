import { Handle, Position } from 'reactflow';
import type { NodeProps } from 'reactflow';
import { useHeatingStore } from '../store/useHeatingStore';

export type HeatPumpNodeData = Record<string, never>;

const WIDTH = 180;
const HEIGHT = 220;

function StatusDot({ running }: { running: boolean }) {
  return (
    <span
      style={{
        display: 'inline-block',
        width: 10,
        height: 10,
        borderRadius: '50%',
        background: running ? '#4ade80' : '#475569',
        boxShadow: running ? '0 0 6px #4ade80' : 'none',
        marginRight: 6,
        verticalAlign: 'middle',
      }}
    />
  );
}

function MetricRow({ label, value, valueColor }: { label: string; value: string; valueColor?: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6 }}>
      <span style={{ color: '#64748b' }}>{label}</span>
      <span style={{ color: valueColor ?? '#e2e8f0', fontWeight: 600 }}>{value}</span>
    </div>
  );
}

export function HeatPumpNode(_props: NodeProps<HeatPumpNodeData>) {
  const pump = useHeatingStore((s) => s.snapshot?.heatPumpState ?? null);
  const override = useHeatingStore((s) => s.manualOverrideActive);

  const containerStyle: React.CSSProperties = {
    width: WIDTH,
    height: HEIGHT,
    background: '#0d1f35',
    border: `1px solid ${pump?.running ? '#1e6a3a' : '#1e4a7a'}`,
    borderRadius: 8,
    padding: '12px 14px',
    color: '#e2e8f0',
    fontFamily: 'monospace',
    fontSize: 12,
    boxSizing: 'border-box',
  };

  return (
    <div style={containerStyle}>
      {/* Handles for each room direction */}
      <Handle type="source" position={Position.Left}  id="left"  style={{ top: '30%', background: '#3b82f6' }} />
      <Handle type="source" position={Position.Right} id="right" style={{ top: '30%', background: '#3b82f6' }} />
      <Handle type="source" position={Position.Top}   id="top"   style={{ background: '#3b82f6' }} />
      <Handle type="source" position={Position.Bottom} id="bottom" style={{ background: '#3b82f6' }} />

      <div style={{ fontWeight: 700, fontSize: 13, color: '#93c5fd', letterSpacing: '0.05em', marginBottom: 8 }}>
        HEAT PUMP
      </div>

      <div style={{ fontSize: 14, marginBottom: 10 }}>
        <StatusDot running={pump?.running ?? false} />
        <span style={{ color: pump?.running ? '#4ade80' : '#94a3b8' }}>
          {pump?.running ? 'RUNNING' : 'STANDBY'}
        </span>
        {override && (
          <span style={{ marginLeft: 8, fontSize: 10, color: '#f59e0b', background: '#451a03', padding: '1px 4px', borderRadius: 3 }}>
            MANUAL
          </span>
        )}
      </div>

      {pump ? (
        <>
          {/* Output — dash when standby */}
          <MetricRow
            label="Output"
            value={pump.running ? `${pump.outputKW.toFixed(1)} kW` : '—'}
          />

          {/* COP — currentCOP is populated by HeatPumpModel even in standby.
               Shows '—' only before the first tick has run. */}
          {(() => {
            const cop = pump.currentCOP;
            const displayCOP = cop > 0 ? cop.toFixed(2) : '—';
            const copLabel = pump.running ? 'COP' : 'Potential COP';
            return (
              <MetricRow
                label={copLabel}
                value={displayCOP}
                valueColor={pump.running ? '#00ff88' : '#4a6a7a'}
              />
            );
          })()}

          {pump.flowTempC !== undefined && (
            <MetricRow label="Flow" value={`${pump.flowTempC.toFixed(1)}°C`} />
          )}

          {/* Brine / ground-source circuit temperature */}
          <MetricRow
            label="Source"
            value={`${pump.outdoorTempC.toFixed(1)}°C brine`}
            valueColor="#64a0b8"
          />

          <MetricRow label="Cycles"  value={String(pump.cycleCount)} />
          <MetricRow label="Runtime" value={`${pump.runtimeTodayMinutes} min`} />
        </>
      ) : (
        <div style={{ color: '#475569', marginTop: 16, textAlign: 'center' }}>No data</div>
      )}
    </div>
  );
}
