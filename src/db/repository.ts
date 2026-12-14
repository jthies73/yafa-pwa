import { db } from "./db";
import { currentBodyweight } from "./measurements";
import { bodyweightShiftKg } from "../engine/bodyweight";
import { applyReset, initState } from "../engine/state";
import type {
  Exercise,
  FocusProfile,
  PeriodizationMode,
  Plan,
  ProgressionState,
  Routine,
  Workout,
} from "./types";

// ----------------------------------------------
// Centralised create / update / delete operations.
// Keeping these in one place guarantees consistent ID generation, timestamps,
// and — crucially — cascade behaviour so the database never accumulates orphaned
// references (e.g. a plan pointing at a deleted routine, or a routine pointing at
// a deleted exercise).
// ----------------------------------------------

function uid(): string {
  return crypto.randomUUID();
}

function toPlainFocusProfile(p: FocusProfile): FocusProfile {
  return {
    focus: p.focus,
    targetReps: p.targetReps,
    targetRpe: p.targetRpe,
    ...(p.setMultiplier !== undefined
      ? { setMultiplier: p.setMultiplier }
      : {}),
  };
}

// ---- Input shapes (the editable surface of each entity) ----

export interface PlanInput {
  name: string;
  description?: string;
  active?: boolean;
}

export interface PlanPeriodizationInput {
  periodizationMode: PeriodizationMode;
  mesocycle?: FocusProfile[];
  deloadEveryNWeeks?: number | null;
  routineFocuses?: Record<string, FocusProfile[]>;
  dupRotationOverride?: Plan["dupRotationOverride"];
}

export interface RoutineInput {
  name: string;
  weeklyTarget?: number;
}

export interface ExerciseInput {
  name: string;
  primaryMuscleGroups: string[];
  secondaryMuscleGroups?: string[];
  notes?: string;
  bodyweightFactor?: number; // 0..1 fraction of bodyweight the movement lifts; absent ⇒ 0
}

// ---- Plans ----

/** Every plan. Small table (a handful of rows) — callers filter in memory. */
export async function getPlans(): Promise<Plan[]> {
  return db.plans.toArray();
}

export async function createPlan(input: PlanInput): Promise<string> {
  const id = uid();
  const plan: Plan = {
    id,
    name: input.name.trim(),
    description: input.description?.trim() || undefined,
    routineIds: [],
    active: input.active ?? false,
    created_at: Date.now(),
    periodizationMode: "none",
    deloadEveryNWeeks: null,
  };

  await db.transaction("rw", db.plans, async () => {
    if (plan.active) {
      // Only one plan may be active at a time.
      const all = await db.plans.toArray();
      for (const p of all) {
        if (p.active) await db.plans.update(p.id, { active: false });
      }
    }
    await db.plans.add(plan);
  });

  return id;
}

export async function updatePlan(id: string, input: PlanInput): Promise<void> {
  await db.plans.update(id, {
    name: input.name.trim(),
    description: input.description?.trim() || undefined,
  });
}

/**
 * Persists a plan's periodization configuration (None / Block / DUP).
 * Strips Vue/Dexie proxies to plain objects before persisting.
 */
export async function setPlanPeriodization(
  id: string,
  input: PlanPeriodizationInput,
): Promise<void> {
  const mesocycle =
    input.periodizationMode === "block" && input.mesocycle?.length
      ? input.mesocycle.map(toPlainFocusProfile)
      : undefined;

  let routineFocuses: Record<string, FocusProfile[]> | undefined;
  if (input.periodizationMode === "dup" && input.routineFocuses) {
    routineFocuses = {};
    for (const [rid, profs] of Object.entries(input.routineFocuses)) {
      if (Array.isArray(profs) && profs.length > 0) {
        routineFocuses[rid] = profs.map(toPlainFocusProfile);
      }
    }
  }

  let dupRotationOverride: Plan["dupRotationOverride"];
  if (input.periodizationMode === "dup" && input.dupRotationOverride) {
    dupRotationOverride = {};
    for (const [rid, ov] of Object.entries(input.dupRotationOverride)) {
      dupRotationOverride[rid] = {
        focusIndex: ov.focusIndex,
        setAt: ov.setAt,
      };
    }
  }

  await db.plans.update(id, {
    periodizationMode: input.periodizationMode,
    mesocycle,
    deloadEveryNWeeks:
      input.periodizationMode === "dup"
        ? (input.deloadEveryNWeeks ?? null)
        : null,
    routineFocuses,
    dupRotationOverride,
  });
}

/**
 * Convenience writer for block mesocycle weeks. An empty list reverts the plan
 * to periodizationMode: "none".
 */
export async function setPlanMesocycle(
  id: string,
  weeks: FocusProfile[],
): Promise<void> {
  await setPlanPeriodization(id, {
    periodizationMode: weeks.length ? "block" : "none",
    mesocycle: weeks,
  });
}

/**
 * Persists a plan's mesocycle week override (manual "current week" adjustment).
 * Passing `undefined` clears any existing override, reverting to calendar-based math.
 */
export async function setPlanWeekOverride(
  id: string,
  override: Plan["mesocycleWeekOverride"] | undefined,
): Promise<void> {
  await db.plans.update(id, {
    mesocycleWeekOverride: override,
  });
}

export async function setPlanActive(
  id: string,
  active: boolean,
): Promise<void> {
  await db.transaction("rw", db.plans, async () => {
    if (active) {
      const all = await db.plans.toArray();
      for (const p of all) {
        await db.plans.update(p.id, { active: p.id === id });
      }
    } else {
      await db.plans.update(id, { active: false });
    }
  });
}

/**
 * Deletes a plan. Any routine referenced *only* by this plan is removed too, so
 * routines never become orphaned (they are only reachable via a parent plan).
 * Routines shared with another plan are preserved.
 */
export async function deletePlan(id: string): Promise<void> {
  await db.transaction("rw", [db.plans, db.routines], async () => {
    const plan = await db.plans.get(id);
    if (!plan) return;

    const otherPlans = (await db.plans.toArray()).filter((p) => p.id !== id);
    const referencedElsewhere = new Set<string>();
    for (const p of otherPlans) {
      for (const rid of p.routineIds) referencedElsewhere.add(rid);
    }

    const orphanRoutineIds = plan.routineIds.filter(
      (rid) => !referencedElsewhere.has(rid),
    );
    if (orphanRoutineIds.length) await db.routines.bulkDelete(orphanRoutineIds);

    await db.plans.delete(id);
  });
}

// ---- Routines ----

export async function getRoutine(id: string): Promise<Routine | undefined> {
  return db.routines.get(id);
}

/** The named routines in the order given, skipping any that no longer exist. */
export async function getRoutinesByIds(ids: string[]): Promise<Routine[]> {
  const found = await db.routines.bulkGet(ids);
  return found.filter((r): r is Routine => r != null);
}

/**
 * Creates a routine and, when a planId is supplied, appends it to that plan's
 * ordered routine list.
 */
export async function createRoutine(
  input: RoutineInput,
  planId?: string,
): Promise<string> {
  const id = uid();
  const routine: Routine = {
    id,
    name: input.name.trim(),
    exercises: [],
    weeklyTarget: input.weeklyTarget,
    created_at: Date.now(),
  };

  await db.transaction("rw", [db.routines, db.plans], async () => {
    await db.routines.add(routine);
    if (planId) {
      const plan = await db.plans.get(planId);
      if (plan && !plan.routineIds.includes(id)) {
        await db.plans.update(planId, {
          routineIds: [...plan.routineIds, id],
        });
      }
    }
  });

  return id;
}

export async function updateRoutine(
  id: string,
  input: RoutineInput,
): Promise<void> {
  await db.routines.update(id, {
    name: input.name.trim(),
    weeklyTarget: input.weeklyTarget,
  });
}

/**
 * Deletes a routine and strips its id (and any DUP routineFocuses entry) from
 * every plan that references it.
 */
export async function deleteRoutine(id: string): Promise<void> {
  await db.transaction("rw", [db.routines, db.plans], async () => {
    const plans = await db.plans.toArray();
    for (const p of plans) {
      const hasRef = p.routineIds.includes(id);
      const hasFocus = p.routineFocuses != null && id in p.routineFocuses;
      const hasOverride =
        p.dupRotationOverride != null && id in p.dupRotationOverride;
      if (hasRef || hasFocus || hasOverride) {
        const nextFocuses = hasFocus ? { ...p.routineFocuses } : undefined;
        if (nextFocuses) delete nextFocuses[id];
        const nextOverrides = hasOverride
          ? { ...p.dupRotationOverride }
          : undefined;
        if (nextOverrides) delete nextOverrides[id];
        await db.plans.update(p.id, {
          routineIds: p.routineIds.filter((rid) => rid !== id),
          ...(hasFocus ? { routineFocuses: nextFocuses } : {}),
          ...(hasOverride ? { dupRotationOverride: nextOverrides } : {}),
        });
      }
    }
    await db.routines.delete(id);
  });
}

// ---- Exercises ----

export async function getExercise(id: string): Promise<Exercise | undefined> {
  return db.exercises.get(id);
}

/**
 * The named exercises, indexed by id — one bulk read rather than a round-trip
 * per id. Missing ids are simply absent from the map, so callers that tolerate a
 * deleted exercise can just skip a miss.
 */
export async function getExercisesByIds(
  ids: string[],
): Promise<Map<string, Exercise>> {
  const found = await db.exercises.bulkGet([...new Set(ids)]);
  return new Map(
    found.filter((e): e is Exercise => e != null).map((e) => [e.id, e]),
  );
}

export async function createExercise(input: ExerciseInput): Promise<string> {
  const id = uid();
  const secondary = (input.secondaryMuscleGroups ?? [])
    .map((s) => s.trim())
    .filter(Boolean);

  const exercise: Exercise = {
    id,
    name: input.name.trim(),
    primaryMuscleGroups: input.primaryMuscleGroups
      .map((s) => s.trim())
      .filter(Boolean),
    secondaryMuscleGroups: secondary.length ? secondary : undefined,
    notes: input.notes?.trim() || undefined,
    bodyweightFactor: input.bodyweightFactor ?? 0,
    created_at: Date.now(),
  };

  await db.exercises.add(exercise);
  return id;
}

export async function updateExercise(
  id: string,
  input: ExerciseInput,
): Promise<void> {
  const secondary = (input.secondaryMuscleGroups ?? [])
    .map((s) => s.trim())
    .filter(Boolean);

  // A bodyweightFactor change re-bases the (total-load) c1RM anchor: shifting
  // it by (new − old) × current bodyweight keeps the estimated total capacity
  // consistent, so prescribed ADDED weights stay continuous. Bodyweight is read
  // before the transaction (tx scope).
  const before = await db.exercises.get(id);
  const oldFactor = before?.bodyweightFactor ?? 0;
  const newFactor = input.bodyweightFactor ?? 0;
  const shift =
    newFactor !== oldFactor
      ? bodyweightShiftKg(oldFactor, newFactor, await currentBodyweight())
      : 0;

  await db.transaction("rw", [db.exercises, db.progressionStates], async () => {
    await db.exercises.update(id, {
      name: input.name.trim(),
      primaryMuscleGroups: input.primaryMuscleGroups
        .map((s) => s.trim())
        .filter(Boolean),
      secondaryMuscleGroups: secondary.length ? secondary : undefined,
      notes: input.notes?.trim() || undefined,
      bodyweightFactor: newFactor,
    });
    if (shift !== 0) {
      const state = await db.progressionStates.get(id);
      if (state?.c1rm != null) {
        await db.progressionStates.put({
          ...state,
          c1rm: state.c1rm + shift,
          updated_at: Date.now(),
        });
      }
    }
  });
}

/**
 * Update only the global note, leaving every other exercise field untouched.
 * Used by the routine config sheet and the in-workout notes editor.
 */
export async function updateExerciseNotes(
  id: string,
  notes: string | undefined,
): Promise<void> {
  await db.exercises.update(id, { notes: notes?.trim() || undefined });
}

/**
 * Counts how many routine slots currently reference this exercise. Used to warn
 * the user before deletion (an exercise may appear multiple times in a routine).
 */
export async function countExerciseUsage(id: string): Promise<number> {
  const routines = await db.routines.toArray();
  return routines.reduce(
    (acc, r) => acc + r.exercises.filter((e) => e.exerciseId === id).length,
    0,
  );
}

/**
 * Deletes an exercise and removes every reference to it from all routines.
 */
export async function deleteExercise(id: string): Promise<void> {
  await db.transaction(
    "rw",
    [db.exercises, db.routines, db.progressionStates],
    async () => {
      const routines = await db.routines.toArray();
      for (const r of routines) {
        if (r.exercises.some((e) => e.exerciseId === id)) {
          await db.routines.update(r.id, {
            exercises: r.exercises.filter((e) => e.exerciseId !== id),
          });
        }
      }
      await db.progressionStates.delete(id);
      await db.exercises.delete(id);
    },
  );
}

// ---- Workouts ----

/** Completed workouts, newest first (indexed on startTime). */
export async function getWorkouts(): Promise<Workout[]> {
  return db.workouts.orderBy("startTime").reverse().toArray();
}

/** Workouts whose startTime falls in [from, to) — an index range, not a scan. */
export async function getWorkoutsBetween(
  from: number,
  to: number,
): Promise<Workout[]> {
  return db.workouts.where("startTime").between(from, to).toArray();
}

/**
 * Start times of completed workouts for a given routine strictly before `before`
 * (optionally excluding `excludeWorkoutId`), used to resolve DUP focus rotation.
 */
export async function getRoutineWorkoutStartTimes(
  routineId: string,
  before: number,
  excludeWorkoutId?: string,
): Promise<number[]> {
  const rows = await db.workouts.where("routineId").equals(routineId).toArray();
  return rows
    .filter(
      (w) =>
        w.id !== excludeWorkoutId &&
        w.startTime < before &&
        w.exercises.length > 0,
    )
    .map((w) => w.startTime);
}

/** Removes a logged session. Nothing references a workout, so no cascade. */
export async function deleteWorkout(id: string): Promise<void> {
  await db.workouts.delete(id);
}

// ---- Progression state ----
//
// One row per exercise holding the single c1RM anchor (and lastWorkoutId
// idempotency guard). Updated only when the user confirms post-workout
// proposals or edits c1RM manually.

export function freshProgressionState(exerciseId: string): ProgressionState {
  return initState(exerciseId, Date.now());
}

/**
 * The stored state for an exercise, or a fresh default if none exists yet. Pure
 * read — it never persists the default.
 */
export async function getProgressionState(
  exerciseId: string,
): Promise<ProgressionState> {
  return (
    (await db.progressionStates.get(exerciseId)) ??
    freshProgressionState(exerciseId)
  );
}

export async function getAllProgressionStates(): Promise<ProgressionState[]> {
  return db.progressionStates.toArray();
}

/**
 * States for the named exercises, indexed by id, defaulting a never-trained
 * exercise to a fresh row — the bulk twin of `getProgressionState`. Never
 * persists the defaults.
 */
export async function getProgressionStates(
  ids: string[],
): Promise<Map<string, ProgressionState>> {
  const unique = [...new Set(ids)];
  const found = await db.progressionStates.bulkGet(unique);
  return new Map(
    unique.map((id, i) => [id, found[i] ?? freshProgressionState(id)]),
  );
}

/** Persist a progression row, stamping updated_at. */
export async function putProgressionState(
  state: ProgressionState,
): Promise<void> {
  await db.progressionStates.put({ ...state, updated_at: Date.now() });
}

/** Manually set an exercise's c1RM (or clear it to null to return to cold start). */
export async function setExerciseC1rm(
  exerciseId: string,
  c1rm: number | null,
): Promise<void> {
  const state = await getProgressionState(exerciseId);
  await putProgressionState({
    ...state,
    c1rm: c1rm != null && Number.isFinite(c1rm) && c1rm > 0 ? c1rm : null,
  });
}

/** Drop an exercise's c1RM by 10% (no-op if not calibrated). Returns the new c1RM. */
export async function resetExerciseC1rm(
  exerciseId: string,
): Promise<number | null> {
  const state = await getProgressionState(exerciseId);
  if (state.c1rm == null) return null;
  const next = applyReset(state.c1rm);
  await putProgressionState({ ...state, c1rm: next });
  return next;
}
