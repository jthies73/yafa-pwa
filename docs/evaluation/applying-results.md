---
title: Applying Workout Results
aliases:
  [
    evaluateWorkout,
    evaluateWorkoutPure,
    commitProgressionProposals,
    ProgressionProposal,
    Recalibration,
    Resets,
    Progression Evaluation,
  ]
tags: [yafa/evaluation, yafa/engine]
area: evaluation
order: 1
updated: 2026-12-14
---

# Applying Workout Results

Post-workout evaluation is a **two-step, user-controlled flow**: after a workout persists, `evaluateWorkout` (`src/engine/service.ts`) runs a pure, read-only evaluation pass and returns `ProgressionProposal[]` without mutating Dexie. The lifter reviews each proposed [[concepts#c1RM|c1RM]] update on `WorkoutSummarySheet.vue`, toggles Accept/Skip per exercise, and only confirmed proposals are committed transactionally by `commitProgressionProposals`.

> User-facing overview: [README — Post-Workout Evaluation & User-Confirmed c1RM Updates](../../README.md)

## Evaluation pipeline

```mermaid
flowchart TD
    WK["completed Workout"] --> ALIGN["align logged sets with routine.exercises<br/>in occurrence order (slot-aligned)"]
    ALIGN --> GATE{"drivesProgression === true<br/>AND lastWorkoutId !== workout.id?"}
    GATE -->|no| SKIP["skip slot"]
    GATE -->|yes| COLD{"c1rm == null?"}
    COLD -->|yes| SEED["seedE1rm (lifted to total load)<br/>→ proposal: 'seed' (checked)"]
    COLD -->|no| CATCH{"|demoE1rm − c1rm| / c1rm > 10%?"}
    CATCH -->|yes| RECAL["c1rm + 70% × (demoE1rm − c1rm)<br/>→ proposal: 'recalibrate' (checked)"]
    CATCH -->|no| DL{"config.isDeload?"}
    DL -->|yes| HOLD1["hold (no proposal)"]
    DL -->|no| RERENDER["re-render ORIGINAL prescription<br/>(at workout.startTime + session bodyweight)"]
    RERENDER --> DET["deterministic check (added space)<br/>straight: all sets vs worst set<br/>topset_backoff: top set only"]
    DET -->|success| PROG["applyIncrement (kg or %)<br/>→ proposal: 'progress' (checked)"]
    DET -->|regression| RESET["applyReset (−10%)<br/>→ proposal: 'reset_recommended' (unchecked)"]
    DET -->|otherwise| HOLD2["hold (no proposal)"]
    SEED --> MERGE["merge duplicate slots by precedence:<br/>seed > recalibrate > progress > reset_recommended"]
    RECAL --> MERGE
    PROG --> MERGE
    RESET --> MERGE
    MERGE --> SHEET["WorkoutSummarySheet.vue<br/>user toggles Accept / Skip"]
    SHEET -->|"Save & Done"| COMMIT["commitProgressionProposals<br/>(one Dexie tx, stamps lastWorkoutId)"]
    SHEET -->|"Dismiss"| NOOP["c1RM unchanged"]
```

Three core guarantees:

- **Zero silent writes.** `evaluateWorkout` / `evaluateWorkoutPure` never write to `progressionStates`. Dismissing the summary sheet (or skipping all toggles) leaves every `c1RM` untouched.
- **Evaluate against the original prescription.** `evaluateWorkoutPure` re-renders each slot's baseline using the Focus Profile active at `workout.startTime` (not "now") and the workout-time bodyweight (`bodyweightAt(workout.startTime)`). Mid-session [[concepts#Green dot|green-dot]] adjustments cannot disguise a miss, and late evaluation always reproduces the exact same result.
- **Added space for deterministic comparison; total-load space for e1RM math.** Cold-start seeding (`seedE1rm`) and catch-up (`demonstratedE1rmForCatchUp`) lift logged sets into total-load space (`liftSets` with `bodyweightOffsetKg`). Deterministic prescribed-vs-actual weight comparisons (`weightMatches`) run in **added space** on both sides so the bodyweight offset cancels cleanly ([[bodyweight]]).

## Proposal types & defaults

`ProgressionProposal` (`src/engine/evaluation.ts`): `{ exerciseId, exerciseName, reason, currentC1rm, proposedC1rm, delta, defaultAccepted }`.

| `reason`            | Summary badge            | Proposed `c1RM`                                | `defaultAccepted` | When it triggers                                                             |
| ------------------- | ------------------------ | ---------------------------------------------- | ----------------- | ---------------------------------------------------------------------------- |
| `seed`              | `Calibrated`             | `seedE1rm` (best qualifying, else usable)      | `true` (ON)       | Cold start (`c1rm == null`) with at least one usable set                     |
| `recalibrate`       | `Recalibrated`           | `c1rm + 0.70 × (demoE1rm − c1rm)`              | `true` (ON)       | Corroborated `demoE1rm` diverges from `c1rm` by `> ±CATCHUP_THRESHOLD` (10%) |
| `progress`          | `Progressed`             | `applyIncrement` (flat kg or % of `c1rm`)      | `true` (ON)       | Deterministic success on a non-deload session within ±10%                    |
| `reset_recommended` | `Missed Target — Reset?` | `applyReset` (`c1rm × (1 − RESET_DROP)`, −10%) | `false` (OFF)     | Deterministic regression on a non-deload session within ±10%                 |

Why `reset_recommended` defaults to **OFF**: there are no hidden regression streaks or two-phase pending resets. A single fatigued session never silently drops `c1RM`, while giving the lifter a one-tap opt-in −10% reset right on the summary sheet whenever they feel genuinely stalled.

## Deterministic evaluation rules

Evaluated in `evaluateSlot` (`src/engine/evaluation.ts`) whenever `c1rm != null`, catch-up did not fire, and `config.isDeload === false`. "At prescribed weight" is delegated to `weightMatches` (`src/engine/comparison.ts`, ±`PRESCRIBED_WEIGHT_TOLERANCE_KG`, currently `2.5 kg`). Working sets are sliced to the prescribed set count (`sorted.slice(0, prescription.sets.length)`).

### `straight` sets

- **Success (`progress`)**: every prescribed set was performed (`working.length >= prescription.sets.length`), and every set is at prescribed weight (±2.5 kg), `actualReps >= targetReps`, and `actualRpe != null && actualRpe <= targetRpe`.
- **Regression (`reset_recommended`)**: the **worst set** (`worstSet`: highest RPE, tie-broken by fewest reps) has a logged RPE, is at prescribed weight (±2.5 kg), and either missed reps (`actualReps < targetReps`) or overshot RPE (`actualRpe > targetRpe`).
- **Hold (no proposal)**: missing RPE, off-prescription weight, or incomplete sets without a qualifying miss.

### `topset_backoff`

- Only the **top set** (first logged set by timestamp) judges success or regression, using the exact same weight (±2.5 kg), reps, and RPE criteria above.
- Back-off sets never block progression and never trigger resets.

### Deload weeks

- When `config.isDeload === true` (a `periodized: true` slot in a deload week), evaluation returns `null` after the cold-start and catch-up checks — deload sessions never propose increments or regression resets, while still allowing `seed` on cold start or `recalibrate` if a >±10% qualifying lift is logged.
- Non-periodized slots (`periodized: false`) have `isDeload: false` and evaluate normally (Option A strict opt-out; see [[mesocycles#Applying a Focus Profile to a slot|mesocycles]]).

## Catch-up

Mechanics home for [[concepts#Catch-up|catch-up]] and [[concepts#Demonstrated e1RM|demonstrated e1RM]]. Because `c1RM` normally moves by one increment per win, it can drift far from true capacity after a layoff, a peak, or a mis-seeded anchor. Catch-up proposes closing the gap in one move:

1. **Demonstrated e1RM** — `demonstratedE1rmForCatchUp` (`src/engine/evaluation.ts`):
   - For `topset_backoff`: if the top set is a [[concepts#Qualifying set|qualifying set]], its implied e1RM is used directly.
   - Otherwise: all qualifying sets' implied e1RMs are passed to `corroboratedE1rm(sessionE1rms, anchor)` (`src/engine/state.ts`), which delegates to `representativeByDistance` — using a lone qualifying set directly, or with two or more dropping the single furthest-from-anchor observation as a possible fluke and picking the next-furthest.
2. **Close the gap** — `catchUpC1rm(c1rm, estimate)` (`src/engine/state.ts`):
   - If `|estimate − c1rm| / c1rm <= CATCHUP_THRESHOLD` (currently `10%`), returns `c1rm` unchanged.
   - Otherwise returns `c1rm + (estimate − c1rm) × CATCHUP_CLOSE_FRACTION` (currently `70%` of the gap), kept **unrounded**.

When catch-up fires it takes precedence over deterministic rules and deload suppression, producing a `recalibrate` proposal.

## Duplicate slots & precedence

When a routine contains multiple `drivesProgression: true` slots for the same `exerciseId`, `evaluateWorkoutPure` evaluates each slot against its own occurrence-aligned logged sets and prescription, then emits **at most one proposal per unique `exerciseId`** using strict precedence:

`seed` (4) > `recalibrate` (3) > `progress` (2) > `reset_recommended` (1)

On a tie between two `seed` proposals, the higher `proposedC1rm` wins.

## Transactional commit & manual control

- **Summary confirmation**: `WorkoutSummarySheet.vue` passes `proposals` and per-exercise `acceptedMap` (initialized from each proposal's `defaultAccepted`) to `CalibrationSummary.vue`. Clicking **Save & Done** calls `confirmProposals(accepted)` → `commitProgressionProposals(workoutId, accepted)` (`src/engine/service.ts`).
- **Idempotency**: inside a single `db.progressionStates` read-write transaction, `applyProposalToState(current, proposedC1rm, workoutId, now)` (`src/engine/state.ts`) is a no-op if `current.lastWorkoutId === workoutId`. Passing an empty accepted list is a clean no-op.
- **Manual `c1RM` control**: `ExerciseC1rmCard.vue` (rendered on `ExerciseDetailsPage.vue`, and inline in `WorkoutPreviewSheet.vue`) lets the lifter directly edit `c1RM` (`setExerciseC1rm`), apply a one-tap **Reset −10%** (`resetExerciseC1rm`), or clear `c1RM` back to cold start (`setExerciseC1rm(id, null)`) at any time.

## Key functions

| Function                                | File                       | Note                                                     |
| --------------------------------------- | -------------------------- | -------------------------------------------------------- |
| `evaluateWorkout`                       | `src/engine/service.ts`    | Read-only Dexie entrypoint → `ProgressionProposal[]`     |
| `commitProgressionProposals`            | `src/engine/service.ts`    | Transactional, idempotent commit of accepted proposals   |
| `evaluateWorkoutPure` / `evaluateSlot`  | `src/engine/evaluation.ts` | Pure slot-aligned evaluation & duplicate-slot precedence |
| `applyIncrement` / `applyReset`         | `src/engine/state.ts`      | Flat kg / compounding % bump; −10% (`RESET_DROP`)        |
| `applyProposalToState`                  | `src/engine/state.ts`      | Idempotent `lastWorkoutId`-guarded state transition      |
| `corroboratedE1rm` / `catchUpC1rm`      | `src/engine/state.ts`      | Anti-fluke corroboration; ±10% gate, 70% close           |
| `weightMatches`                         | `src/engine/comparison.ts` | ±2.5 kg (`PRESCRIBED_WEIGHT_TOLERANCE_KG`) single source |
| `seedE1rm`                              | `src/engine/matrix.ts`     | Shared cold-start seeding gate (qualifying, else usable) |
| `setExerciseC1rm` / `resetExerciseC1rm` | `src/db/repository.ts`     | Manual `c1RM` edit, clear, and −10% reset                |

The integration test `src/engine/__tests__/loop.spec.ts` exercises this entire chain (cold start → seed → progress → recalibrate → opt-in reset → deload → DUP → bodyweight) without Dexie and is the executable specification of the rules above.
