---
title: Prescription Pipeline
aliases: [prescribeWorkout, previewWorkout, Prescription, prescribeExercise]
tags: [yafa/execution, yafa/engine]
area: execution
order: 1
updated: 2026-12-14
---

# Prescription Pipeline

How a routine becomes concrete sets with weights. The engine's design rule: **`src/engine/service.ts` is the only engine file that touches Dexie** — everything it orchestrates (`periodization.ts`, `prescription.ts`, `evaluation.ts`, `state.ts`, `matrix.ts`, `bodyweight.ts`) is pure and injectable, so preview, workout start, and evaluation run the exact same deterministic math.

> User-facing overview: [README — Per-Session Prescription & Live Back-Offs](../../README.md)

## Four service entrypoints

| Entrypoint                   | File                    | When                           | Side effects                                                                    |
| ---------------------------- | ----------------------- | ------------------------------ | ------------------------------------------------------------------------------- |
| `previewWorkout`             | `src/engine/service.ts` | Preview sheet, before starting | **None** — pure read                                                            |
| `prescribeWorkout`           | `src/engine/service.ts` | Workout start                  | **None** — pure read; zero DB writes at start                                   |
| `evaluateWorkout`            | `src/engine/service.ts` | After finishing                | **None** — pure read returning `ProgressionProposal[]` ([[applying-results]])   |
| `commitProgressionProposals` | `src/engine/service.ts` | User confirms on summary sheet | Sole write path — commits only user-accepted proposals in one Dexie transaction |

Because two-phase pending resets were removed, `previewWorkout` and `prescribeWorkout` run the **exact same read-only pipeline** — what you preview is guaranteed to be what starts.

`prescribeWorkout` returns a **slot-aligned** array (`(ExercisePrescription | null)[]`, one entry per routine slot, `null` for unresolvable exercises). Consumers must never collapse it into a per-exercise-id map — see [[slot-alignment]].

## Shared assembly

Both `previewWorkout` and `prescribeWorkout` run the same per-slot assembly:

```mermaid
sequenceDiagram
    participant UI as UI (WorkoutPreviewSheet / useActiveWorkout)
    participant SVC as service.ts
    participant REPO as repository / Dexie
    participant PURE as pure engine modules

    UI->>SVC: previewWorkout / prescribeWorkout (routineId, at)
    SVC->>REPO: load routine, exercises, owning plan, currentBodyweight
    SVC->>PURE: resolveFocusProfile(plan, routine.id, at)
    SVC->>REPO: getProgressionStates(slotIds) (bulk read)
    loop for each routine slot (slot-aligned)
        SVC->>PURE: applyFocusProfile(slot.config, profile)
        SVC->>PURE: bodyweightOffsetKg(factor, bodyweight)
        SVC->>PURE: resolveRpeMatrix(exercise.id)
        SVC->>PURE: prescribeExercise(effective, c1rm, matrix, offset)
    end
    SVC-->>UI: slot-aligned prescriptions / WorkoutPreview
```

Stage order: config normalization (`normalizeSlotConfig`) → Focus Profile application (`applyFocusProfile`, [[mesocycles]]) → bodyweight offset (`bodyweightOffsetKg`, [[bodyweight]]) → set rendering (`prescribeExercise`). Both entrypoints fetch `currentBodyweight()` once and pass each exercise's [[concepts#Bodyweight offset|bodyweight offset]] into rendering.

`previewWorkout` additionally packages display data into `WorkoutPreview`:

- `periodization`: `PeriodizationPosition | null` (mode, active `FocusProfile`, week index/count, `isDeload`, `workoutsThisWeek`, `weekProgress`).
- `bodyweightKg`: captured current bodyweight (or `null`).
- `exercises: ExercisePreview[]`: each slot's raw config, `effectiveConfig`, `c1rm`, `prescription`, `bodyweightFactor`, `bodyweightOffsetKg`, and `bodyweightMissing` hint.

## Per-exercise prescription

`prescribeExercise(input)` (`src/engine/prescription.ts`) is pure and stateless:

```mermaid
flowchart TD
    INPUT["PrescriptionInput<br/>(effectiveConfig, c1rm, matrix, bwOffset)"] --> LOAD["load(reps, rpe):<br/>roundToLoadable(weightFromE1rm(c1rm, reps, rpe) − bwOffset)"]
    LOAD --> DISPATCH{setStructure}
    DISPATCH -->|straight| STRAIGHT["targetSets rows<br/>reps @ targetRpe, role: 'straight'"]
    DISPATCH -->|topset_backoff| TOP["Row 1: targetReps @ targetRpe, role: 'top'<br/>Rows 2..N: explicit backOffReps, rpe: null,<br/>provisional: true, weight via deriveBackoffWeight"]
    STRAIGHT --> OUT["ExercisePrescription"]
    TOP --> OUT
    INPUT -.->|"c1rm == null"| COLD["cold start:<br/>weight: null on every set"]
    COLD --> OUT
```

### Single `targetRpe`

There is no separate `rpeCeiling` knob: `effectiveConfig.targetRpe` both computes the prescribed load via `weightFromE1rm(matrix, c1rm, reps, rpe)` and serves as the evaluation criterion after the workout.

### Bodyweight offset

For exercises with a `bodyweightFactor`, `c1rm` lives in **total-load space**, so `load()` subtracts `bodyweightOffsetKg` **before** calling `roundToLoadable` — the displayed added weight lands on the 0.1 kg grid and may be negative (assistance). Offset 0 is a strict identity. Full model: [[bodyweight]].

### Top set + back-off provisional prescription

- Row 1 (`role: "top"`): prescribed at `(targetReps, targetRpe)` from `c1rm`.
- Rows `2..N` (`role: "backoff"`):
  - `reps`: explicit `config.backOffReps` (never matrix-derived).
  - `rpe`: `null` (back-offs have no target RPE and do not receive green-dot adjustments).
  - `weight`: computed via `deriveBackoffWeight(topWeight, percentageDrop, offsetKg)` = `roundToLoadable((topWeight + offsetKg) × (1 − percentageDrop / 100) − offsetKg)` (or `null` on cold start).
  - `provisional: true` and `backoffFraction: 1 − percentageDrop / 100`.
- Before the top set is logged, the tracker renders these weights with provisional styling. The moment the user completes (or edits) the top set, `syncBackoffsFromTopSet` replaces incomplete back-off weights using `deriveBackoffWeightFromFraction` with the **actual logged top-set weight** and clears `provisional` ([[workout-tracking#Live back-off derivation & cold-start governor|workout-tracking]]). Sharing `deriveBackoffWeight` / `deriveBackoffWeightFromFraction` guarantees initial preview and live derivation never disagree.

### Cold start

When `c1rm` is `null` ([[concepts#Cold start|cold start]]), every prescribed set renders with `weight: null` — free-entry rows. During the session, Set 1 governs remaining sets in the tracker, and finishing proposes a `seed` on the summary sheet ([[applying-results]]).

## Output types

- `PrescribedSet` (`src/engine/prescription.ts`): `{ reps, rpe: number | null, weight: number | null, role: "straight" | "top" | "backoff", provisional?: boolean, backoffFraction?: number }`.
- `ExercisePrescription` (`src/engine/prescription.ts`): `{ exerciseId, setStructure, sets, c1rm, isDeload }`.
- `ExercisePreview` / `WorkoutPreview` / `PeriodizationPosition` (`src/engine/service.ts`): preview display shapes consumed by `WorkoutPreviewSheet.vue` (which also lets lifters adjust or reset `c1RM` inline and immediately re-preview).

## Key functions

| Function                                                  | File                         | Note                                              |
| --------------------------------------------------------- | ---------------------------- | ------------------------------------------------- |
| `previewWorkout`                                          | `src/engine/service.ts`      | Read-only preview with periodization & bodyweight |
| `prescribeWorkout`                                        | `src/engine/service.ts`      | Read-only slot-aligned prescriptions at start     |
| `prescribeExercise`                                       | `src/engine/prescription.ts` | Pure per-slot rendering                           |
| `deriveBackoffWeight` / `deriveBackoffWeightFromFraction` | `src/engine/prescription.ts` | Total-load `% drop` formula (provisional & live)  |
| `periodizationPosition`                                   | `src/engine/service.ts`      | Active mode/week/focus/deload summary for preview |
