import type {
  FocusProfile,
  PeriodizationMode,
  Plan,
  RoutineExerciseConfig,
  SetStructure,
  WeightIncrementUnit,
} from "../db/types";
import { defaultFocusProfile } from "../config/periodization";
import {
  DEFAULT_TOPSET_EXTRAS,
  normalizeSlotConfig,
} from "../config/progression";
import { WEEK_MS } from "./constants";
import { snapRpe } from "./matrix";

// ----------------------------------------------
// Periodization (None / Block / DUP) & Focus Profiles.
//
// Owns both halves of training-phase resolution:
//   1. Calendar math locating `at` within the plan's repeating week cycle.
//   2. Resolving the active FocusProfile (Block week or DUP routine + periodic
//      deload) and applying it to a slot's RoutineExerciseConfig.
//
// Pure and clock-free (`at` is always injected), so previews, prescriptions,
// and post-workout evaluations share the exact same logic.
// ----------------------------------------------

// ---- Week boundaries ----

/** The most recent Monday 00:00 local time on or before the given timestamp. */
export function mostRecentMonday(ts: number): number {
  const monday = new Date(ts);
  // Sunday (0) is the 7th day of the week here, so it walks back 6 days.
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  monday.setHours(0, 0, 0, 0);
  return monday.getTime();
}

/** Fraction (0..1) of the way from `weekStartTs` through its 7-day week. */
const progressThroughWeek = (weekStartTs: number, at: number): number =>
  Math.min(1, Math.max(0, (at - weekStartTs) / WEEK_MS));

/**
 * The start of the current week for a repeating 7-day cycle anchored at
 * `anchor` (Monday-snapped if `alignToMonday`), evaluated at `at`.
 */
function currentWeekStart(
  anchor: number,
  alignToMonday: boolean,
  at: number,
): { weekStartTs: number; elapsedWeeks: number } {
  const anchorTs = alignToMonday ? mostRecentMonday(anchor) : anchor;
  const elapsedWeeks = Math.max(0, Math.floor((at - anchorTs) / WEEK_MS));
  return { weekStartTs: anchorTs + elapsedWeeks * WEEK_MS, elapsedWeeks };
}

/**
 * The boundary (timestamp + absolute week index) training weeks are measured
 * from at time `at` — the plan's creation time, or the override's anchor
 * (Monday-aligned or rolling from setAt) once it has taken effect.
 */
export function weekBoundary(
  plan: Plan,
  at: number,
): { absWeek: number; weekStartTs: number } {
  const override = plan.mesocycleWeekOverride;
  const active = override && at >= override.setAt ? override : undefined;
  const { weekStartTs, elapsedWeeks } = currentWeekStart(
    active?.setAt ?? plan.created_at,
    active?.alignToMonday ?? false,
    at,
  );
  return { absWeek: (active?.weekIndex ?? 0) + elapsedWeeks, weekStartTs };
}

/** The 0-based absolute week index within the plan at time `at`. */
export function absoluteWeekIndex(plan: Plan | undefined, at: number): number {
  return plan ? weekBoundary(plan, at).absWeek : 0;
}

/** Fraction (0..1) through the week containing `at` for a given anchor convention. */
export function weekProgressAt(
  anchor: number,
  alignToMonday: boolean,
  at: number,
): number {
  return progressThroughWeek(
    currentWeekStart(anchor, alignToMonday, at).weekStartTs,
    at,
  );
}

/** Fraction through the week that a resolved `weekBoundary` already located. */
export const weekProgressFrom = progressThroughWeek;

// ---- Focus Profile resolution ----

export interface ResolvedPeriodization {
  mode: PeriodizationMode;
  profile: FocusProfile | null;
  weekIndex: number | null; // 0-based index within cycle (block: absWeek % len; dup+deload: absWeek % N)
  weekCount: number | null; // cycle length in weeks (null when uncycled)
  isDeload: boolean;
}

/**
 * Resolve the active FocusProfile for a plan + routine at timestamp `at`.
 *   • "none"  → no profile (slots keep their own targets).
 *   • "block" → week `absWeek % mesocycle.length` supplies the profile for all routines.
 *   • "dup"   → each routine owns its own profile in `plan.routineFocuses[routineId]`;
 *               when `deloadEveryNWeeks` is set, week `N - 1` of every N-week cycle
 *               overrides with a deload profile preserving the routine's targetReps.
 */
export function resolveFocusProfile(
  plan: Plan | undefined,
  routineId: string | undefined,
  at: number,
): ResolvedPeriodization {
  const mode: PeriodizationMode = plan?.periodizationMode ?? "none";

  if (!plan || mode === "none") {
    return {
      mode: "none",
      profile: null,
      weekIndex: null,
      weekCount: null,
      isDeload: false,
    };
  }

  if (mode === "block") {
    const weeks = plan.mesocycle;
    if (!weeks || weeks.length === 0) {
      return {
        mode: "block",
        profile: null,
        weekIndex: null,
        weekCount: null,
        isDeload: false,
      };
    }
    const len = weeks.length;
    const absWeek = absoluteWeekIndex(plan, at);
    const weekIndex = ((absWeek % len) + len) % len;
    const profile = weeks[weekIndex];
    return {
      mode: "block",
      profile,
      weekIndex,
      weekCount: len,
      isDeload: profile.focus === "deload",
    };
  }

  // DUP mode
  const baseProfile = routineId
    ? (plan.routineFocuses?.[routineId] ?? null)
    : null;
  const deloadEvery = plan.deloadEveryNWeeks ?? null;

  if (deloadEvery != null && deloadEvery >= 1) {
    const absWeek = absoluteWeekIndex(plan, at);
    const weekIndex = ((absWeek % deloadEvery) + deloadEvery) % deloadEvery;
    const isDeloadWeek = weekIndex === deloadEvery - 1;

    if (isDeloadWeek) {
      const deloadPreset = defaultFocusProfile("deload");
      const deloadProfile: FocusProfile = {
        ...deloadPreset,
        // Preserve the routine's working reps during a DUP deload week.
        targetReps: baseProfile?.targetReps ?? null,
      };
      return {
        mode: "dup",
        profile: deloadProfile,
        weekIndex,
        weekCount: deloadEvery,
        isDeload: true,
      };
    }

    return {
      mode: "dup",
      profile: baseProfile,
      weekIndex,
      weekCount: deloadEvery,
      isDeload: baseProfile?.focus === "deload",
    };
  }

  return {
    mode: "dup",
    profile: baseProfile,
    weekIndex: null,
    weekCount: null,
    isDeload: baseProfile?.focus === "deload",
  };
}

// ---- Applying a Focus Profile to a slot ----

/** Fully-resolved, periodized targets for a single routine slot. */
export interface EffectiveSlotConfig {
  setStructure: SetStructure;
  targetSets: number;
  targetReps: number;
  targetRpe: number;
  backOffSets: number;
  backOffReps: number;
  percentageDrop: number;
  weightIncrement: number;
  incrementUnit: WeightIncrementUnit;
  drivesProgression: boolean;
  periodized: boolean;
  isDeload: boolean;
}

const clampReps = (n: number): number => Math.max(1, Math.round(n));
const scaleSets = (sets: number, mult: number): number =>
  Math.max(1, Math.round(sets * mult));

/**
 * Apply an active FocusProfile to a slot's RoutineExerciseConfig.
 *
 * Rules:
 *   • If `profile == null` or `config.periodized === false`: returns the
 *     normalized slot config untouched (`isDeload: false`).
 *   • Working focus (`hypertrophy` | `strength` | `peaking`):
 *       replaces `targetReps` (when profile.targetReps != null) and `targetRpe`.
 *       For `topset_backoff`, overrides top-set reps/RPE — and updates
 *       `backOffReps` when it tracks `targetReps` (absent or equal to base).
 *       Applies `setMultiplier` if set and != 1.
 *   • Deload focus:
 *       keeps effective reps (`profile.targetReps ?? base.targetReps`), sets
 *       `targetRpe = profile.targetRpe`, and scales working/back-off sets by
 *       `setMultiplier` (default 0.5, min 1 set).
 */
export function applyFocusProfile(
  rawConfig: RoutineExerciseConfig | undefined,
  profile: FocusProfile | null,
): EffectiveSlotConfig {
  const base = normalizeSlotConfig(rawConfig);
  const baseBackOffSets = base.backOffSets ?? DEFAULT_TOPSET_EXTRAS.backOffSets;
  const baseBackOffReps = base.backOffReps ?? base.targetReps;
  const basePercentageDrop =
    base.percentageDrop ?? DEFAULT_TOPSET_EXTRAS.percentageDrop;

  if (!profile || !base.periodized) {
    return {
      setStructure: base.setStructure,
      targetSets: base.targetSets,
      targetReps: base.targetReps,
      targetRpe: base.targetRpe,
      backOffSets: baseBackOffSets,
      backOffReps: baseBackOffReps,
      percentageDrop: basePercentageDrop,
      weightIncrement: base.weightIncrement,
      incrementUnit: base.incrementUnit,
      drivesProgression: base.drivesProgression,
      periodized: base.periodized,
      isDeload: false,
    };
  }

  // Does backOffReps follow targetReps (unset or matching base) vs custom distinct reps?
  const backOffTracksTop =
    rawConfig?.backOffReps == null || rawConfig.backOffReps === base.targetReps;

  const isDeload = profile.focus === "deload";
  const effectiveReps =
    profile.targetReps != null
      ? clampReps(profile.targetReps)
      : base.targetReps;
  const effectiveRpe = snapRpe(profile.targetRpe);
  const effectiveBackOffReps = backOffTracksTop
    ? effectiveReps
    : baseBackOffReps;

  const mult = profile.setMultiplier ?? (isDeload ? 0.5 : 1.0);
  const effectiveSets =
    mult === 1 ? base.targetSets : scaleSets(base.targetSets, mult);
  const effectiveBackOffSets =
    mult === 1
      ? baseBackOffSets
      : baseBackOffSets > 0
        ? scaleSets(baseBackOffSets, mult)
        : 0;

  return {
    setStructure: base.setStructure,
    targetSets: effectiveSets,
    targetReps: effectiveReps,
    targetRpe: effectiveRpe,
    backOffSets: effectiveBackOffSets,
    backOffReps: effectiveBackOffReps,
    percentageDrop: basePercentageDrop,
    weightIncrement: base.weightIncrement,
    incrementUnit: base.incrementUnit,
    drivesProgression: base.drivesProgression,
    periodized: base.periodized,
    isDeload,
  };
}
