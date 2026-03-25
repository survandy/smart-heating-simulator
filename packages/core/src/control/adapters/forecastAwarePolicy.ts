import type { ForecastAwareController } from '../../engine/ForecastAwareController.js';
import { heatingCommandToControlDecision } from '../mappers/heatingCommand.js';
import type { ControlContext, ControlDecision, HeatingControlPolicy } from '../types.js';

/** Wraps {@link ForecastAwareController} as a {@link HeatingControlPolicy}. */
export function createForecastAwarePolicy(controller: ForecastAwareController): HeatingControlPolicy {
  return {
    evaluate(context: ControlContext): ControlDecision {
      const cmd = controller.evaluate(
        context.rooms,
        context.pump,
        context.weatherForecast,
        context.now,
        context.priceForecast,
      );
      return heatingCommandToControlDecision(cmd, {
        pump: context.pump,
        now: context.now,
      });
    },
  };
}
