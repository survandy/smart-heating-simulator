import type { DecisionEngine } from '../../engine/DecisionEngine.js';
import { decisionFrameToControlDecision } from '../mappers/decisionFrame.js';
import type { ControlContext, ControlDecision, HeatingControlPolicy } from '../types.js';

/** Wraps {@link DecisionEngine} as a {@link HeatingControlPolicy} (thermostat path; forecast argument ignored by engine). */
export function createDecisionEnginePolicy(engine: DecisionEngine): HeatingControlPolicy {
  return {
    evaluate(context: ControlContext): ControlDecision {
      const frame = engine.evaluate(
        context.rooms,
        context.pump,
        context.weatherForecast,
        context.now,
      );
      return decisionFrameToControlDecision(frame, {
        pump: context.pump,
        now: context.now,
      });
    },
  };
}
