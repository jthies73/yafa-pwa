import type { RoutineExerciseConfig } from "../db/types";
import { normalizeSlotConfig } from "../config/progression";

export function getConfigSetCount(config?: RoutineExerciseConfig): number {
  if (!config) return 3;
  const p = normalizeSlotConfig(config);
  if (p.setStructure === "topset_backoff") {
    return 1 + (p.backOffSets ?? 3);
  }
  return p.targetSets;
}
