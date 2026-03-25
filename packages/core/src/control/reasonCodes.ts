/** Rich observability vocabulary for {@link ControlDecision.decisionKind}. */
export type ControlDecisionKind =
  | 'COMFORT_RECOVERY'
  | 'PRICE_PREHEAT'
  | 'PRICE_DEFER'
  | 'CHEAP_WINDOW_CHARGE'
  | 'PEAK_AVOIDANCE'
  | 'SOLAR_EXPECTED'
  | 'NIGHT_SETBACK'
  | 'COMPRESSOR_MIN_OFF'
  | 'COMPRESSOR_MIN_ON'
  | 'NO_HEAT_DEMAND'
  | 'FLOW_TEMP_ADJUSTED';

/** Secondary tags for {@link ControlDecision.insightTags}. */
export type ControlInsightTag =
  | 'CHEAP_WINDOW_CHARGE'
  | 'PEAK_AVOIDANCE'
  | 'SOLAR_EXPECTED'
  | 'NIGHT_SETBACK'
  | 'FLOW_TEMP_ADJUSTED'
  | 'FORECAST_PREHEAT'
  | 'FORECAST_WARMING'
  | 'COAST_DEFER_GUARD'
  | 'THERMAL_BUFFER_GUARD';
