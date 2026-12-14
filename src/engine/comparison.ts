import { PRESCRIBED_WEIGHT_TOLERANCE_KG } from "./constants";

// ----------------------------------------------
// Shared prescribed-vs-actual weight comparison. Evaluation and in-session
// adjustment both judge "at prescribed weight" through this helper so the two
// pipelines never disagree. This is the only module that consumes
// PRESCRIBED_WEIGHT_TOLERANCE_KG.
// ----------------------------------------------

/** True when actual is within ±PRESCRIBED_WEIGHT_TOLERANCE_KG of target — "at prescribed". */
export const weightMatches = (actual: number, target: number): boolean =>
  Math.abs(actual - target) <= PRESCRIBED_WEIGHT_TOLERANCE_KG;
