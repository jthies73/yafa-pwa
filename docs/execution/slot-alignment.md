---
title: Slot Alignment
aliases: [Slot Alignment, Duplicate Slots]
tags: [yafa/execution, yafa/engine]
area: execution
order: 2
updated: 2026-12-14
---

# Slot Alignment

Prescriptions, tracker cards, snapshots, and post-workout evaluation all preserve **positional slot alignment** — they are arrays indexed by routine slot position rather than maps keyed by `exerciseId` ([[concepts#Slot alignment|slot alignment]]).

## Why slots, not exercise ids

A routine (`Routine.exercises: RoutineExercise[]`) can contain the **same exercise more than once** with completely different slot configurations. For example:

- Slot 0: Barbell Bench Press — `topset_backoff`, 3 @ RPE 8.5 + 3×5 @ −10%, `drivesProgression: true`, `periodized: true`
- Slot 3: Barbell Bench Press — `straight`, 3×10 @ RPE 7, `drivesProgression: false`, `periodized: false`

Collapsing slots by `exerciseId` would merge distinct set structures, overwrite targets, corrupt tracker cards, and evaluate logged sets against the wrong prescription. Keeping every stage slot-aligned is a core structural invariant across the codebase.

## How each stage preserves slot alignment

| Stage        | Anchor                                             | Invariant                                                                                                                                                                                                                                                                                                        |
| ------------ | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Prescription | `prescribeWorkout` (`src/engine/service.ts`)       | Returns `(ExercisePrescription                                                                                                                                                                                                                                                                                   | null)[]`matching`routine.exercises` 1:1 by index (`null` only when an exercise record is missing). |
| Active state | `useActiveWorkout` (`useActiveWorkout.ts`)         | Stores `prescriptions` as a slot-aligned array; `buildPlannedCounts` sums planned working sets across duplicate slots for adherence scoring.                                                                                                                                                                     |
| Tracker      | `useWorkoutTracker` (`useWorkoutTracker.ts`)       | Builds one `ExerciseCard` per routine slot (preserving order and distinct per-slot targets/back-offs/green-dot proposals).                                                                                                                                                                                       |
| Snapshot     | `WorkoutSessionSnapshot` (`workoutPersistence.ts`) | Serializes `prescriptions` as a slot-aligned array alongside `cards` so resuming after reload restores every slot intact.                                                                                                                                                                                        |
| Evaluation   | `evaluateWorkoutPure` (`src/engine/evaluation.ts`) | Queues non-empty `workout.exercises` entries by `exerciseId` in occurrence order so each `routine.exercises` slot evaluates against its own logged sets, then merges multiple `drivesProgression: true` proposals for the same `exerciseId` by precedence (`seed > recalibrate > progress > reset_recommended`). |

## Not to be confused with analytics grouping

Read-only analytics (`src/analytics/summary.ts` and `src/analytics/compute.ts`) intentionally merge sets across duplicate slots within a workout when computing per-exercise volume PRs, peak e1RM PRs, adherence set counts, and chart series — because analytics asks "how much total work did I do on this movement?" rather than "how should slot #2 be prescribed or judged?".
