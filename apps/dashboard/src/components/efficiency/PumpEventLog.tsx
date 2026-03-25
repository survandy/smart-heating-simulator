import type { SimTrackResult } from '@hc/core';
import { BORDER, DIM, FONT, MUTED, SURFACE, TEXT } from './theme.js';
import { fmtTime } from './format.js';

export function PumpEventLog({ smart }: { smart: SimTrackResult }) {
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
            {['TIME', 'ACTION', 'KIND', 'REASON', 'EXPLANATION'].map((h) => (
              <th key={h} style={{ padding: '6px 10px', textAlign: 'left', color: MUTED, fontWeight: 700, letterSpacing: '0.08em' }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {smart.pumpEvents.length === 0 && (
            <tr>
              <td colSpan={5} style={{ padding: '16px 10px', color: MUTED, textAlign: 'center' }}>No pump events in this run.</td>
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
              <td style={{ padding: '6px 10px', color: MUTED, fontSize: 10 }}>{ev.decisionKind ?? 'n/a'}</td>
              <td style={{ padding: '6px 10px', color: TEXT }}>{ev.reason}</td>
              <td style={{ padding: '6px 10px', color: MUTED }}>{ev.explanation || 'n/a'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
