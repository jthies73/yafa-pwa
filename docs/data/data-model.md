---
title: Data Model
aliases: [Database Schema, Dexie Schema, types.ts]
tags: [yafa/data]
area: data
order: 1
updated: 2026-12-14
---

# Data Model

Everything the app stores lives in **IndexedDB via Dexie**, declared in `src/db/db.ts` with typed interfaces in `src/db/types.ts`, shared v13 migration helpers in `src/db/migrations.ts`, and a centralized CRUD surface in `src/db/repository.ts`. App _preferences_ (theme, units, timeframes) live in localStorage under the `yafa:` namespace instead — see [[backup-restore#What travels in a backup|backup-restore]] for which of those are portable.

> User-facing overview: [README — Data, Backup & Restore](../../README.md)

## Stores and schema versions

Eight tables, evolved through fourteen schema versions. **Migration policy** (from CLAUDE.md): structural or required-field changes get a Dexie version + upgrade; read-time backfill (`normalizeSlotConfig`, see [[progression-models#Defaults and normalization|progression-models]]) is only a convenience for optional fields with safe defaults. Never edit an existing version — append a new one.

| Version | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| v1      | Initial stores: `exercises` (multi-entry index on muscle groups), `routines`, `plans`, `workouts`                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| v2      | `progressionStates` — per-exercise engine state                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| v3      | `measurementTypes` + `measurementEntries` (body measurements)                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| v4      | `primaryMuscleGroup: string` → `primaryMuscleGroups: string[]` (upgrade rewrites every exercise)                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| v5      | `analyticsCharts` — user-configured chart configs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| v6      | Bodyweight feature removal (drops `bodyweightFactor`, `isSystem`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| v7      | Engine rewrite to derived-state reducer: adds `recalibrations`, clears `progressionStates`                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| v8      | Core engine teardown: drops `progressionStates` and `recalibrations`                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| v9      | Progression engine rebuild: re-introduces `progressionStates` keyed by `exerciseId`                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| v10     | Session fatigue: stamped legacy `fatigueReduction` / `fatigueReductionUnit` onto stored routine configs (later stripped in v13)                                                                                                                                                                                                                                                                                                                                                                                                             |
| v11     | Bodyweight support (reverses v6): backfills `exercise.bodyweightFactor ??= 0` and makes the Bodyweight measurement a protected **system type** (`isSystem`, recreated if deleted) — see [[bodyweight]]                                                                                                                                                                                                                                                                                                                                      |
| v12     | Manual mesocycle week override: introduces optional `Plan.mesocycleWeekOverride` so lifters can re-anchor the active cycle week (with optional Monday alignment)                                                                                                                                                                                                                                                                                                                                                                            |
| v13     | **Workout engine rework**: strips `Exercise.rpeMatrix`; strips `regressionStreak`, `resetPending`, `doubleRepCursor` from `progressionStates`; flattens `RoutineExerciseConfig` (`setStructure`, `drivesProgression`, `periodized`, explicit `backOffReps`; drops `progressionModel`, `progressionParams`, `rpeCeiling`, `fatigueReduction*`, `backOffRpe`, `lockedFields`, vestigial mirrors); upgrades `Plan` to `periodizationMode` (`none` \| `block` \| `dup`), full `FocusProfile[]` weeks, `deloadEveryNWeeks`, and `routineFocuses` |
| v14     | **DUP per-routine Focus Profile rotations**: upgrades `Plan.routineFocuses[routineId]` from a single `FocusProfile` to an ordered `FocusProfile[]` session rotation (wrapping any v13 single profile into a 1-element array), and adds optional `Plan.dupRotationOverride` + per-slot `RoutineExerciseConfig.focusReps`                                                                                                                                                                                                                     |

The v13 transformation functions (`migrateExerciseRecord`, `migrateProgressionStateRecord`, `migrateRoutineRecord`, `migratePlanRecord`) live in `src/db/migrations.ts` and are shared identically between the Dexie v13 upgrade and `normalizeBackupData` (`src/db/backup.ts`) so live DB upgrades and old backup restores apply the exact same idempotent mapping.

## Entity relationships

```mermaid
erDiagram
    PLAN ||--o{ ROUTINE : "references by routineIds"
    PLAN ||--o{ FOCUS_PROFILE : "embeds (mesocycle or routineFocuses)"
    ROUTINE ||--o{ ROUTINE_EXERCISE : "embeds (ordered slots)"
    ROUTINE_EXERCISE }o--|| EXERCISE : "references by exerciseId"
    ROUTINE_EXERCISE ||--o| ROUTINE_EXERCISE_CONFIG : "embeds (flat)"
    WORKOUT }o--|| ROUTINE : "references by routineId"
    WORKOUT ||--o{ WORKOUT_EXERCISE : "embeds"
    WORKOUT_EXERCISE ||--o{ SET : "embeds"
    PROGRESSION_STATE ||--|| EXERCISE : "keyed by exerciseId"
    MEASUREMENT_TYPE ||--o{ MEASUREMENT_ENTRY : "references"
    ANALYTICS_CHART_CONFIG }o..o| EXERCISE : "optional source"
```

Embedded vs. referenced matters: routine slots and their configs are **embedded** in the routine document (hence read-time normalization via `normalizeSlotConfig` for optional fields), while plans → routines and workouts → routines are **id references** with integrity enforced in `src/db/repository.ts`, not the database.

## Key types

All in `src/db/types.ts`. The file's header comment states the pipeline these types serve: _config → periodization (Focus Profile) → prescription → execution → evaluation → user-confirmed c1RM update_.

| Type                                   | File              | Meaning                                                                                                                                                                                                                                                                                                          |
| -------------------------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Exercise`                             | `src/db/types.ts` | Movement library entry: `primaryMuscleGroups` / `secondaryMuscleGroups` (used by analytics muscle attribution), `notes`, `bodyweightFactor?` (share of bodyweight lifted, absent ⇒ 0 — see [[bodyweight]])                                                                                                       |
| `RoutineExerciseConfig`                | `src/db/types.ts` | Flat per-slot config: `setStructure` (`straight` \| `topset_backoff`), `targetSets`, `targetReps`, `targetRpe`, optional `backOffSets` / `backOffReps` / `percentageDrop`, `weightIncrement`, `incrementUnit`, `drivesProgression`, `periodized`, optional `focusReps` (`Partial<Record<WorkingFocus, number>>`) |
| `RoutineExercise`                      | `src/db/types.ts` | One ordered slot: `exerciseId` + optional `config`; duplicates of the same exercise are distinct slots ([[concepts#Slot alignment\|slot alignment]])                                                                                                                                                             |
| `Routine`                              | `src/db/types.ts` | Ordered `exercises: RoutineExercise[]`, optional `weeklyTarget`                                                                                                                                                                                                                                                  |
| `PeriodizationMode` / `FocusProfile`   | `src/db/types.ts` | `none` \| `block` \| `dup`; `FocusProfile = { focus, targetReps: number \| null, targetRpe, setMultiplier? }`                                                                                                                                                                                                    |
| `Plan`                                 | `src/db/types.ts` | `routineIds: string[]`, `active` (single-active invariant), `periodizationMode`, optional `mesocycle: FocusProfile[]`, optional `mesocycleWeekOverride`, `deloadEveryNWeeks`, optional `routineFocuses: Record<string, FocusProfile[]>`, optional `dupRotationOverride`                                          |
| `Set`                                  | `src/db/types.ts` | Logged set: `targetReps/actualReps`, `targetWeight/actualWeight`, `targetRpe?/actualRpe?`, `failure`, `timestamp`                                                                                                                                                                                                |
| `WorkoutExercise` / `Workout`          | `src/db/types.ts` | Session record: `routineId`, `startTime`, `endTime?`, exercises with sets and optional per-session `note`                                                                                                                                                                                                        |
| `ProgressionState`                     | `src/db/types.ts` | Minimal persisted row per exercise: `exerciseId`, `c1rm` ([[concepts#c1RM\|unrounded total-load anchor]], `null` until seeded or set manually), `lastWorkoutId` (commit idempotency guard), `updated_at`                                                                                                         |
| `RpeMatrix`                            | `src/db/types.ts` | `Record<reps, Record<rpe, pctOf1RM>>`, decimals 0–1 — see [[rpe-matrix]]                                                                                                                                                                                                                                         |
| `MeasurementType` / `MeasurementEntry` | `src/db/types.ts` | Body measurements; values stored in source-of-truth units (kg/cm/%) — imperial never reaches the DB. `isSystem?` marks engine-consumed types (the Bodyweight type) as non-deletable                                                                                                                              |
| `AnalyticsChartConfig`                 | `src/db/types.ts` | Chart definition: `sourceKind` (`global`/`muscle`/`exercise`/`measurement`), flat optional source fields (exactly one set, kept flat for Dexie), `metric`, `bucket`, `order`                                                                                                                                     |

`ProgressionState` is **persisted rather than derived** on purpose: lifters confirm or skip proposals individually and can manually edit or reset `c1RM` at any time, so the anchor is path-dependent. The analytics-side [[concepts#Implied e1RM|implied e1RM]] is never stored here.

## Repository layer

`src/db/repository.ts` is the single CRUD gate — consistent ids (`crypto.randomUUID`), timestamps, and **cascades so no orphaned references survive**:

| Invariant                                                                    | Function(s)                                                                                                                                                                                         |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Only one plan active at a time                                               | `createPlan`, `setPlanActive` (`repository.ts`) — both deactivate all others in a transaction                                                                                                       |
| Periodization persisted separately from name/description                     | `setPlanPeriodization`, `setPlanMesocycle`, `setPlanWeekOverride` (`repository.ts`) — strip Vue proxies; empty block weeks revert to `periodizationMode: "none"`                                    |
| Deleting a plan removes only _exclusively-owned_ routines                    | `deletePlan` (`repository.ts`) — computes which routines are referenced elsewhere                                                                                                                   |
| Deleting a routine strips its id (and DUP focus) from every plan             | `deleteRoutine` (`repository.ts`) — cleans both `routineIds` and `routineFocuses[id]`                                                                                                               |
| Deleting an exercise strips every routine slot **and** its progression state | `deleteExercise` (`repository.ts`), warned by `countExerciseUsage` (`repository.ts`)                                                                                                                |
| Progression state reads never persist defaults                               | `getProgressionState` / `getProgressionStates` (`repository.ts`) return a fresh blank row (`freshProgressionState`) if none stored; writes go through `putProgressionState` (stamping `updated_at`) |
| Manual c1RM edits and resets                                                 | `setExerciseC1rm` (set or clear to `null`), `resetExerciseC1rm` (−10% via `applyReset`) in `repository.ts`                                                                                          |
| Editing `bodyweightFactor` re-bases c1RM                                     | `updateExercise` (`repository.ts`) shifts the total-load anchor by `bodyweightShiftKg` in a transaction so prescribed added weights stay continuous ([[bodyweight]])                                |
| System measurement types can't be deleted                                    | `deleteMeasurementType` (`measurements.ts`) refuses `isSystem` types; the Bodyweight type feeds the engine (`currentBodyweight` / `bodyweightAt`)                                                   |

## Seeding

`src/db/seed.ts` runs once when the database is empty: a starter exercise library, three routines with clean flat `RoutineExerciseConfig` slots, one active plan in `block` mode with a 6-week `FocusProfile[]` mesocycle (Hypertrophy ×2, Strength ×2, Peaking, Deload), a protected "Bodyweight" measurement type, and a default chart. `devSeed.ts` is a separate dev-only fixture.

## Key functions

| Function                                          | File                     | Note                                            |
| ------------------------------------------------- | ------------------------ | ----------------------------------------------- |
| `setPlanActive`                                   | `src/db/repository.ts`   | Single-active-plan transaction                  |
| `setPlanPeriodization` / `setPlanWeekOverride`    | `src/db/repository.ts`   | Proxy-stripping periodization & week override   |
| `deletePlan` / `deleteRoutine` / `deleteExercise` | `src/db/repository.ts`   | Referential-integrity cascades                  |
| `getProgressionState` / `getProgressionStates`    | `src/db/repository.ts`   | Read-or-default, never persists                 |
| `putProgressionState`                             | `src/db/repository.ts`   | Engine commit write path                        |
| `setExerciseC1rm` / `resetExerciseC1rm`           | `src/db/repository.ts`   | Manual c1RM override, clear, or −10% reset      |
| Migration v13                                     | `src/db/db.ts`           | Engine rework schema upgrade                    |
| `migrate*Record` / `migrateSlotConfig`            | `src/db/migrations.ts`   | Shared Dexie v13 + backup normalization helpers |
| `currentBodyweight` / `bodyweightAt`              | `src/db/measurements.ts` | Engine's bodyweight reads                       |
| `seedDatabase`                                    | `src/db/seed.ts`         | First-run seed, only when empty                 |
