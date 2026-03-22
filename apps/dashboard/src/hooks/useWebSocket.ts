import { useEffect, useRef } from 'react';
import type { SimulationSnapshot, DecisionFrame } from '@hc/shared';
import type { ComparisonReport } from '@hc/core';
import { useHeatingStore } from '../store/useHeatingStore';

type ConnectionStatus = 'connecting' | 'connected' | 'disconnected';

type WsMessage =
  | { type: 'snapshot'; payload: SimulationSnapshot }
  | { type: 'decision'; payload: DecisionFrame }
  | { type: 'comparison'; payload: ComparisonReport };

const RECONNECT_DELAY_MS = 3_000;

export function useWebSocket(wsUrl: string): { status: ConnectionStatus } {
  const setSnapshot = useHeatingStore((s) => s.setSnapshot);
  const addDecision = useHeatingStore((s) => s.addDecision);
  const setConnectionStatus = useHeatingStore((s) => s.setConnectionStatus);
  const setComparison = useHeatingStore((s) => s.setComparison);

  // Ref keeps the latest status without causing the effect to re-run
  const statusRef = useRef<ConnectionStatus>('connecting');
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unmountedRef = useRef(false);

  useEffect(() => {
    unmountedRef.current = false;

    function connect(): void {
      if (unmountedRef.current) return;

      statusRef.current = 'connecting';
      setConnectionStatus('connecting');

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (unmountedRef.current) { ws.close(); return; }
        statusRef.current = 'connected';
        setConnectionStatus('connected');
      };

      ws.onmessage = (event: MessageEvent<string>) => {
        if (unmountedRef.current) return;
        let msg: WsMessage;
        try {
          msg = JSON.parse(event.data) as WsMessage;
        } catch {
          return;
        }
        if (msg.type === 'snapshot') setSnapshot(msg.payload);
        else if (msg.type === 'decision') addDecision(msg.payload);
        else if (msg.type === 'comparison') setComparison(msg.payload);
      };

      ws.onclose = () => {
        if (unmountedRef.current) return;
        statusRef.current = 'disconnected';
        setConnectionStatus('disconnected');
        reconnectTimer.current = setTimeout(connect, RECONNECT_DELAY_MS);
      };

      ws.onerror = () => {
        // onerror is always followed by onclose — let onclose handle reconnect
        ws.close();
      };
    }

    connect();

    return () => {
      unmountedRef.current = true;
      if (reconnectTimer.current !== null) {
        clearTimeout(reconnectTimer.current);
        reconnectTimer.current = null;
      }
      if (wsRef.current !== null) {
        wsRef.current.onclose = null; // prevent reconnect on intentional close
        wsRef.current.close();
        wsRef.current = null;
      }
      setConnectionStatus('disconnected');
    };
    // wsUrl is intentionally the only dep — changing URL triggers full reconnect
  }, [wsUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  return { status: statusRef.current };
}
