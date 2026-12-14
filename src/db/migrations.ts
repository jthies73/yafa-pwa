import { defaultFocusProfile, FOCUS_ORDER } from "../config/periodization";
import {
  DEFAULT_SLOT_CONFIG,
  DEFAULT_TOPSET_EXTRAS,
  normalizeSlotConfig,
} from "../config/progression";
import type {
  FocusProfile,
  PeriodizationFocus,
  PeriodizationMode,
  RoutineExerciseConfig,
  WeightIncrementUnit,
} from "./types";

// ----------------------------------------------
// Shared data-model migration helpers for the engine rework (Dexie v13).
// Used by BOTH the Dexie v13 upgrade transaction (db.ts) and backup import
// normalization (backup.ts) so live DB upgrades and old backup restores apply
// the exact same transformation and remain strictly idempotent.
// ----------------------------------------------

type AnyRecord = Record<string, unknown>;

const isFiniteNumber = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);

const isFocus = (v: unknown): v is PeriodizationFocus =>
  typeof v === "string" && (FOCUS_ORDER as string[]).includes(v);

const isPeriodizationMode = (v: unknown): v is PeriodizationMode =>
  v === "none" || v === "block" || v === "dup";

const parseUnit = (v: unknown): WeightIncrementUnit =>
  v === "percent" ? "percent" : "kg";

/** Normalize an exercise record in place: strip per-exercise rpeMatrix, ensure bodyweightFactor. */
export function migrateExerciseRecord(record: AnyRecord): void {
  delete record.rpeMatrix;
  if (!isFiniteNumber(record.bodyweightFactor)) {
    record.bodyweightFactor = 0;
  }
}

/** Normalize a progression-state record in place: strip legacy streak/reset/cursor fields. */
export function migrateProgressionStateRecord(record: AnyRecord): void {
  delete record.regressionStreak;
  delete record.resetPending;
  delete record.doubleRepCursor;
}

/**
 * Convert a legacy (pre-rework) or already-migrated RoutineExerciseConfig into
 * the clean flat v13 shape. Returns a fresh object with zero vestigial keys.
 */
export function migrateSlotConfig(raw: AnyRecord): RoutineExerciseConfig {
  // Already in the flat shape (no legacy progressionModel/progressionParams).
  if (
    (raw.setStructure === "straight" ||
      raw.setStructure === "topset_backoff") &&
    !("progressionModel" in raw) &&
    !("progressionParams" in raw)
  ) {
    return normalizeSlotConfig(raw as Partial<RoutineExerciseConfig>);
  }

  const model =
    typeof raw.progressionModel === "string" ? raw.progressionModel : "none";
  const p: AnyRecord =
    raw.progressionParams && typeof raw.progressionParams === "object"
      ? (raw.progressionParams as AnyRecord)
      : {};

  const lockedFields = Array.isArray(raw.lockedFields) ? raw.lockedFields : [];
  const periodized = !(lockedFields.length > 0);
  const weightIncrement = isFiniteNumber(p.weightIncrement)
    ? p.weightIncrement
    : isFiniteNumber(raw.weightIncrement)
      ? raw.weightIncrement
      : DEFAULT_SLOT_CONFIG.weightIncrement;
  const incrementUnit = parseUnit(p.incrementUnit);

  if (model === "topset_backoff") {
    const targetReps = isFiniteNumber(p.topSetTargetReps)
      ? p.topSetTargetReps
      : 3;
    const targetRpe = isFiniteNumber(p.topSetTargetRpe)
      ? p.topSetTargetRpe
      : DEFAULT_SLOT_CONFIG.targetRpe;
    return {
      setStructure: "topset_backoff",
      targetSets: DEFAULT_SLOT_CONFIG.targetSets,
      targetReps,
      targetRpe,
      backOffSets: isFiniteNumber(p.backOffSets)
        ? p.backOffSets
        : DEFAULT_TOPSET_EXTRAS.backOffSets,
      backOffReps: targetReps,
      percentageDrop: isFiniteNumber(p.percentageDrop)
        ? p.percentageDrop
        : DEFAULT_TOPSET_EXTRAS.percentageDrop,
      weightIncrement,
      incrementUnit,
      drivesProgression: true,
      periodized,
    };
  }

  if (model === "linear") {
    return {
      setStructure: "straight",
      targetSets: isFiniteNumber(p.targetSets)
        ? p.targetSets
        : isFiniteNumber(raw.targetSets)
          ? raw.targetSets
          : DEFAULT_SLOT_CONFIG.targetSets,
      targetReps: isFiniteNumber(p.targetReps)
        ? p.targetReps
        : isFiniteNumber(raw.targetReps)
          ? raw.targetReps
          : 5,
      targetRpe: isFiniteNumber(p.targetRpe)
        ? p.targetRpe
        : isFiniteNumber(raw.targetRpe)
          ? raw.targetRpe
          : DEFAULT_SLOT_CONFIG.targetRpe,
      weightIncrement,
      incrementUnit,
      drivesProgression: true,
      periodized,
    };
  }

  if (model === "double") {
    return {
      setStructure: "straight",
      targetSets: isFiniteNumber(p.targetSets)
        ? p.targetSets
        : isFiniteNumber(raw.targetSets)
          ? raw.targetSets
          : DEFAULT_SLOT_CONFIG.targetSets,
      targetReps: isFiniteNumber(p.maxReps)
        ? p.maxReps
        : isFiniteNumber(raw.maxReps)
          ? raw.maxReps
          : 10,
      targetRpe: isFiniteNumber(p.targetRpe)
        ? p.targetRpe
        : isFiniteNumber(raw.targetRpe)
          ? raw.targetRpe
          : DEFAULT_SLOT_CONFIG.targetRpe,
      weightIncrement,
      incrementUnit,
      drivesProgression: true,
      periodized,
    };
  }

  // "none" (or unrecognized legacy model): straight sets with progression off.
  return {
    setStructure: "straight",
    targetSets: isFiniteNumber(p.targetSets)
      ? p.targetSets
      : isFiniteNumber(raw.targetSets)
        ? raw.targetSets
        : DEFAULT_SLOT_CONFIG.targetSets,
    targetReps: isFiniteNumber(p.targetReps)
      ? p.targetReps
      : isFiniteNumber(raw.targetReps)
        ? raw.targetReps
        : DEFAULT_SLOT_CONFIG.targetReps,
    targetRpe: isFiniteNumber(p.targetRpe)
      ? p.targetRpe
      : isFiniteNumber(raw.targetRpe)
        ? raw.targetRpe
        : DEFAULT_SLOT_CONFIG.targetRpe,
    weightIncrement,
    incrementUnit,
    drivesProgression: false,
    periodized,
  };
}

/** Normalize a routine record in place: migrate every slot's config. */
export function migrateRoutineRecord(record: AnyRecord): void {
  if (!Array.isArray(record.exercises)) return;
  for (const slot of record.exercises) {
    if (
      slot &&
      typeof slot === "object" &&
      (slot as AnyRecord).config &&
      typeof (slot as AnyRecord).config === "object"
    ) {
      (slot as AnyRecord).config = migrateSlotConfig(
        (slot as AnyRecord).config as AnyRecord,
      );
    }
  }
}

/** Upgrade a legacy `{ focus }` week or partial FocusProfile into a full FocusProfile. */
export function migrateFocusProfile(raw: unknown): FocusProfile {
  const obj = raw && typeof raw === "object" ? (raw as AnyRecord) : {};
  const focus: PeriodizationFocus = isFocus(obj.focus)
    ? obj.focus
    : "hypertrophy";
  const preset = defaultFocusProfile(focus);

  return {
    focus,
    targetReps:
      obj.targetReps === null
        ? null
        : isFiniteNumber(obj.targetReps)
          ? obj.targetReps
          : preset.targetReps,
    targetRpe: isFiniteNumber(obj.targetRpe) ? obj.targetRpe : preset.targetRpe,
    setMultiplier: isFiniteNumber(obj.setMultiplier)
      ? obj.setMultiplier
      : preset.setMultiplier,
  };
}

/** Normalize a plan record in place: set periodizationMode, upgrade mesocycle weeks, init deloadEveryNWeeks. */
export function migratePlanRecord(record: AnyRecord): void {
  const hasMeso =
    Array.isArray(record.mesocycle) && record.mesocycle.length > 0;

  if (!isPeriodizationMode(record.periodizationMode)) {
    record.periodizationMode = hasMeso ? "block" : "none";
  }

  if (hasMeso) {
    record.mesocycle = (record.mesocycle as unknown[]).map(migrateFocusProfile);
  } else if (Array.isArray(record.mesocycle) && record.mesocycle.length === 0) {
    delete record.mesocycle;
  }

  if (record.deloadEveryNWeeks === undefined) {
    record.deloadEveryNWeeks = null;
  }

  if (record.routineFocuses && typeof record.routineFocuses === "object") {
    const normalized: Record<string, FocusProfile[]> = {};
    for (const [routineId, rawProf] of Object.entries(
      record.routineFocuses as AnyRecord,
    )) {
      if (Array.isArray(rawProf)) {
        const list = rawProf.map(migrateFocusProfile);
        if (list.length > 0) normalized[routineId] = list;
      } else if (rawProf && typeof rawProf === "object") {
        // v13 → v14: wrap single per-routine FocusProfile into a 1-element rotation.
        normalized[routineId] = [migrateFocusProfile(rawProf)];
      }
    }
    record.routineFocuses = normalized;
  }
}
