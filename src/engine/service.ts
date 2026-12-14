import { db } from "../db/db";
import type {
  Exercise,
  FocusProfile,
  PeriodizationFocus,
  PeriodizationMode,
  Plan,
  Routine,
  RoutineExerciseConfig,
  WorkingFocus,
  Workout,
} from "../db/types";
import {
  getExercisesByIds,
  getPlans,
  getProgressionState,
  getProgressionStates,
  getRoutine,
  getRoutineWorkoutStartTimes,
  getWorkoutsBetween,
  putProgressionState,
} from "../db/repository";
import { bodyweightAt, currentBodyweight } from "../db/measurements";
import { bodyweightOffsetKg } from "./bodyweight";
import { WEEK_MS } from "./constants";
import { evaluateWorkoutPure, type ProgressionProposal } from "./evaluation";
import { resolveRpeMatrix } from "./matrix";
import {
  applyFocusProfile,
  resolveFocusProfile,
  weekBoundary,
  weekProgressFrom,
  type EffectiveSlotConfig,
} from "./periodization";
import { prescribeExercise, type ExercisePrescription } from "./prescription";
import { applyProposalToState } from "./state";

// ----------------------------------------------
// Engine service — the sole Dexie orchestration layer for the workout engine.
//
// Four entrypoints:
//   • previewWorkout             — read-only upcoming session preview.
//   • prescribeWorkout           — read-only slot-aligned prescriptions at start.
//   • evaluateWorkout            — read-only post-workout c1RM proposals.
//   • commitProgressionProposals — transactional commit of user-accepted proposals.
//
// Zero hidden writes: preview, prescribe, and evaluate never mutate Dexie.
// Only commitProgressionProposals writes c1RM changes, after explicit user confirmation.
// ----------------------------------------------

export interface ExercisePreview {
  exerciseId: string;
  name: string;
  config?: RoutineExerciseConfig;
  effectiveConfig: EffectiveSlotConfig;
  c1rm: number | null;
  prescription: ExercisePrescription;
  bodyweightFactor?: number;
  bodyweightOffsetKg: number;
  bodyweightMissing: boolean;
}

export interface PeriodizationPosition {
  mode: PeriodizationMode;
  profile: FocusProfile;
  sourceFocus: WorkingFocus | null;
  weekIndex: number | null; // 0-based within cycle (block or dup-with-deload)
  weekCount: number | null;
  rotationIndex: number | null; // 0-based within DUP routine rotation
  rotationCount: number | null;
  focus: PeriodizationFocus;
  isDeload: boolean;
  workoutsThisWeek: number;
  weekProgress: number;
}

export interface WorkoutPreview {
  routineId: string;
  routineName: string;
  periodization: PeriodizationPosition | null;
  bodyweightKg: number | null;
  exercises: ExercisePreview[];
}

// ---- shared context ----

/** The plan that owns a routine (active plan wins), for periodization context. */
async function resolveOwningPlan(routineId: string): Promise<Plan | undefined> {
  const plans = await getPlans();
  return (
    plans.find((p) => p.active && p.routineIds.includes(routineId)) ??
    plans.find((p) => p.routineIds.includes(routineId))
  );
}

interface RoutineContext {
  plan: Plan | undefined;
  profile: FocusProfile | null;
  sourceFocus: WorkingFocus | null;
  priorRoutineStartTimes: number[];
  exercises: Map<string, Exercise>;
  bodyweight: number | undefined;
}

async function routineContext(
  routine: Routine | undefined,
  at: number,
  bodyweight: Promise<number | undefined>,
  extraExerciseIds: string[] = [],
  excludeWorkoutId?: string,
): Promise<RoutineContext> {
  const slotIds = routine?.exercises.map((re) => re.exerciseId) ?? [];
  const [plan, exercises, resolvedBodyweight] = await Promise.all([
    routine ? resolveOwningPlan(routine.id) : undefined,
    getExercisesByIds([...slotIds, ...extraExerciseIds]),
    bodyweight,
  ]);
  const priorRoutineStartTimes =
    plan?.periodizationMode === "dup" && routine
      ? await getRoutineWorkoutStartTimes(routine.id, at, excludeWorkoutId)
      : [];
  const resolved = resolveFocusProfile(
    plan,
    routine?.id,
    at,
    priorRoutineStartTimes,
  );
  return {
    plan,
    profile: resolved.profile,
    sourceFocus: resolved.sourceFocus,
    priorRoutineStartTimes,
    exercises,
    bodyweight: resolvedBodyweight,
  };
}

// ---- periodization position (display only) ----

/**
 * Display-only periodization position for a plan (and optional routine, needed
 * for DUP mode), or null when the plan is unperiodized / has no active profile.
 */
export async function periodizationPosition(
  plan: Plan | undefined,
  at: number,
  routineId?: string,
  priorRoutineStartTimes?: number[],
): Promise<PeriodizationPosition | null> {
  if (!plan || plan.periodizationMode === "none") return null;
  const prior =
    priorRoutineStartTimes ??
    (plan.periodizationMode === "dup" && routineId
      ? await getRoutineWorkoutStartTimes(routineId, at)
      : []);
  const resolved = resolveFocusProfile(plan, routineId, at, prior);
  if (!resolved.profile) return null;

  const { weekStartTs } = weekBoundary(plan, at);
  const inWeek = await getWorkoutsBetween(weekStartTs, weekStartTs + WEEK_MS);

  return {
    mode: resolved.mode,
    profile: resolved.profile,
    sourceFocus: resolved.sourceFocus,
    weekIndex: resolved.weekIndex,
    weekCount: resolved.weekCount,
    rotationIndex: resolved.rotationIndex,
    rotationCount: resolved.rotationCount,
    focus: resolved.profile.focus,
    isDeload: resolved.isDeload,
    workoutsThisWeek: inWeek.filter((w) =>
      plan.routineIds.includes(w.routineId),
    ).length,
    weekProgress: weekProgressFrom(weekStartTs, at),
  };
}

// ---- entrypoints ----

/**
 * Read-only preview of the upcoming workout. Runs the exact same pure pipeline
 * as prescribeWorkout.
 */
export async function previewWorkout(
  routineId: string,
  at: number = Date.now(),
): Promise<WorkoutPreview | null> {
  const routine = await getRoutine(routineId);
  if (!routine) return null;

  const ctx = await routineContext(routine, at, currentBodyweight());
  const [position, states] = await Promise.all([
    periodizationPosition(ctx.plan, at, routine.id, ctx.priorRoutineStartTimes),
    getProgressionStates(routine.exercises.map((re) => re.exerciseId)),
  ]);

  const exercises: ExercisePreview[] = [];
  for (const re of routine.exercises) {
    const exercise = ctx.exercises.get(re.exerciseId);
    if (!exercise) continue;

    const state = states.get(re.exerciseId)!;
    const effective = applyFocusProfile(
      re.config,
      ctx.profile,
      ctx.sourceFocus,
    );
    const offsetKg = bodyweightOffsetKg(
      exercise.bodyweightFactor,
      ctx.bodyweight,
    );
    const prescription = prescribeExercise({
      exerciseId: exercise.id,
      config: effective,
      c1rm: state.c1rm,
      matrix: resolveRpeMatrix(exercise.id),
      bodyweightOffsetKg: offsetKg,
    });

    exercises.push({
      exerciseId: re.exerciseId,
      name: exercise.name,
      config: re.config,
      effectiveConfig: effective,
      c1rm: state.c1rm,
      prescription,
      bodyweightFactor: exercise.bodyweightFactor,
      bodyweightOffsetKg: offsetKg,
      bodyweightMissing:
        (exercise.bodyweightFactor ?? 0) > 0 && ctx.bodyweight == null,
    });
  }

  return {
    routineId,
    routineName: routine.name,
    periodization: position,
    bodyweightKg: ctx.bodyweight ?? null,
    exercises,
  };
}

/**
 * Read-only workout prescription at start. Slot-aligned with routine.exercises
 * (null where an exercise is missing). Has zero DB write side effects.
 */
export async function prescribeWorkout(
  routineId: string,
  at: number = Date.now(),
): Promise<(ExercisePrescription | null)[]> {
  const routine = await getRoutine(routineId);
  if (!routine) return [];

  const ctx = await routineContext(routine, at, currentBodyweight());
  const states = await getProgressionStates(
    routine.exercises.map((re) => re.exerciseId),
  );

  return routine.exercises.map((re) => {
    const exercise = ctx.exercises.get(re.exerciseId);
    if (!exercise) return null;

    const state = states.get(re.exerciseId)!;
    const effective = applyFocusProfile(
      re.config,
      ctx.profile,
      ctx.sourceFocus,
    );
    return prescribeExercise({
      exerciseId: exercise.id,
      config: effective,
      c1rm: state.c1rm,
      matrix: resolveRpeMatrix(exercise.id),
      bodyweightOffsetKg: bodyweightOffsetKg(
        exercise.bodyweightFactor,
        ctx.bodyweight,
      ),
    });
  });
}

/**
 * Read-only post-workout evaluation. Returns user-confirmable c1RM proposals
 * without mutating any persisted state.
 */
export async function evaluateWorkout(
  workout: Workout,
): Promise<ProgressionProposal[]> {
  const routine = await getRoutine(workout.routineId);
  if (!routine) return [];

  const loggedIds = workout.exercises.map((we) => we.exerciseId);
  const ctx = await routineContext(
    routine,
    workout.startTime,
    bodyweightAt(workout.startTime),
    loggedIds,
    workout.id,
  );
  const states = await getProgressionStates([
    ...routine.exercises.map((re) => re.exerciseId),
    ...loggedIds,
  ]);

  return evaluateWorkoutPure({
    workout,
    routine,
    plan: ctx.plan,
    exercises: ctx.exercises,
    states,
    bodyweightKg: ctx.bodyweight,
    priorRoutineStartTimes: ctx.priorRoutineStartTimes,
  });
}

/**
 * Commit ONLY the user-accepted proposals in a single Dexie transaction.
 * Idempotent per exercise via lastWorkoutId. Passing an empty list is a no-op
 * that leaves all c1RMs unchanged.
 */
export async function commitProgressionProposals(
  workoutId: string,
  acceptedProposals: ProgressionProposal[],
  now: number = Date.now(),
): Promise<void> {
  if (!acceptedProposals.length) return;

  await db.transaction("rw", db.progressionStates, async () => {
    for (const proposal of acceptedProposals) {
      const current = await getProgressionState(proposal.exerciseId);
      const next = applyProposalToState(
        current,
        proposal.proposedC1rm,
        workoutId,
        now,
      );
      if (next !== current) {
        await putProgressionState(next);
      }
    }
  });
}
