import type {
  Exercise,
  Plan,
  ProgressionState,
  Routine,
  RpeMatrix,
  Set as LoggedSet,
  Workout,
} from "../db/types";
import { bodyweightOffsetKg, liftSets } from "./bodyweight";
import { weightMatches } from "./comparison";
import {
  impliedE1rm,
  isQualifyingSet,
  resolveRpeMatrix,
  seedE1rm,
} from "./matrix";
import {
  applyFocusProfile,
  resolveFocusProfile,
  type EffectiveSlotConfig,
} from "./periodization";
import { prescribeExercise, type ExercisePrescription } from "./prescription";
import {
  applyIncrement,
  applyReset,
  catchUpC1rm,
  corroboratedE1rm,
  initState,
} from "./state";

// ----------------------------------------------
// Post-workout evaluation (pure). Generates user-confirmable c1RM proposals
// without ever mutating persisted state.
//
// Rules (one unified loop):
//   1. Slots with drivesProgression === false are skipped completely.
//   2. Cold start (c1rm == null): seed from best qualifying set (relaxed fallback)
//      → proposal "seed" (defaultAccepted: true).
//   3. Large divergence (> ±10% between corroborated demonstrated e1RM and c1rm):
//      → proposal "recalibrate" closing 70% of gap (defaultAccepted: true).
//   4. Deload weeks: no increment or reset proposals (only seed or recalibrate).
//   5. Deterministic rules (within ±10%):
//      • Straight sets:
//        - Success: all prescribed sets done at prescribed weight (±2.5 kg),
//          actualReps ≥ targetReps, actualRpe ≤ targetRpe → "progress" (checked).
//        - Regression: worst set (highest RPE, tie-break fewest reps) at
//          prescribed weight (±2.5 kg) missed reps or overshot RPE
//          → "reset_recommended" (−10%, unchecked).
//        - Otherwise (missing RPE, off-prescription weight, incomplete without
//          miss) → hold (no proposal).
//      • Top set + back-off:
//        - Only the top set (first set by timestamp) judges success/regression
//          with the same criteria; back-offs never block or trigger resets.
//   6. Multiple drivesProgression slots for the same exercise in one routine:
//      precedence order seed > recalibrate > progress > reset_recommended.
// ----------------------------------------------

export type ProposalReason =
  "seed" | "recalibrate" | "progress" | "reset_recommended";

export interface ProgressionProposal {
  exerciseId: string;
  exerciseName: string;
  reason: ProposalReason;
  currentC1rm: number | null;
  proposedC1rm: number;
  delta: number | null; // proposedC1rm − currentC1rm (null on cold-start seed)
  defaultAccepted: boolean; // true for seed/recalibrate/progress; false for reset_recommended
}

const PROPOSAL_PRECEDENCE: Record<ProposalReason, number> = {
  seed: 4,
  recalibrate: 3,
  progress: 2,
  reset_recommended: 1,
};

/** Hardest set: highest RPE, tie-broken by fewest reps. Null for empty list. */
function worstSet(sets: LoggedSet[]): LoggedSet | null {
  if (sets.length === 0) return null;
  return sets.reduce((worst, s) => {
    const sr = s.actualRpe ?? -Infinity;
    const wr = worst.actualRpe ?? -Infinity;
    if (sr > wr) return s;
    if (sr === wr && s.actualReps < worst.actualReps) return s;
    return worst;
  });
}

function makeProposal(
  exerciseId: string,
  exerciseName: string,
  reason: ProposalReason,
  currentC1rm: number | null,
  proposedC1rm: number,
): ProgressionProposal {
  return {
    exerciseId,
    exerciseName,
    reason,
    currentC1rm,
    proposedC1rm,
    delta: currentC1rm == null ? null : proposedC1rm - currentC1rm,
    defaultAccepted: reason !== "reset_recommended",
  };
}

/** Demonstrated e1RM for catch-up in total-load space. */
function demonstratedE1rmForCatchUp(
  config: EffectiveSlotConfig,
  liftedSorted: LoggedSet[],
  matrix: RpeMatrix,
  anchor: number,
): number | null {
  if (config.setStructure === "topset_backoff") {
    const top = liftedSorted[0];
    if (top && isQualifyingSet(top)) {
      return impliedE1rm(
        matrix,
        top.actualWeight,
        top.actualReps,
        top.actualRpe!,
      );
    }
  }
  const qualifyingE1rms = liftedSorted
    .filter(isQualifyingSet)
    .map((s) =>
      impliedE1rm(matrix, s.actualWeight, s.actualReps, s.actualRpe!),
    );
  return corroboratedE1rm(qualifyingE1rms, anchor);
}

export interface EvaluateSlotInput {
  exerciseId: string;
  exerciseName: string;
  config: EffectiveSlotConfig;
  prescription: ExercisePrescription;
  state: ProgressionState;
  loggedSets: LoggedSet[]; // added space (need not be pre-sorted)
  matrix: RpeMatrix;
  bodyweightOffsetKg?: number;
}

/**
 * Evaluate a single routine slot's logged sets against its original prescription.
 * Returns a ProgressionProposal, or null on hold / skipped.
 */
export function evaluateSlot(
  input: EvaluateSlotInput,
): ProgressionProposal | null {
  const {
    exerciseId,
    exerciseName,
    config,
    prescription,
    state,
    loggedSets,
    matrix,
  } = input;

  if (!config.drivesProgression || loggedSets.length === 0) return null;

  const offsetKg = input.bodyweightOffsetKg ?? 0;
  const sorted = [...loggedSets].sort((a, b) => a.timestamp - b.timestamp);
  const lifted = liftSets(sorted, offsetKg);

  // 1. Cold start: seed from best qualifying set (relaxed fallback).
  if (state.c1rm == null) {
    const seeded = seedE1rm(matrix, lifted);
    if (seeded == null) return null;
    return makeProposal(exerciseId, exerciseName, "seed", null, seeded);
  }

  const c1rm = state.c1rm;

  // 2. Large divergence / catch-up (> ±10%): takes precedence over deterministic rules.
  const demoE1rm = demonstratedE1rmForCatchUp(config, lifted, matrix, c1rm);
  const caught = catchUpC1rm(c1rm, demoE1rm);
  if (caught !== c1rm) {
    return makeProposal(exerciseId, exerciseName, "recalibrate", c1rm, caught);
  }

  // 3. Deload weeks do not propose increments or regression resets.
  if (config.isDeload) return null;

  // 4. Deterministic rules (evaluated in added space against original prescription).
  const working = sorted.slice(0, prescription.sets.length);

  if (config.setStructure === "topset_backoff") {
    const top = working[0];
    const prescribedTop = prescription.sets[0]?.weight;
    if (!top || prescribedTop == null) return null;
    if (top.actualRpe == null) return null;
    if (!weightMatches(top.actualWeight, prescribedTop)) return null;

    if (
      top.actualReps >= config.targetReps &&
      top.actualRpe <= config.targetRpe
    ) {
      const next = applyIncrement(
        c1rm,
        config.weightIncrement,
        config.incrementUnit,
      );
      return makeProposal(exerciseId, exerciseName, "progress", c1rm, next);
    }

    if (
      top.actualReps < config.targetReps ||
      top.actualRpe > config.targetRpe
    ) {
      const next = applyReset(c1rm);
      return makeProposal(
        exerciseId,
        exerciseName,
        "reset_recommended",
        c1rm,
        next,
      );
    }

    return null;
  }

  // Straight sets
  const prescribedWeight = prescription.sets[0]?.weight;
  if (prescribedWeight == null) return null;

  const allPerformed = working.length >= prescription.sets.length;
  const succeeded =
    allPerformed &&
    working.every(
      (s) =>
        weightMatches(s.actualWeight, prescribedWeight) &&
        s.actualReps >= config.targetReps &&
        s.actualRpe != null &&
        s.actualRpe <= config.targetRpe,
    );

  if (succeeded) {
    const next = applyIncrement(
      c1rm,
      config.weightIncrement,
      config.incrementUnit,
    );
    return makeProposal(exerciseId, exerciseName, "progress", c1rm, next);
  }

  const worst = worstSet(working);
  if (!worst || worst.actualRpe == null) return null;
  if (!weightMatches(worst.actualWeight, prescribedWeight)) return null;

  if (
    worst.actualReps < config.targetReps ||
    worst.actualRpe > config.targetRpe
  ) {
    const next = applyReset(c1rm);
    return makeProposal(
      exerciseId,
      exerciseName,
      "reset_recommended",
      c1rm,
      next,
    );
  }

  return null;
}

export interface EvaluateWorkoutInput {
  workout: Workout;
  routine: Routine | undefined;
  plan: Plan | undefined;
  exercises: Map<string, Exercise>;
  states: Map<string, ProgressionState>;
  bodyweightKg: number | undefined;
  matrixFor?: (exerciseId: string) => RpeMatrix;
  /** Completed start times for `routine.id` strictly prior to `workout.startTime` (DUP rotation). */
  priorRoutineStartTimes?: number[];
}

/**
 * Pure workout-level evaluation: aligns logged workout entries with routine
 * slots in occurrence order, re-renders each slot's original prescription at
 * workout.startTime, evaluates every `drivesProgression === true` slot, and
 * merges duplicate-exercise proposals by precedence (at most one per exerciseId).
 */
export function evaluateWorkoutPure(
  input: EvaluateWorkoutInput,
): ProgressionProposal[] {
  const { workout, routine, plan, exercises, states, bodyweightKg } = input;
  if (!routine) return [];

  const matrixFor = input.matrixFor ?? resolveRpeMatrix;
  const { profile, sourceFocus } = resolveFocusProfile(
    plan,
    routine.id,
    workout.startTime,
    input.priorRoutineStartTimes,
  );

  // Queue non-empty logged exercise entries by exerciseId in occurrence order so
  // duplicate slots in a routine each evaluate against their own logged sets.
  const loggedQueues = new Map<string, LoggedSet[][]>();
  for (const we of workout.exercises) {
    if (!we.sets.length) continue;
    const queue = loggedQueues.get(we.exerciseId) ?? [];
    queue.push(we.sets);
    loggedQueues.set(we.exerciseId, queue);
  }

  const bestByExercise = new Map<string, ProgressionProposal>();
  const order: string[] = [];

  for (const slot of routine.exercises) {
    const queue = loggedQueues.get(slot.exerciseId);
    const sets = queue?.shift();
    if (!sets || !sets.length) continue;

    const exercise = exercises.get(slot.exerciseId);
    if (!exercise) continue;

    const state =
      states.get(slot.exerciseId) ??
      initState(slot.exerciseId, workout.startTime);
    if (state.lastWorkoutId === workout.id) continue; // idempotency

    const effective = applyFocusProfile(slot.config, profile, sourceFocus);
    if (!effective.drivesProgression) continue;

    const matrix = matrixFor(exercise.id);
    const offsetKg = bodyweightOffsetKg(
      exercise.bodyweightFactor,
      bodyweightKg,
    );
    const prescription = prescribeExercise({
      exerciseId: exercise.id,
      config: effective,
      c1rm: state.c1rm,
      matrix,
      bodyweightOffsetKg: offsetKg,
    });

    const proposal = evaluateSlot({
      exerciseId: exercise.id,
      exerciseName: exercise.name,
      config: effective,
      prescription,
      state,
      loggedSets: sets,
      matrix,
      bodyweightOffsetKg: offsetKg,
    });

    if (!proposal) continue;

    const existing = bestByExercise.get(exercise.id);
    if (!existing) {
      order.push(exercise.id);
      bestByExercise.set(exercise.id, proposal);
    } else {
      const nextRank = PROPOSAL_PRECEDENCE[proposal.reason];
      const curRank = PROPOSAL_PRECEDENCE[existing.reason];
      if (
        nextRank > curRank ||
        (nextRank === curRank &&
          proposal.reason === "seed" &&
          proposal.proposedC1rm > existing.proposedC1rm)
      ) {
        bestByExercise.set(exercise.id, proposal);
      }
    }
  }

  return order.map((id) => bestByExercise.get(id)!);
}
