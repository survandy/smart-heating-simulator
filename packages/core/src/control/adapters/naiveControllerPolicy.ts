import type { NaiveController } from '../../engine/NaiveController.js';
import { observabilityFromNaivePolicy } from '../reasonModel.js';
import type { ControlContext, ControlDecision, HeatingControlPolicy } from '../types.js';

/**
 * Wraps {@link NaiveController} as a {@link HeatingControlPolicy}.
 * Comparison physics still uses fixed benchmark flow (40 °C); this adapter exposes `action` only for parity with the legacy call path.
 */
export function createNaiveControllerPolicy(naive: NaiveController): HeatingControlPolicy {
  return {
    evaluate(context: ControlContext): ControlDecision {
      const action = naive.evaluate(context.rooms, context.pump, context.now);
      const nowMs = context.now.getTime();
      if (action === 'START') {
        return {
          action: 'START',
          reason: 'PREHEAT_REQUIRED',
          explanation: 'Room(s) below naive thermostat threshold',
          ...observabilityFromNaivePolicy('START', context.pump, nowMs),
        };
      }
      if (action === 'STOP') {
        return {
          action: 'STOP',
          reason: 'ALL_COMFORTABLE',
          explanation: 'All rooms above naive thermostat upper band',
          ...observabilityFromNaivePolicy('STOP', context.pump, nowMs),
        };
      }
      return {
        action: 'HOLD',
        reason: 'ALL_COMFORTABLE',
        explanation: 'Naive thermostat HOLD',
        ...observabilityFromNaivePolicy('HOLD', context.pump, nowMs),
      };
    },
  };
}
