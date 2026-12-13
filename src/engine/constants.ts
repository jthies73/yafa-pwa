// ----------------------------------------------
// Engine tuning constants — single source of every magic number the
// workout engine relies on. Pure data; no logic.
// ----------------------------------------------

// --- Time ---

export const DAY_MS = 24 * 60 * 60 * 1000;
/** A training week. Every week boundary is exactly this from its anchor. */
export const WEEK_MS = 7 * DAY_MS;

// --- Locked domain rules ---

/** Default RPE the prescribed load aims for AND the rules judge against. */
export const DEFAULT_TARGET_RPE = 8;
/** Fraction the c1RM drops on a reset (−10%). */
export const RESET_DROP = 0.1;

// --- Calibration / matrix mechanics ---

/**
 * Granularity prescribed weights round to (0.1 kg). Real-world plate rounding
 * is absorbed by PRESCRIBED_WEIGHT_TOLERANCE_KG when judging logged sets.
 */
export const LOADABLE_INCREMENT_KG = 0.1;

/**
 * Tolerance band for "weight == prescribed", consumed only via engine/comparison.ts.
 * A logged set within ±2.5 kg of the prescribed weight counts as "at" it.
 */
export const PRESCRIBED_WEIGHT_TOLERANCE_KG = 2.5;

/**
 * Qualifying set gate: honest and near-limit (RPE ≥ 8, 1 ≤ reps ≤ 10, totalLoad > 0).
 * Shared between analytics e1RM charts, catch-up, and cold-start seeding.
 */
export const QUALIFYING_MIN_RPE = 8;
export const QUALIFYING_MAX_REPS = 10;

// --- c1RM catch-up (HEURISTIC — explicitly tunable) ---
//
// When a session's corroborated demonstrated e1RM diverges from c1RM by more
// than ±10%, evaluation proposes a recalibration closing 70% of the gap in one
// move rather than nibbling by one increment.
export const CATCHUP_THRESHOLD = 0.1;
export const CATCHUP_CLOSE_FRACTION = 0.7;

// --- RPE matrix grid bounds (mirror src/db/rpeMatrix.ts) ---

export const MATRIX_MIN_REPS = 1;
export const MATRIX_MAX_REPS = 15;
export const MATRIX_MIN_RPE = 6;
export const MATRIX_MAX_RPE = 10;
/** RPE columns are spaced every 0.5; snapRpe rounds to this grid. */
export const RPE_STEP = 0.5;
