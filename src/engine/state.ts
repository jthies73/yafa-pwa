import type {
  ProgressionState,
  RpeMatrix,
  Set as LoggedSet,
  WeightIncrementUnit,
} from "../db/types";
import {
  CATCHUP_CLOSE_FRACTION,
  CATCHUP_THRESHOLD,
  RESET_DROP,
} from "./constants";
import { impliedE1rm, isQualifyingSet, seedE1rm } from "./matrix";

// ----------------------------------------------
// Minimal progression state math. Pure, immutable, clock-free.
//
// ProgressionState holds ONLY the unrounded total-load c1RM anchor and the
// lastWorkoutId idempotency guard. There are no hidden streaks, pending resets,
// or rep cursors. All c1RM changes are proposed by evaluation.ts and committed
// only when confirmed by the user.
// ----------------------------------------------

/** Blank state for an exercise that has never been calibrated. */
export function initState(exerciseId: string, now: number): ProgressionState {
  return {
    exerciseId,
    c1rm: null,
    lastWorkoutId: null,
    updated_at: now,
  };
}

/**
 * Raise c1RM by the configured increment on a win.
 *   • "kg"      → flat addition
 *   • "percent" → compounding % of current c1RM
 * Kept UNROUNDED; only rendered prescribed weights round.
 */
export function applyIncrement(
  c1rm: number,
  weightIncrement: number,
  incrementUnit: WeightIncrementUnit,
): number {
  return incrementUnit === "percent"
    ? c1rm * (1 + weightIncrement / 100)
    : c1rm + weightIncrement;
}

/** Drop c1RM by the fixed reset fraction (−10%). */
export function applyReset(c1rm: number): number {
  return c1rm * (1 - RESET_DROP);
}

/**
 * Pure state transition when the user confirms a proposal for `workoutId`.
 * Idempotent: returns `state` unchanged if `lastWorkoutId === workoutId`.
 */
export function applyProposalToState(
  state: ProgressionState,
  proposedC1rm: number,
  workoutId: string,
  now: number,
): ProgressionState {
  if (state.lastWorkoutId === workoutId) return state;
  return {
    ...state,
    c1rm: proposedC1rm,
    lastWorkoutId: workoutId,
    updated_at: now,
  };
}

// ----------------------------------------------
// c1RM catch-up (large divergence detection).
// ----------------------------------------------

/**
 * Anti-fluke pick: the item whose value is 2nd-furthest from `anchor`, or the
 * sole item when there is only one. Dropping the single most-extreme observation
 * stops one mistyped/fluke set from triggering catch-up in either direction.
 */
export function representativeByDistance<T>(
  items: T[],
  valueOf: (item: T) => number,
  anchor: number,
): T | null {
  if (items.length === 0) return null;
  const byDistance = [...items].sort(
    (a, b) => Math.abs(valueOf(b) - anchor) - Math.abs(valueOf(a) - anchor),
  );
  return byDistance[Math.min(1, byDistance.length - 1)];
}

/**
 * Corroborated demonstrated e1RM from a session's qualifying e1RMs (RPE ≥ 8,
 * reps ≤ 10). Null when no positive observations exist.
 */
export function corroboratedE1rm(
  sessionE1rms: number[],
  anchor: number,
): number | null {
  return representativeByDistance(
    sessionE1rms.filter((e) => e > 0),
    (e) => e,
    anchor,
  );
}

/**
 * Catch c1RM up to a corroborated demonstrated e1RM. Returns `c1rm` unchanged
 * unless relative divergence exceeds ±CATCHUP_THRESHOLD (±10%); when exceeded,
 * closes CATCHUP_CLOSE_FRACTION (70%) of the gap in one move. Kept unrounded.
 */
export function catchUpC1rm(c1rm: number, estimate: number | null): number {
  if (estimate == null || c1rm <= 0) return c1rm;
  const gap = estimate - c1rm;
  if (Math.abs(gap) / c1rm <= CATCHUP_THRESHOLD) return c1rm;
  return c1rm + gap * CATCHUP_CLOSE_FRACTION;
}

/**
 * Best e1RM to anchor live mid-session calculations (WorkoutCalculatorPanel):
 *   • No persisted c1RM yet → seed from session sets (qualifying, then usable).
 *   • Persisted c1RM exists → returns it unless session's qualifying sets
 *     diverge past ±10%, in which case returns the caught-up estimate.
 */
export function liveEffectiveE1rm(
  matrix: RpeMatrix,
  sessionSets: LoggedSet[],
  currentC1rm: number | null,
): number | null {
  if (currentC1rm == null) return seedE1rm(matrix, sessionSets);
  const sessionE1rms = sessionSets
    .filter(isQualifyingSet)
    .map((s) =>
      impliedE1rm(matrix, s.actualWeight, s.actualReps, s.actualRpe!),
    );
  return catchUpC1rm(currentC1rm, corroboratedE1rm(sessionE1rms, currentC1rm));
}
