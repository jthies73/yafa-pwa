import type { RpeMatrix, SetStructure } from "../db/types";
import type { EffectiveSlotConfig } from "./periodization";
import { roundToLoadable, weightFromE1rm } from "./matrix";

// ----------------------------------------------
// Prescription. Pure rendering of an exercise's effective (already periodized)
// slot config + c1RM into concrete sets for preview and workout start.
//
// Invariants:
//   • Single targetRpe prescribes the load (no separate rpeCeiling).
//   • Zero DB side effects — preview and workout start run this exact same pipeline.
//   • Cold start (c1rm == null): weights render as null (free entry).
//   • Top-set + back-off: back-off reps are explicit (never matrix-derived), have
//     no target RPE (rpe: null), and carry a provisional weight derived from the
//     prescribed top set until the actual top set is logged in-session.
//   • Weight spaces: c1RM is TOTAL load; output weights are ADDED weight
//     (bodyweightOffsetKg subtracted before rounding; may be negative for assistance).
// ----------------------------------------------

export interface PrescribedSet {
  reps: number;
  rpe: number | null; // null on back-off sets
  weight: number | null; // null on cold start (c1rm == null)
  role: "straight" | "top" | "backoff";
  // Back-off only: true while derived from prescribed (not actual logged) top set.
  provisional?: boolean;
  // Back-off only: 1 - percentageDrop / 100 (shared with live top-set derivation).
  backoffFraction?: number;
}

export interface ExercisePrescription {
  exerciseId: string;
  setStructure: SetStructure;
  sets: PrescribedSet[];
  c1rm: number | null;
  isDeload: boolean;
}

export interface PrescriptionInput {
  exerciseId: string;
  config: EffectiveSlotConfig;
  c1rm: number | null;
  matrix: RpeMatrix;
  // bodyweightFactor × bodyweight (kg). Subtracted before rounding so output
  // weights are ADDED weight. 0/absent ⇒ no-op.
  bodyweightOffsetKg?: number;
}

/**
 * Derive a back-off set's ADDED weight from a top-set ADDED weight, applying
 * the percentage drop in TOTAL-load space:
 *   roundToLoadable((topWeight + bwOffset) × (1 − percentageDrop / 100) − bwOffset)
 *
 * Shared by initial provisional prescription and live in-session top-set →
 * back-off updates so the two can never disagree.
 */
export function deriveBackoffWeight(
  topWeight: number,
  percentageDrop: number,
  bodyweightOffsetKg = 0,
): number {
  const backoffFraction = 1 - percentageDrop / 100;
  return roundToLoadable(
    (topWeight + bodyweightOffsetKg) * backoffFraction - bodyweightOffsetKg,
  );
}

/**
 * Same formula as deriveBackoffWeight when given the precomputed fraction
 * (1 - percentageDrop / 100), convenient for tracker rows storing backoffFraction.
 */
export function deriveBackoffWeightFromFraction(
  topWeight: number,
  backoffFraction: number,
  bodyweightOffsetKg = 0,
): number {
  return roundToLoadable(
    (topWeight + bodyweightOffsetKg) * backoffFraction - bodyweightOffsetKg,
  );
}

export function prescribeExercise(
  input: PrescriptionInput,
): ExercisePrescription {
  const { exerciseId, config, c1rm, matrix } = input;
  const offset = input.bodyweightOffsetKg ?? 0;

  const load = (reps: number, rpe: number): number | null => {
    if (c1rm == null) return null;
    return roundToLoadable(weightFromE1rm(matrix, c1rm, reps, rpe) - offset);
  };

  if (config.setStructure === "topset_backoff") {
    const topWeight = load(config.targetReps, config.targetRpe);
    const backoffFraction = 1 - config.percentageDrop / 100;
    const backWeight =
      topWeight == null
        ? null
        : deriveBackoffWeight(topWeight, config.percentageDrop, offset);

    const sets: PrescribedSet[] = [
      {
        reps: config.targetReps,
        rpe: config.targetRpe,
        weight: topWeight,
        role: "top",
      },
    ];

    for (let i = 0; i < config.backOffSets; i++) {
      sets.push({
        reps: config.backOffReps,
        rpe: null,
        weight: backWeight,
        role: "backoff",
        provisional: true,
        backoffFraction,
      });
    }

    return {
      exerciseId,
      setStructure: "topset_backoff",
      sets,
      c1rm,
      isDeload: config.isDeload,
    };
  }

  const weight = load(config.targetReps, config.targetRpe);
  const sets: PrescribedSet[] = Array.from(
    { length: config.targetSets },
    () => ({
      reps: config.targetReps,
      rpe: config.targetRpe,
      weight,
      role: "straight" as const,
    }),
  );

  return {
    exerciseId,
    setStructure: "straight",
    sets,
    c1rm,
    isDeload: config.isDeload,
  };
}
