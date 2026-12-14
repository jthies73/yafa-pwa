// ----------------------------------------------
// Planning
// ----------------------------------------------

// Exercise configuration is the head of the yafa planning pipeline:
//   config → periodization (Focus Profile) → prescription → execution → evaluation → user-confirmed c1RM update
//
// Each routine slot embeds a flat RoutineExerciseConfig with a single targetRpe
// (prescribes load AND judges outcome), a setStructure ("straight" | "topset_backoff"),
// a drivesProgression toggle, and a periodized opt-in toggle.

export type WeightIncrementUnit = "kg" | "percent";

export type SetStructure = "straight" | "topset_backoff";

// Record<reps, Record<rpe, percentage_of_1rm>> — percentages stored as decimals (0..1).
export type RpeMatrix = Record<number, Record<number, number>>;

export interface Exercise {
  id: string;
  name: string;
  primaryMuscleGroups: string[];
  secondaryMuscleGroups?: string[];
  notes?: string;
  // Fraction of bodyweight this movement lifts (0..1; absent ⇒ 0). The engine's
  // c1RM/e1RM space is TOTAL load = added + bodyweightFactor × bodyweight; sets
  // keep storing the ADDED weight and are lifted at the engine boundary
  // (src/engine/bodyweight.ts).
  bodyweightFactor?: number;
  created_at: number;
}

export interface RoutineExerciseConfig {
  setStructure: SetStructure;
  targetSets: number; // working sets (for "straight")
  targetReps: number; // reps per set ("straight") or top-set reps ("topset_backoff")
  targetRpe: number; // target RPE for prescription and evaluation (single knob)
  backOffSets?: number; // topset_backoff only (default 3)
  backOffReps?: number; // topset_backoff only (defaults to targetReps when absent)
  percentageDrop?: number; // topset_backoff only (% drop from actual top-set total load; default 10)
  weightIncrement: number; // c1RM bump proposed on a successful session
  incrementUnit: WeightIncrementUnit;
  drivesProgression: boolean; // whether this slot proposes c1RM updates on finish
  periodized: boolean; // whether active plan periodization overrides reps/RPE
  /**
   * Optional per-focus rep overrides when `periodized === true` (e.g. Squat:
   * { hypertrophy: 6, strength: 4, peaking: 2 } while plan defaults stay 10/5/2).
   * Unset focuses fall back to the active FocusProfile's targetReps.
   */
  focusReps?: Partial<Record<WorkingFocus, number>>;
}

export interface RoutineExercise {
  exerciseId: string;
  config?: RoutineExerciseConfig;
}

export interface Routine {
  id: string;
  name: string;
  exercises: RoutineExercise[]; // Ordered list of exercises (allows duplicate movements per day)
  weeklyTarget?: number; // Sessions/week to aim for; absent ⇒ no target
  created_at: number;
}

export type PeriodizationMode = "none" | "block" | "dup";

export type PeriodizationFocus =
  "hypertrophy" | "strength" | "peaking" | "deload";

export type WorkingFocus = Exclude<PeriodizationFocus, "deload">;

export interface FocusProfile {
  focus: PeriodizationFocus;
  targetReps: number | null; // null for deload (preserves base/routine reps)
  targetRpe: number; // target RPE for the focus (or deload RPE target)
  setMultiplier?: number; // optional volume scaling (e.g. 0.5 on deload, 1.0 otherwise)
}

export interface Plan {
  id: string;
  name: string;
  description?: string;
  routineIds: string[];
  active: boolean;
  created_at: number;
  periodizationMode: PeriodizationMode;
  mesocycle?: FocusProfile[]; // block mode: ordered week profiles
  mesocycleWeekOverride?: {
    weekIndex: number; // absolute (unwrapped) week index the user selected, 0-based
    setAt: number; // epoch ms when the override was saved
    alignToMonday: boolean; // true: future week boundaries fall on Monday 00:00 local; false: exactly WEEK_MS after setAt
  };
  deloadEveryNWeeks?: number | null; // dup mode: e.g. 4 = 3 working + 1 deload; null = off
  routineFocuses?: Record<string, FocusProfile[]>; // dup mode: ordered repeating FocusProfile rotation per routine
  dupRotationOverride?: Record<string, { focusIndex: number; setAt: number }>; // dup mode: optional manual "next session focus" anchor per routine
}

// ----------------------------------------------
// Workout / History Items
// ----------------------------------------------

export interface Set {
  id: string;
  timestamp: number; // ISO timestamp
  targetReps: number;
  actualReps: number;
  targetWeight: number;
  actualWeight: number;
  targetRpe?: number;
  actualRpe?: number;
  failure: boolean;
}

export interface WorkoutExercise {
  exerciseId: string;
  sets: Set[];
  // A one-off remark for this session ("felt heavy", "switch next meso"). Distinct
  // from the exercise's global Exercise.notes (reusable setup info).
  note?: string;
}

export interface Workout {
  id: string;
  routineId: string;
  startTime: number;
  endTime?: number;
  exercises: WorkoutExercise[];
}

// Per-exercise progression state — one row per exercise, keyed by exerciseId.
// c1RM ("calculative 1RM") is the single working anchor every prescribed weight
// derives from (load = matrixPct(reps, targetRpe) × c1rm). It lives in TOTAL-load
// space (added + bodyweightFactor × bodyweight). Updates happen only when the
// user confirms post-workout proposals or edits c1RM manually.
export interface ProgressionState {
  exerciseId: string;
  c1rm: number | null; // null until seeded from the first qualifying session or set manually
  lastWorkoutId: string | null; // idempotency guard for commitProgressionProposals
  updated_at: number;
}

// ----------------------------------------------
// Body Measurements
// ----------------------------------------------

// Which physical quantity a measurement tracks. This — not cm/kg — is what the
// user picks; the concrete display unit (cm/in, kg/lbs) is a global preference
// resolved at render time. PERCENTAGE is unit-less (body-fat %, etc.).
export type MeasurementCategory = "WEIGHT" | "LENGTH" | "PERCENTAGE";

export interface MeasurementType {
  id: string;
  name: string; // e.g. "Biceps", "Waist", "Bodyweight"
  category: MeasurementCategory;
  // System types (currently only Bodyweight) are consumed by the engine and
  // cannot be deleted; the UI hides their delete affordance.
  isSystem?: boolean;
  created_at: number;
}

export interface MeasurementEntry {
  id: string;
  measurementTypeId: string;
  // Stored in the source-of-truth unit for the type's category: kg for WEIGHT,
  // cm for LENGTH, raw percent for PERCENTAGE. Imperial never reaches the DB.
  value: number;
  timestamp: number; // epoch ms the measurement was taken
}

// ----------------------------------------------
// Analytics
// ----------------------------------------------

export type AnalyticsSourceKind =
  "global" | "muscle" | "exercise" | "measurement";

// "value" is the raw logged measurement and only exists for the measurement
// source; every other metric is workout-derived.
export type AnalyticsMetric =
  "workouts" | "sets" | "reps" | "volume" | "e1rm" | "value";

export type AnalyticsBucket = "session" | "week" | "month" | "mesocycle";

// A user-configured chart on the analytics page. Flat optional source fields
// (instead of a discriminated union) keep the shape Dexie-friendly; exactly
// the field matching `sourceKind` is set.
export interface AnalyticsChartConfig {
  id: string;
  name?: string;
  sourceKind: AnalyticsSourceKind;
  muscleGroups?: string[]; // sourceKind === "muscle" — folded together, each set counted once
  /** @deprecated legacy single group; read via muscleGroupsOf (back-compat for old records/backups). */
  muscleGroup?: string;
  exerciseId?: string; // sourceKind === "exercise"
  measurementTypeId?: string; // sourceKind === "measurement"
  metric: AnalyticsMetric;
  bucket: AnalyticsBucket;
  order: number; // manual drag-to-reorder position on the analytics page
  created_at: number;
}

// ----------------------------------------------
// Global State
// ----------------------------------------------

// App preferences are persisted in localStorage (not IndexedDB).
// Keys are namespaced with "yafa:" to avoid collisions.
//   yafa:activeWorkout — in-progress session snapshot, resumed on boot (device-only, not in backups)
//   yafa:units         — "metric" | "imperial"
//   theme              — "dark" | "light" (set by AppHeader, no namespace for legacy compat)
