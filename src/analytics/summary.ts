import type { Exercise, Set as LoggedSet, Workout } from "../db/types";
import {
  bodyweightOffsetKg,
  liftSets,
  pickBodyweightAt,
} from "../engine/bodyweight";
import {
  impliedE1rm,
  isQualifyingSet,
  peakImpliedE1rm,
  resolveRpeMatrix,
} from "../engine/matrix";
import type { TimestampedValue } from "./compute";

// ----------------------------------------------
// Post-workout summary (pure). Reports what happened in a session: duration,
// volume, prescribed-set completion adherence, and any PRs.
//
// Pipeline stage: finish workout (display only). Adherence is ANALYTICS-ONLY and
// never feeds the progression step — c1RM proposals come solely from the engine.
// ----------------------------------------------

/** Completed vs planned working-set counts. */
export interface SetCounts {
  completed: number;
  planned: number;
}

export interface AdherenceResult {
  score: number; // 0..100 integer
  completedPrescribedSets: number;
  totalPrescribedSets: number;
}

export type PrType = "e1rm" | "rep" | "volume";

/** One progression marker earned in the session. */
export interface PrResult {
  exerciseId: string;
  exerciseName: string;
  type: PrType;
  e1rm?: number;
  weight?: number;
  reps?: number;
  rpe?: number;
  volume?: number;
}

export interface WorkoutSummary {
  durationMs: number;
  sets: SetCounts;
  volumeLoad: number;
  adherence: AdherenceResult | null;
  prs: PrResult[];
}

export interface SummaryInput {
  workout: Workout;
  history: Workout[]; // MUST exclude the current session
  exercisesById: Map<string, Exercise>;
  plannedCounts: Record<string, number>;
  // All logged bodyweight entries. e1RM PRs compare TOTAL loads: each session's
  // sets are lifted by ITS OWN workout-time bodyweight (capacity at the time),
  // so logging a new bodyweight never creates or destroys past PRs.
  bodyweightEntries?: TimestampedValue[];
}

const volumeOf = (sets: LoggedSet[]) =>
  sets.reduce((sum, s) => sum + s.actualWeight * s.actualReps, 0);

/** All sets logged for an exercise within a single workout (merged slots). */
function setsForExercise(workout: Workout, exerciseId: string): LoggedSet[] {
  return workout.exercises
    .filter((e) => e.exerciseId === exerciseId)
    .flatMap((e) => e.sets);
}

/**
 * Prescribed-set completion ratio (0..100), or null when the session has zero
 * prescribed sets (e.g. an ad-hoc workout). Extra sets neither penalize nor
 * push the score above 100%, and weight/rep/RPE deviations do not affect it.
 */
export function computeAdherence(
  workout: Workout,
  plannedCounts: Record<string, number>,
): AdherenceResult | null {
  let completedPrescribedSets = 0;
  let totalPrescribedSets = 0;

  for (const [exerciseId, rawPlanned] of Object.entries(plannedCounts)) {
    const planned = Math.max(0, rawPlanned);
    if (planned === 0) continue;
    const logged = setsForExercise(workout, exerciseId).length;
    completedPrescribedSets += Math.min(logged, planned);
    totalPrescribedSets += planned;
  }

  if (totalPrescribedSets === 0) return null;

  const score = Math.round(
    (Math.min(completedPrescribedSets, totalPrescribedSets) /
      totalPrescribedSets) *
      100,
  );
  return { score, completedPrescribedSets, totalPrescribedSets };
}

function detectPrs(input: SummaryInput): PrResult[] {
  const { workout, history, exercisesById } = input;
  const bwEntries = input.bodyweightEntries ?? [];
  const sessionBodyweight = pickBodyweightAt(bwEntries, workout.startTime);
  const prs: PrResult[] = [];
  const seen = new Set<string>();

  for (const we of workout.exercises) {
    if (seen.has(we.exerciseId)) continue;
    seen.add(we.exerciseId);
    const exercise = exercisesById.get(we.exerciseId);
    if (!exercise) continue;
    const matrix = resolveRpeMatrix(exercise.id);
    const sessionSets = setsForExercise(workout, we.exerciseId);

    // e1RM PR: the session's best honest set beats every prior honest set.
    // Both sides are lifted to total load with their own workout-time bodyweight.
    const sessionOffset = bodyweightOffsetKg(
      exercise.bodyweightFactor,
      sessionBodyweight,
    );
    const sessionPeak = peakImpliedE1rm(
      matrix,
      liftSets(sessionSets, sessionOffset),
    );
    if (sessionPeak) {
      let historicalBest = 0;
      for (const w of history) {
        const offset = bodyweightOffsetKg(
          exercise.bodyweightFactor,
          pickBodyweightAt(bwEntries, w.startTime),
        );
        for (const s of liftSets(setsForExercise(w, we.exerciseId), offset)) {
          if (!isQualifyingSet(s)) continue;
          historicalBest = Math.max(
            historicalBest,
            impliedE1rm(matrix, s.actualWeight, s.actualReps, s.actualRpe!),
          );
        }
      }
      if (sessionPeak.e1rm > historicalBest) {
        prs.push({
          exerciseId: we.exerciseId,
          exerciseName: exercise.name,
          type: "e1rm",
          e1rm: sessionPeak.e1rm,
          // Back to the ADDED weight the user loaded (the peak set is lifted).
          weight: sessionPeak.set.actualWeight - sessionOffset,
          reps: sessionPeak.set.actualReps,
          rpe: sessionPeak.set.actualRpe,
        });
      }
    }

    // Volume PR: session tonnage beats every prior session's for this exercise.
    const sessionVolume = volumeOf(sessionSets);
    if (sessionVolume > 0) {
      let historicalVolume = 0;
      for (const w of history) {
        historicalVolume = Math.max(
          historicalVolume,
          volumeOf(setsForExercise(w, we.exerciseId)),
        );
      }
      if (sessionVolume > historicalVolume) {
        prs.push({
          exerciseId: we.exerciseId,
          exerciseName: exercise.name,
          type: "volume",
          volume: sessionVolume,
        });
      }
    }
  }
  return prs;
}

export function computeWorkoutSummary(input: SummaryInput): WorkoutSummary {
  const { workout, plannedCounts } = input;

  const allSets = workout.exercises.flatMap((e) => e.sets);
  const completed = allSets.length;
  const planned = Object.values(plannedCounts).reduce((a, b) => a + b, 0);

  return {
    durationMs:
      workout.endTime && workout.startTime
        ? Math.max(0, workout.endTime - workout.startTime)
        : 0,
    sets: { completed, planned },
    volumeLoad: volumeOf(allSets),
    adherence: computeAdherence(workout, plannedCounts),
    prs: detectPrs(input),
  };
}
