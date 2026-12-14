import type {
  FocusProfile,
  PeriodizationMode,
  Plan,
  RoutineExerciseConfig,
  SetStructure,
  WeightIncrementUnit,
  WorkingFocus,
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
//   2. Resolving the active FocusProfile (Block week or DUP per-routine
//      session rotation + periodic deload) and applying it to a slot's
//      RoutineExerciseConfig (honoring optional per-slot `focusReps`).
//
// Pure and clock-free (`at` and prior workout startTimes are always injected),
// so previews, prescriptions, and post-workout evaluations share the exact
// same logic.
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

/** True when `ts` falls in a DUP plan's periodic deload week. */
export function isPeriodicDeloadAt(plan: Plan, ts: number): boolean {
  const deloadEvery = plan.deloadEveryNWeeks ?? null;
  if (deloadEvery == null || deloadEvery < 1) return false;
  const absWeek = absoluteWeekIndex(plan, ts);
  const weekIndex = ((absWeek % deloadEvery) + deloadEvery) % deloadEvery;
  return weekIndex === deloadEvery - 1;
}

// ---- Focus Profile resolution ----

export interface ResolvedPeriodization {
  mode: PeriodizationMode;
  profile: FocusProfile | null;
  /** Working focus backing a deload week (so per-slot focusReps carry over). */
  sourceFocus: WorkingFocus | null;
  /** 0-based week within cycle (block: absWeek % len; dup+deload: absWeek % N). */
  weekIndex: number | null;
  weekCount: number | null;
  /** 0-based session step within a DUP routine's FocusProfile[] rotation. */
  rotationIndex: number | null;
  rotationCount: number | null;
  isDeload: boolean;
}

/** Walk backward from `weekIndex` in a Block mesocycle to find the preceding working focus. */
function precedingWorkingFocus(
  weeks: FocusProfile[],
  weekIndex: number,
): WorkingFocus | null {
  const len = weeks.length;
  for (let step = 1; step < len; step++) {
    const idx = (weekIndex - step + len) % len;
    const focus = weeks[idx].focus;
    if (focus !== "deload") return focus;
  }
  return null;
}

/**
 * Resolve the active FocusProfile for a plan + routine at timestamp `at`.
 *   • "none"  → no profile (slots keep their own targets).
 *   • "block" → week `absWeek % mesocycle.length` supplies the profile for all routines.
 *   • "dup"   → each routine owns an ordered rotation `plan.routineFocuses[routineId]`
 *               (`FocusProfile[]`) that advances with each completed non-deload session
 *               of that routine (or from `dupRotationOverride[routineId]`). When
 *               `deloadEveryNWeeks` is set, week `N - 1` of every N-week cycle overrides
 *               with a deload profile preserving the current rotation step's targetReps
 *               without consuming a working rotation slot.
 */
export function resolveFocusProfile(
  plan: Plan | undefined,
  routineId: string | undefined,
  at: number,
  priorRoutineStartTimes: number[] = [],
): ResolvedPeriodization {
  const mode: PeriodizationMode = plan?.periodizationMode ?? "none";

  if (!plan || mode === "none") {
    return {
      mode: "none",
      profile: null,
      sourceFocus: null,
      weekIndex: null,
      weekCount: null,
      rotationIndex: null,
      rotationCount: null,
      isDeload: false,
    };
  }

  if (mode === "block") {
    const weeks = plan.mesocycle;
    if (!weeks || weeks.length === 0) {
      return {
        mode: "block",
        profile: null,
        sourceFocus: null,
        weekIndex: null,
        weekCount: null,
        rotationIndex: null,
        rotationCount: null,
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
      sourceFocus:
        profile.focus === "deload"
          ? precedingWorkingFocus(weeks, weekIndex)
          : profile.focus,
      weekIndex,
      weekCount: len,
      rotationIndex: null,
      rotationCount: null,
      isDeload: profile.focus === "deload",
    };
  }

  // DUP mode: per-routine undulating rotation + optional periodic deload week.
  const rotation = routineId ? (plan.routineFocuses?.[routineId] ?? []) : [];
  let rotationIndex: number | null = null;
  let rotationCount: number | null = null;
  let baseProfile: FocusProfile | null = null;

  if (rotation.length > 0 && routineId) {
    rotationCount = rotation.length;
    const override = plan.dupRotationOverride?.[routineId];
    const activeOverride =
      override && at >= override.setAt ? override : undefined;
    const lowerBound = activeOverride ? activeOverride.setAt : -Infinity;
    // Only non-deload completed sessions strictly before `at` advance the rotation.
    const workingSessions = priorRoutineStartTimes.filter(
      (ts) => ts >= lowerBound && ts < at && !isPeriodicDeloadAt(plan, ts),
    ).length;
    const rawIdx = (activeOverride?.focusIndex ?? 0) + workingSessions;
    rotationIndex =
      ((rawIdx % rotation.length) + rotation.length) % rotation.length;
    baseProfile = rotation[rotationIndex];
  }

  const baseSourceFocus: WorkingFocus | null =
    baseProfile && baseProfile.focus !== "deload" ? baseProfile.focus : null;

  const deloadEvery = plan.deloadEveryNWeeks ?? null;

  if (deloadEvery != null && deloadEvery >= 1) {
    const absWeek = absoluteWeekIndex(plan, at);
    const weekIndex = ((absWeek % deloadEvery) + deloadEvery) % deloadEvery;
    const isDeloadWeek = weekIndex === deloadEvery - 1;

    if (isDeloadWeek) {
      const deloadPreset = defaultFocusProfile("deload");
      const deloadProfile: FocusProfile = {
        ...deloadPreset,
        // Preserve the current rotation step's working reps during a DUP deload week.
        targetReps: baseProfile?.targetReps ?? null,
      };
      return {
        mode: "dup",
        profile: deloadProfile,
        sourceFocus: baseSourceFocus,
        weekIndex,
        weekCount: deloadEvery,
        rotationIndex,
        rotationCount,
        isDeload: true,
      };
    }

    return {
      mode: "dup",
      profile: baseProfile,
      sourceFocus: baseSourceFocus,
      weekIndex,
      weekCount: deloadEvery,
      rotationIndex,
      rotationCount,
      isDeload: baseProfile?.focus === "deload",
    };
  }

  return {
    mode: "dup",
    profile: baseProfile,
    sourceFocus: baseSourceFocus,
    weekIndex: null,
    weekCount: null,
    rotationIndex,
    rotationCount,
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
 *       replaces `targetReps` (using `config.focusReps[focus]` if configured,
 *       else `profile.targetReps`) and `targetRpe`. For `topset_backoff`,
 *       overrides top-set reps/RPE — and updates `backOffReps` when it tracks
 *       `targetReps` (absent or equal to base).
 *   • Deload focus:
 *       keeps effective reps (`config.focusReps[sourceFocus]` if set, else
 *       `profile.targetReps ?? base.targetReps`), sets `targetRpe = profile.targetRpe`,
 *       and scales working/back-off sets by `setMultiplier` (default 0.5, min 1 set).
 */
export function applyFocusProfile(
  rawConfig: RoutineExerciseConfig | undefined,
  profile: FocusProfile | null,
  sourceFocus?: WorkingFocus | null,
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
  const focusKey: WorkingFocus | null =
    profile.focus === "deload" ? (sourceFocus ?? null) : profile.focus;
  const customReps = focusKey != null ? base.focusReps?.[focusKey] : undefined;

  const effectiveReps =
    customReps != null
      ? clampReps(customReps)
      : profile.targetReps != null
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
