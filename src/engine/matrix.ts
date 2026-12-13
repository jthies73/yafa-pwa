import type { RpeMatrix, Set as LoggedSet } from "../db/types";
import { DEFAULT_RPE_MATRIX } from "../db/rpeMatrix";
import {
  LOADABLE_INCREMENT_KG,
  MATRIX_MAX_REPS,
  MATRIX_MAX_RPE,
  MATRIX_MIN_REPS,
  MATRIX_MIN_RPE,
  QUALIFYING_MAX_REPS,
  QUALIFYING_MIN_RPE,
  RPE_STEP,
} from "./constants";

// ----------------------------------------------
// RPE matrix + e1RM math. The global RTS matrix maps (reps, RPE) → percentage
// of 1RM as a decimal (0..1); see src/db/rpeMatrix.ts (reps 1–15, RPE 6–10 in
// 0.5 steps, monotone). Everything the engine does with weight goes through
// these helpers.
//
// Invariants:
//   • c1RM is kept UNROUNDED; only rendered prescribed weights round via
//     roundToLoadable.
//   • All 1RM math operates in TOTAL-load space (added + bodyweight share).
//     Callers lift sets at the boundary (src/engine/bodyweight.ts).
//   • All consumers obtain their matrix through resolveRpeMatrix(exerciseId?)
//     so per-exercise matrix learning can be reintroduced cleanly later without
//     rewiring callers.
// ----------------------------------------------

/**
 * Resolve the RPE matrix to use for an exercise. Currently returns the global
 * DEFAULT_RPE_MATRIX; kept as an intentional extensibility seam for future
 * per-exercise curve models.
 */
export function resolveRpeMatrix(_exerciseId?: string): RpeMatrix {
  return DEFAULT_RPE_MATRIX;
}

/** Round half-up to the 0.5 RPE grid, then clamp to the matrix's RPE range. */
export function snapRpe(rpe: number): number {
  const snapped = Math.round(rpe / RPE_STEP) * RPE_STEP;
  return Math.min(MATRIX_MAX_RPE, Math.max(MATRIX_MIN_RPE, snapped));
}

/** Round to an integer rep count and clamp to the matrix rows (1–15). */
export function clampLookupReps(reps: number): number {
  return Math.min(MATRIX_MAX_REPS, Math.max(MATRIX_MIN_REPS, Math.round(reps)));
}

/** Sorted numeric keys of an object whose keys are numbers-as-strings. */
function numericKeys(obj: Record<number, unknown>): number[] {
  return Object.keys(obj)
    .map(Number)
    .sort((a, b) => a - b);
}

/**
 * Percentage of 1RM at (reps, rpe), as a decimal.
 * Exact integer rep-row lookup; linear interpolation on the RPE axis; clamped
 * at grid edges (never extrapolates past 6–10 RPE or 1–15 reps).
 */
export function matrixPct(
  matrix: RpeMatrix,
  reps: number,
  rpe: number,
): number {
  const r = clampLookupReps(reps);
  let row = matrix[r];
  if (!row) {
    const rows = Object.keys(matrix)
      .map(Number)
      .sort((a, b) => Math.abs(a - r) - Math.abs(b - r));
    if (rows.length === 0) {
      throw new Error("matrixPct: empty RPE matrix");
    }
    row = matrix[rows[0]];
  }

  const cols = numericKeys(row);
  const lo = cols[0];
  const hi = cols[cols.length - 1];
  const clampedRpe = Math.min(hi, Math.max(lo, rpe));

  if (row[clampedRpe] !== undefined) return row[clampedRpe];

  let lower = lo;
  let upper = hi;
  for (const c of cols) {
    if (c <= clampedRpe) lower = c;
    if (c >= clampedRpe) {
      upper = c;
      break;
    }
  }
  if (upper === lower) return row[lower];
  const t = (clampedRpe - lower) / (upper - lower);
  return row[lower] + t * (row[upper] - row[lower]);
}

/** Implied e1RM of a (weight, reps, rpe) set: weight ÷ percentage. */
export function impliedE1rm(
  matrix: RpeMatrix,
  weight: number,
  reps: number,
  rpe: number,
): number {
  if (weight <= 0) return 0;
  const pct = matrixPct(matrix, reps, rpe);
  return pct > 0 ? weight / pct : 0;
}

/** Raw unrounded weight for an e1RM (or c1RM) at (reps, rpe): e1rm × percentage. */
export function weightFromE1rm(
  matrix: RpeMatrix,
  e1rm: number,
  reps: number,
  rpe: number,
): number {
  return e1rm * matrixPct(matrix, reps, rpe);
}

/** Round a weight to the nearest loadable increment (0.1 kg by default). */
export function roundToLoadable(
  weight: number,
  increment: number = LOADABLE_INCREMENT_KG,
): number {
  if (increment <= 0) return weight;
  return Number((Math.round(weight / increment) * increment).toFixed(3));
}

/**
 * Qualifying set gate: RPE ≥ 8, 1 ≤ reps ≤ 10, and positive total load.
 * Shared between analytics e1RM charts, catch-up, and cold-start seeding.
 */
export function isQualifyingSet(set: LoggedSet): boolean {
  return (
    set.actualRpe != null &&
    set.actualRpe >= QUALIFYING_MIN_RPE &&
    set.actualReps >= 1 &&
    set.actualReps <= QUALIFYING_MAX_REPS &&
    set.actualWeight > 0
  );
}

export interface PeakE1rm {
  e1rm: number;
  set: LoggedSet;
}

/**
 * Relaxed gate used ONLY as a cold-start seeding fallback: any set with real
 * RPE, reps ≥ 1, and positive load (sub-limit sets understate capacity, so
 * seeding from them is conservative and lets high-rep / low-RPE first sessions
 * establish an anchor).
 */
function isUsableSet(set: LoggedSet): boolean {
  return set.actualRpe != null && set.actualReps >= 1 && set.actualWeight > 0;
}

/**
 * Highest implied e1RM across a set list (peak, not mean). Null when no set is
 * eligible. Stable tie-break: first set achieving the max wins.
 */
export function peakImpliedE1rm(
  matrix: RpeMatrix,
  sets: LoggedSet[],
  allowSubThreshold = false,
): PeakE1rm | null {
  const eligible = allowSubThreshold ? isUsableSet : isQualifyingSet;
  let best: PeakE1rm | null = null;
  for (const set of sets) {
    if (!eligible(set)) continue;
    const e1rm = impliedE1rm(
      matrix,
      set.actualWeight,
      set.actualReps,
      set.actualRpe!,
    );
    if (best === null || e1rm > best.e1rm) best = { e1rm, set };
  }
  return best;
}

/**
 * Cold-start anchor e1RM: peak qualifying set, falling back to peak usable set.
 */
export function seedE1rm(matrix: RpeMatrix, sets: LoggedSet[]): number | null {
  return (
    (peakImpliedE1rm(matrix, sets) ?? peakImpliedE1rm(matrix, sets, true))
      ?.e1rm ?? null
  );
}
