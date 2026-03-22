import { useEffect, useState } from 'react';
import ScadaCanvas from './components/ScadaCanvas';
import EfficiencyPanel from './components/EfficiencyPanel';
import { useWebSocket } from './hooks/useWebSocket';
import { useHeatingStore } from './store/useHeatingStore';
import type { ComparisonReport } from '@hc/core';

const WS_URL = import.meta.env.VITE_WS_URL ?? 'ws://localhost:3001';
const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:3000';

const STATUS_COLOR: Record<string, string> = {
  connected: '#4ade80',
  connecting: '#facc15',
  disconnected: '#f87171',
};

type Tab = 'scada' | 'efficiency';

const FONT = "'IBM Plex Mono', monospace";

export default function App() {
  const { status } = useWebSocket(WS_URL);
  const connectionStatus = useHeatingStore((s) => s.connectionStatus);
  const snapshot = useHeatingStore((s) => s.snapshot);
  const lastComparison = useHeatingStore((s) => s.lastComparison);
  const setComparison = useHeatingStore((s) => s.setComparison);

  const [activeTab, setActiveTab] = useState<Tab>('scada');

  void status;

  // Fetch cached comparison report from REST on mount (WS only sends fresh reports)
  useEffect(() => {
    fetch(`${API_URL}/api/comparison/latest`)
      .then((r) => (r.ok ? (r.json() as Promise<ComparisonReport>) : Promise.reject()))
      .then(setComparison)
      .catch(() => {
        // Not yet available — will arrive via WebSocket when server run completes
      });
  }, [setComparison]);

  // Keep document title in sync with pump state
  useEffect(() => {
    const running = snapshot?.heatPumpState.running;
    document.title = running === undefined
      ? 'Heating Dashboard'
      : running
        ? '🔥 Heating Dashboard'
        : '❄ Heating Dashboard';
  }, [snapshot?.heatPumpState.running]);

  return (
    <div style={{
      width: '100vw',
      height: '100vh',
      background: '#07090f',
      display: 'flex',
      flexDirection: 'column',
      fontFamily: FONT,
      overflow: 'hidden',
    }}>
      {/* Header */}
      <header style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '8px 16px',
        background: '#0d1525',
        borderBottom: '1px solid #1a2a4a',
        flexShrink: 0,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
          <span style={{ color: '#7eb8ff', fontWeight: 700, fontSize: 13, letterSpacing: '0.12em' }}>
            SMART HEATING SIMULATOR
          </span>

          {/* Tab switcher */}
          <nav style={{ display: 'flex', gap: 2 }}>
            {(['scada', 'efficiency'] as Tab[]).map((tab) => (
              <button
                key={tab}
                onClick={() => setActiveTab(tab)}
                style={{
                  padding: '4px 14px',
                  borderRadius: 4,
                  border: `1px solid ${activeTab === tab ? '#2a4a8a' : '#1a2a3a'}`,
                  background: activeTab === tab ? '#0d1f3a' : 'transparent',
                  color: activeTab === tab ? '#7eb8ff' : '#3a5a7a',
                  cursor: 'pointer',
                  fontFamily: FONT,
                  fontSize: 11,
                  fontWeight: activeTab === tab ? 700 : 400,
                  letterSpacing: '0.08em',
                  textTransform: 'uppercase',
                  transition: 'all 0.12s ease',
                }}
              >
                {tab === 'scada' ? 'SCADA' : 'EFFICIENCY'}
                {tab === 'efficiency' && lastComparison && (
                  <span style={{
                    marginLeft: 6,
                    background: lastComparison.savedPercent >= 0 ? '#002a10' : '#2a0000',
                    color: lastComparison.savedPercent >= 0 ? '#00ff88' : '#ff4444',
                    borderRadius: 3,
                    padding: '1px 5px',
                    fontSize: 10,
                    fontWeight: 700,
                  }}>
                    {lastComparison.savedPercent >= 0 ? '−' : '+'}
                    {Math.abs(lastComparison.savedPercent).toFixed(0)}%
                  </span>
                )}
              </button>
            ))}
          </nav>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 16, fontSize: 11, color: '#3a5a7a' }}>
          {snapshot && (
            <span>{new Date(snapshot.simTime).toLocaleTimeString()}</span>
          )}
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{
              width: 7,
              height: 7,
              borderRadius: '50%',
              background: STATUS_COLOR[connectionStatus] ?? '#3a5a7a',
              display: 'inline-block',
              boxShadow: connectionStatus === 'connected' ? `0 0 4px ${STATUS_COLOR.connected}` : 'none',
            }} />
            {connectionStatus.toUpperCase()}
          </span>
        </div>
      </header>

      {/* Main content */}
      <main style={{ flex: 1, minHeight: 0, overflow: activeTab === 'efficiency' ? 'auto' : 'hidden' }}>
        {activeTab === 'scada' && <ScadaCanvas />}
        {activeTab === 'efficiency' && <EfficiencyPanel />}
      </main>
    </div>
  );
}
