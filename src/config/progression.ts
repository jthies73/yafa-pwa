import type {
  RoutineExerciseConfig,
  SetStructure,
  WorkingFocus,
} from "../db/types";
import { WORKING_FOCUS_ORDER } from "./periodization";

// Single source of truth for routine-slot config defaults and normalization.

export const DEFAULT_SLOT_CONFIG: RoutineExerciseConfig = {
  setStructure: "straight",
  targetSets: 3,
  targetReps: 8,
  targetRpe: 8,
  weightIncrement: 2.5,
  incrementUnit: "kg",
  drivesProgression: true,
  periodized: true,
};

export const DEFAULT_TOPSET_EXTRAS = {
  backOffSets: 3,
  percentageDrop: 10,
} as const;

/** Build a fresh default config for the chosen set structure. */
export function defaultSlotConfig(
  setStructure: SetStructure = "straight",
  overrides?: Partial<RoutineExerciseConfig>,
): RoutineExerciseConfig {
  const base: RoutineExerciseConfig =
    setStructure === "topset_backoff"
      ? {
          ...DEFAULT_SLOT_CONFIG,
          setStructure: "topset_backoff",
          targetReps: 5,
          backOffSets: DEFAULT_TOPSET_EXTRAS.backOffSets,
          backOffReps: 5,
          percentageDrop: DEFAULT_TOPSET_EXTRAS.percentageDrop,
        }
      : { ...DEFAULT_SLOT_CONFIG, setStructure: "straight" };

  return { ...base, ...overrides, setStructure };
}

/** Clean a per-focus rep override map, returning undefined when empty. */
export function sanitizeFocusReps(
  raw?: Partial<Record<WorkingFocus, number>>,
): Partial<Record<WorkingFocus, number>> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const clean: Partial<Record<WorkingFocus, number>> = {};
  let hasAny = false;
  for (const focus of WORKING_FOCUS_ORDER) {
    const val = raw[focus];
    if (typeof val === "number" && Number.isFinite(val) && val >= 1) {
      clean[focus] = Math.round(val);
      hasAny = true;
    }
  }
  return hasAny ? clean : undefined;
}

/**
 * Fill any missing fields on a stored RoutineExerciseConfig from defaults
 * (saved values always win). Explicit `undefined` keys are ignored.
 */
export function normalizeSlotConfig(
  saved?: Partial<RoutineExerciseConfig>,
): RoutineExerciseConfig {
  const structure: SetStructure =
    saved?.setStructure === "topset_backoff" ? "topset_backoff" : "straight";

  const targetSets = saved?.targetSets ?? DEFAULT_SLOT_CONFIG.targetSets;
  const targetReps = saved?.targetReps ?? DEFAULT_SLOT_CONFIG.targetReps;
  const targetRpe = saved?.targetRpe ?? DEFAULT_SLOT_CONFIG.targetRpe;
  const weightIncrement =
    saved?.weightIncrement ?? DEFAULT_SLOT_CONFIG.weightIncrement;
  const incrementUnit = saved?.incrementUnit === "percent" ? "percent" : "kg";
  const drivesProgression =
    saved?.drivesProgression ?? DEFAULT_SLOT_CONFIG.drivesProgression;
  const periodized = saved?.periodized ?? DEFAULT_SLOT_CONFIG.periodized;
  const focusReps = sanitizeFocusReps(saved?.focusReps);

  const base: RoutineExerciseConfig = {
    setStructure: structure,
    targetSets,
    targetReps,
    targetRpe,
    weightIncrement,
    incrementUnit,
    drivesProgression,
    periodized,
    ...(focusReps ? { focusReps } : {}),
  };

  if (structure === "topset_backoff") {
    base.backOffSets = saved?.backOffSets ?? DEFAULT_TOPSET_EXTRAS.backOffSets;
    base.backOffReps = saved?.backOffReps ?? targetReps;
    base.percentageDrop =
      saved?.percentageDrop ?? DEFAULT_TOPSET_EXTRAS.percentageDrop;
  }

  return base;
}
