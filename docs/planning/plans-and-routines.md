---
title: Plans & Routines
aliases: [Plans, Routines, Exercise Config, RoutineExerciseConfig]
tags: [yafa/planning]
area: planning
order: 1
updated: 2026-12-14
---

# Plans & Routines

The planning hierarchy is **Plan → Routine → exercise slot → slot config**. A `Plan` owns an ordered list of routine ids and a periodization configuration (`none` | `block` | `dup`); a `Routine` owns an ordered list of exercise slots; each slot optionally embeds a flat `RoutineExerciseConfig` — the contract the engine reads. Entity shapes and referential-integrity cascades are covered in [[data-model]]; this doc covers how a stored config becomes the _effective_ config, and which planning-UI details matter.

## Config resolution

Where the numbers a prescription uses actually come from:

```mermaid
flowchart LR
    STORED["stored RoutineExerciseConfig<br/>(embedded in routine slot)"] --> NORM["normalizeSlotConfig<br/>(backfill defaults)"]
    NORM --> PER["applyFocusProfile<br/>(if plan periodized & slot.periodized)"]
    PER --> EFF["EffectiveSlotConfig"]
    EFF --> PRESC["prescribeExercise"]
```

1. **Stored config** — flat `RoutineExerciseConfig` (`src/db/types.ts`): `setStructure`, `targetSets`, `targetReps`, `targetRpe`, optional top-set fields (`backOffSets`, `backOffReps`, `percentageDrop`), `weightIncrement`, `incrementUnit`, `drivesProgression`, and `periodized`.
2. **Normalization** — `normalizeSlotConfig` (`src/config/progression.ts`) merges `DEFAULT_SLOT_CONFIG` / `DEFAULT_TOPSET_EXTRAS` with the saved config at **every read boundary** (config sheet, preview, periodization engine). Details in [[progression-models#Defaults and normalization|progression-models]].
3. **Periodization** — `resolveFocusProfile` locates the active [[concepts#Focus Profile|Focus Profile]] for the plan + routine + timestamp, and `applyFocusProfile` applies it when `slot.periodized === true` (leaving `periodized === false` slots untouched). Details in [[mesocycles]].
4. The resulting `EffectiveSlotConfig` feeds the [[prescription-pipeline]].

## Exercise order & duplicate slots

The drag-to-reorder in `RoutineDetailsPage.vue` (via `useSortableList`, persisted by `persistExercises`) defines the order cards appear in the workout preview and active tracker.

Duplicate slots of the same exercise in one routine are allowed and remain **distinct ordered slots** throughout prescription, live tracking, snapshots, and evaluation ([[concepts#Slot alignment|slot alignment]]). For example, a routine can include Heavy Bench (`topset_backoff`, `drivesProgression: true`) followed later by Pause Bench or Light Bench (`straight`, `drivesProgression: false`, `periodized: false`). See [[slot-alignment]].

## Invariants

- **Single active plan** — activating a plan deactivates all others (`setPlanActive`, transaction-guarded; see [[data-model#Repository layer|data-model]]).
- **Cascade integrity** — deleting plans/routines/exercises never leaves dangling references (`deleteRoutine` also cleans DUP `routineFocuses[id]`; see [[data-model#Repository layer|data-model]]).
- **Periodization is plan-scoped** — a routine is periodized when its owning plan (active plan wins) has `periodizationMode !== "none"`. `RoutineDetailsPage.vue` computes `periodizationEnabled` this way and passes it down to gate the **Follow Plan Periodization** (`periodized`) toggle and active Focus Profile preview in `ExerciseConfigSheet.vue`.
- **Periodization edits are isolated** — `MesocycleSheet.vue` edits a local clone of mode, weeks/routine focuses, deload interval, and week override, persisting via `setPlanPeriodization` and `setPlanWeekOverride` separately from plan name/description updates.

## Planning UI

(Full component map: [[index#UI surface map|index]].)

- **`PlanDetailsPage.vue`** — plan hub: activate (`setPlanActive`), edit, delete, create routines into the plan (`createRoutine(input, planId)`), open `MesocycleSheet.vue`, and render the periodization summary (Block focus breakdown + chart, or DUP per-routine focus pills and deload cadence).
- **`RoutineDetailsPage.vue`** — slot list with drag-reorder, add/edit/remove exercises, badges for set structure, progression opt-out, and fixed (non-periodized) slots, and the entry point to per-slot config.
- **`ExerciseConfigSheet.vue`** — the slot config editor: segmented `SetStructure` picker (`Straight Sets` / `Top Set + Back-Off`), target sets/reps/RPE (plus `backOffSets`, explicit `backOffReps`, and `percentageDrop` for top-set slots), `WeightIncrementField.vue` (kg or % of `c1RM`), the `drivesProgression` and `periodized` toggles, a live `ProgressionPreviewCard.vue`, and the exercise's global notes. Field semantics live in [[progression-models]].
- Config saves replace the slot's embedded `RoutineExerciseConfig`; exercise notes save separately (`updateExerciseNotes`) since they belong to the `Exercise`, not the slot.

## Key functions

| Function                                           | File                                    | Note                                            |
| -------------------------------------------------- | --------------------------------------- | ----------------------------------------------- |
| `normalizeSlotConfig`                              | `src/config/progression.ts`             | Read-time backfill — see [[progression-models]] |
| `setPlanActive`                                    | `src/db/repository.ts`                  | Single-active invariant                         |
| `setPlanPeriodization` / `setPlanWeekOverride`     | `src/db/repository.ts`                  | Persists None / Block / DUP & week override     |
| `createRoutine`                                    | `src/db/repository.ts`                  | Optionally appends to a plan's `routineIds`     |
| `handleSaveConfig` / `persistExercises` (internal) | `src/components/RoutineDetailsPage.vue` | Slot insert/replace + ordered persistence       |
