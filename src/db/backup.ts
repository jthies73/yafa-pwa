import { db } from "./db";
import { APP_VERSION } from "../config/version";
import { readZipText } from "../utils/zip";
import { deepEqual } from "../utils/deepEqual";
import {
  migrateExerciseRecord,
  migratePlanRecord,
  migrateProgressionStateRecord,
  migrateRoutineRecord,
} from "./migrations";
import {
  applyPortableSettings,
  readPortableSettings,
  type PortableSettings,
} from "../config/settings";
import {
  UNKNOWN_ROUTINE_ID,
  buildRawWorkouts,
  reconstructWorkoutsFromRaw,
  type RawWorkouts,
} from "./rawWorkouts";
import { BODYWEIGHT_TYPE_ID } from "./measurements";
import type {
  Exercise,
  Routine,
  Plan,
  Workout,
  MeasurementType,
  MeasurementEntry,
  AnalyticsChartConfig,
  ProgressionState,
} from "./types";

export interface EntityCounts {
  new: number; // id absent locally
  updated: number; // id present, at least one field diverges
  unchanged: number; // id present, every field identical (up to date)
}

/**
 * How workouts will be imported:
 *  • structured    — the structured workout list is usable; counts are a normal diff.
 *  • reconstructed — structured workouts are unusable but a raw fallback exists, so
 *                    exercises + workouts are rebuilt from the name-keyed raw data.
 *  • unrecoverable — structured workouts are unusable and there is no raw fallback;
 *                    workouts are skipped, everything else still imports.
 *  • empty         — the backup carries no workout data at all.
 */
export type WorkoutImportInfo =
  | { mode: "structured"; counts: EntityCounts }
  | {
      mode: "reconstructed";
      reason: string; // technical detail for secondary display
      exercisesToCreate: number;
      workoutsToCreate: number;
    }
  | { mode: "unrecoverable"; reason: string }
  | { mode: "empty" };

export interface ImportPreview {
  exercises: EntityCounts;
  routines: EntityCounts;
  plans: EntityCounts;
  workouts: WorkoutImportInfo;
  measurementTypes: EntityCounts;
  measurementEntries: EntityCounts;
  analyticsCharts: EntityCounts;
}

/**
 * Full snapshot of the local database. Because YAFA is offline-only, this file
 * is the user's sole backup/restore mechanism — export to a file, import to
 * restore (or move to another device). Import MERGES (upsert by id), so
 * re-importing the same file creates no duplicates and never deletes data that
 * is only on this device.
 */
export interface BackupFile {
  app: "yafa";
  version: string;
  exportedAt: string;
  // Portable preferences (theme, units, chart timeframes). Optional so backups
  // created before settings were carried still import.
  settings?: PortableSettings;
  data: {
    exercises: Exercise[];
    routines: Routine[];
    plans: Plan[];
    workouts: Workout[];
    // Optional so backups created before body measurements still import.
    measurementTypes?: MeasurementType[];
    measurementEntries?: MeasurementEntry[];
    // Optional so backups created before analytics charts still import.
    analyticsCharts?: AnalyticsChartConfig[];
    // Optional so backups created before the engine rebuild still import; a
    // missing list just means exercises re-seed their c1RM on first prescribe.
    progressionStates?: ProgressionState[];
    // Forgiving, name-keyed copy of the workouts — the recovery source if the
    // structured `workouts` can't be imported. Optional for old backups.
    rawWorkouts?: RawWorkouts;
  };
}

/** Read every table into a serializable backup object. */
export async function exportData(): Promise<BackupFile> {
  const [
    exercises,
    routines,
    plans,
    workouts,
    measurementTypes,
    measurementEntries,
    analyticsCharts,
    progressionStates,
  ] = await Promise.all([
    db.exercises.toArray(),
    db.routines.toArray(),
    db.plans.toArray(),
    db.workouts.toArray(),
    db.measurementTypes.toArray(),
    db.measurementEntries.toArray(),
    db.analyticsCharts.toArray(),
    db.progressionStates.toArray(),
  ]);
  const exercisesById = new Map(exercises.map((e) => [e.id, e]));
  return {
    app: "yafa",
    version: APP_VERSION,
    exportedAt: new Date().toISOString(),
    settings: readPortableSettings(localStorage),
    data: {
      exercises,
      routines,
      plans,
      workouts,
      measurementTypes,
      measurementEntries,
      analyticsCharts,
      progressionStates,
      rawWorkouts: buildRawWorkouts(workouts, exercisesById),
    },
  };
}

/**
 * Backfill fields a backup from an older app version lacks, in place. Runs
 * before both the import merge and the preview diff so that (a) `bulkPut`
 * never strips the migration-stamped fields off local rows and (b) old-backup
 * rows aren't misreported as "updated" when they only miss new defaults.
 * Pure (no Dexie) so it stays unit-testable.
 */
export function normalizeBackupData(data: BackupFile["data"]): void {
  for (const e of data.exercises ?? []) {
    migrateExerciseRecord(e as unknown as Record<string, unknown>);
  }
  for (const r of data.routines ?? []) {
    migrateRoutineRecord(r as unknown as Record<string, unknown>);
  }
  for (const p of data.plans ?? []) {
    migratePlanRecord(p as unknown as Record<string, unknown>);
  }
  for (const s of data.progressionStates ?? []) {
    migrateProgressionStateRecord(s as unknown as Record<string, unknown>);
  }
  // The Bodyweight system flag must survive merging a backup created while
  // bodyweight was an ordinary (pre-v11) type.
  for (const t of data.measurementTypes ?? []) {
    if (t.id === BODYWEIGHT_TYPE_ID) t.isSystem = true;
  }
}

/**
 * Validate that structured workouts are usable: well-formed shape, sane set
 * numbers, and every referenced exercise exists. A throw is the signal to fall
 * back to the raw reconstruction. Pure (no Dexie) so it stays unit-testable.
 */
export function assertStructuredWorkoutsValid(
  workouts: Workout[],
  knownExerciseIds: Set<string>,
): void {
  for (const w of workouts) {
    if (!w || typeof w.id !== "string" || !w.id) {
      throw new Error("A workout is missing its id.");
    }
    if (typeof w.startTime !== "number" || !Number.isFinite(w.startTime)) {
      throw new Error(`Workout ${w.id} has no valid startTime.`);
    }
    if (!Array.isArray(w.exercises)) {
      throw new Error(`Workout ${w.id} has no exercises list.`);
    }
    for (const we of w.exercises) {
      if (!we || !knownExerciseIds.has(we.exerciseId)) {
        throw new Error(
          `Workout ${w.id} references unknown exercise "${we?.exerciseId}".`,
        );
      }
      if (!Array.isArray(we.sets)) {
        throw new Error(`Workout ${w.id} has a malformed set list.`);
      }
      for (const s of we.sets) {
        const ok =
          !!s &&
          Number.isFinite(s.timestamp) &&
          Number.isFinite(s.actualReps) &&
          Number.isFinite(s.actualWeight);
        if (!ok) throw new Error(`Workout ${w.id} has a malformed set.`);
      }
    }
  }
}

/**
 * Merge a backup into the local database. Idempotent: every table is upserted
 * by primary key (`bulkPut`), so re-importing the same file overwrites matching
 * rows and adds new ones without ever duplicating or deleting local-only data.
 * Workouts are restored from the structured list when possible, otherwise
 * reconstructed from the raw fallback.
 */
export async function importData(backup: BackupFile): Promise<void> {
  if (backup?.app !== "yafa" || !backup.data) {
    throw new Error("This file is not a valid YAFA backup.");
  }
  const { data } = backup;
  normalizeBackupData(data);

  // 1) Settings first — independent of the DB; unknown keys are ignored.
  applyPortableSettings(backup.settings, localStorage);

  // 2) Idempotent merge of every non-workout table.
  await db.transaction(
    "rw",
    [
      db.exercises,
      db.routines,
      db.plans,
      db.measurementTypes,
      db.measurementEntries,
      db.analyticsCharts,
      db.progressionStates,
    ],
    async () => {
      await db.exercises.bulkPut(data.exercises ?? []);
      await db.routines.bulkPut(data.routines ?? []);
      await db.plans.bulkPut(data.plans ?? []);
      await db.measurementTypes.bulkPut(data.measurementTypes ?? []);
      await db.measurementEntries.bulkPut(data.measurementEntries ?? []);
      await db.analyticsCharts.bulkPut(data.analyticsCharts ?? []);
      await db.progressionStates.bulkPut(data.progressionStates ?? []);
    },
  );

  // 3) Workouts: structured first, raw reconstruction as a resilient fallback.
  await importWorkouts(data);
}

/** Restore workouts: try the structured list, fall back to raw on any failure. */
async function importWorkouts(data: BackupFile["data"]): Promise<void> {
  const structured = data.workouts ?? [];
  const raw = data.rawWorkouts;
  const hasRaw = !!raw && Object.keys(raw).length > 0;

  try {
    if (!structured.length) {
      // No structured workouts: use raw if present, else a clean no-op.
      if (hasRaw) await reconstructAndPersist(raw);
      return;
    }
    const knownExerciseIds = new Set(
      (await db.exercises.toArray()).map((e) => e.id),
    );
    assertStructuredWorkoutsValid(structured, knownExerciseIds);
    await db.workouts.bulkPut(structured); // idempotent: same ids overwrite
  } catch (err) {
    if (hasRaw) {
      await reconstructAndPersist(raw);
      return;
    }
    throw err; // nothing to fall back to — surface the failure
  }
}

/**
 * Rebuild exercises + workouts from the raw map and persist them. The fallback
 * only recovers exercises (created with a basic default config) and the sets;
 * the originating routine is unrecoverable from raw, so reconstructed workouts
 * carry the "unknown routine" sentinel rather than fabricating or guessing one.
 */
async function reconstructAndPersist(raw: RawWorkouts): Promise<void> {
  await db.transaction("rw", [db.exercises, db.workouts], async () => {
    const [existingExercises, existingWorkouts] = await Promise.all([
      db.exercises.toArray(),
      db.workouts.where("routineId").equals(UNKNOWN_ROUTINE_ID).toArray(),
    ]);
    const { exercisesToAdd, workoutsToPut } = reconstructWorkoutsFromRaw({
      raw,
      existingExercises,
      existingWorkouts,
      routineId: UNKNOWN_ROUTINE_ID,
      now: Date.now(),
      newId: () => crypto.randomUUID(),
    });
    await db.exercises.bulkPut(exercisesToAdd);
    await db.workouts.bulkPut(workoutsToPut);
  });
}

/**
 * Classify each backup item against what is already stored locally:
 *  • new       — its id is absent locally
 *  • unchanged — its id exists and every field is deep-equal (already up to date)
 *  • updated   — its id exists but at least one field diverges
 * Pure (no Dexie) so it is unit-testable in isolation.
 */
export function diffEntities<T extends { id: string }>(
  backupItems: T[] | undefined,
  localItems: T[],
): EntityCounts {
  const localById = new Map(localItems.map((i) => [i.id, i]));
  let newCount = 0;
  let updatedCount = 0;
  let unchangedCount = 0;
  for (const item of backupItems ?? []) {
    const local = localById.get(item.id);
    if (!local) newCount++;
    else if (deepEqual(local, item)) unchangedCount++;
    else updatedCount++;
  }
  return { new: newCount, updated: updatedCount, unchanged: unchangedCount };
}

/**
 * Compute a dry-run preview of what a backup would import: new / updated /
 * unchanged counts per entity type and the workout import mode. Pure reads —
 * nothing is written to the database.
 */
export async function previewImport(
  backup: BackupFile,
): Promise<ImportPreview> {
  if (backup?.app !== "yafa" || !backup.data) {
    throw new Error("This file is not a valid YAFA backup.");
  }
  const { data } = backup;
  normalizeBackupData(data);

  const [
    localExercises,
    localRoutines,
    localPlans,
    localWorkouts,
    localMeasurementTypes,
    localMeasurementEntries,
    localAnalyticsCharts,
  ] = await Promise.all([
    db.exercises.toArray(),
    db.routines.toArray(),
    db.plans.toArray(),
    db.workouts.toArray(),
    db.measurementTypes.toArray(),
    db.measurementEntries.toArray(),
    db.analyticsCharts.toArray(),
  ]);

  const exercises = diffEntities(data.exercises, localExercises);
  const routines = diffEntities(data.routines, localRoutines);
  const plans = diffEntities(data.plans, localPlans);
  const measurementTypes = diffEntities(
    data.measurementTypes,
    localMeasurementTypes,
  );
  const measurementEntries = diffEntities(
    data.measurementEntries,
    localMeasurementEntries,
  );
  const analyticsCharts = diffEntities(
    data.analyticsCharts,
    localAnalyticsCharts,
  );

  // Dry-run the raw reconstruction to count what it would create, without
  // writing anything. Mirrors reconstructAndPersist's inputs.
  const reconstructionCounts = (raw: RawWorkouts) => {
    let idCounter = 0;
    const result = reconstructWorkoutsFromRaw({
      raw,
      existingExercises: [...localExercises, ...(data.exercises ?? [])],
      existingWorkouts: localWorkouts.filter(
        (w) => w.routineId === UNKNOWN_ROUTINE_ID,
      ),
      routineId: UNKNOWN_ROUTINE_ID,
      now: 0,
      newId: () => `preview-${idCounter++}`,
    });
    return {
      exercisesToCreate: result.exercisesToAdd.length,
      workoutsToCreate: result.workoutsToPut.length,
    };
  };

  const structured = data.workouts ?? [];
  const raw = data.rawWorkouts;
  const hasRaw = !!raw && Object.keys(raw).length > 0;

  let workouts: WorkoutImportInfo;

  if (!structured.length && !hasRaw) {
    workouts = { mode: "empty" };
  } else if (!structured.length) {
    // Legacy backup: only raw data present — always reconstructs.
    workouts = {
      mode: "reconstructed",
      reason: "Backup contains no structured workout data.",
      ...reconstructionCounts(raw!),
    };
  } else {
    const mergedExerciseIds = new Set([
      ...localExercises.map((e) => e.id),
      ...(data.exercises ?? []).map((e) => e.id),
    ]);
    let invalidReason: string | null = null;
    try {
      assertStructuredWorkoutsValid(structured, mergedExerciseIds);
    } catch (err) {
      invalidReason = (err as Error).message;
    }

    if (invalidReason === null) {
      workouts = {
        mode: "structured",
        counts: diffEntities(structured, localWorkouts),
      };
    } else if (hasRaw) {
      workouts = {
        mode: "reconstructed",
        reason: invalidReason,
        ...reconstructionCounts(raw!),
      };
    } else {
      workouts = { mode: "unrecoverable", reason: invalidReason };
    }
  }

  return {
    exercises,
    routines,
    plans,
    workouts,
    measurementTypes,
    measurementEntries,
    analyticsCharts,
  };
}

/**
 * Parse a user-selected backup file into a {@link BackupFile}. Accepts either a
 * raw `.json` backup or a `.zip` export (from which `backup.json` is extracted)
 * for backward compatibility with archives produced by older versions.
 * Structural validation happens in {@link importData}.
 */
export async function parseBackupFile(file: File): Promise<BackupFile> {
  const isZip =
    file.name.toLowerCase().endsWith(".zip") || file.type.includes("zip");
  let text: string | null;
  if (isZip) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    text = readZipText(bytes, "backup.json");
    if (text === null) {
      throw new Error("This ZIP does not contain a YAFA backup.json.");
    }
  } else {
    text = await file.text();
  }
  return JSON.parse(text) as BackupFile;
}
