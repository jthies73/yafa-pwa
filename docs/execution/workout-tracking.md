---
title: Workout Tracking
aliases:
  [
    Active Workout,
    Green Dot,
    Represcription,
    Tracker,
    useActiveWorkout,
    useWorkoutTracker,
    Live Back-Offs,
  ]
tags: [yafa/execution, yafa/ui]
area: execution
order: 3
updated: 2026-12-14
---

# Workout Tracking

The running-workout machinery: how a session starts, how sets are logged, how top sets drive live back-off weights, how the [[concepts#Green dot|green dot]] re-prescribes straight sets mid-session, how the session survives an app kill, and the exact two-step confirmation sequence when it finishes.

## Session state machine

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> active: startWorkout → prescribeWorkout (read-only)
    active --> minimized: drag to dock
    minimized --> active: maximize
    active --> finishing: Finish (confirms if pending sets)
    finishing --> summary: buildSummary → persist workout → evaluateWorkout
    summary --> idle: confirmProposals (commits accepted) or closeSummary (skips all)
    active --> idle: discardWorkout
    active --> killed: app closed / crashed
    killed --> active: restoreActiveWorkout (from snapshot)
```

## The two composables

Both are module-level singletons so every component shares one source of truth:

|              | `useActiveWorkout` (`src/composables/useActiveWorkout.ts`)                                                                                                                         | `useWorkoutTracker` (`src/composables/useWorkoutTracker.ts`)                                                                                                  |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owns         | Session identity: `Workout`, routine, exercises map, slot-aligned prescriptions, planned counts, summary, `proposals`, `finishedWorkoutId`, calculator sets, minimized/sheet flags | Editing state: per-slot `ExerciseCard`s of `SetEntry` rows, completion, live back-off sync, cold-start governor, green-dot proposals, drag-reorder, snapshots |
| Engine calls | `prescribeWorkout` (start), `evaluateWorkout` (finish), `commitProgressionProposals` (on confirm)                                                                                  | `deriveBackoffWeightFromFraction`, `proposeSetAdjustment`, `resolveRpeMatrix`                                                                                 |
| Key exports  | `startWorkout`, `finishWorkout`, `confirmProposals`, `closeSummary`, `restoreActiveWorkout`, `discardWorkout`, `logCalculatorSet`                                                  | `rebuildOrRestore`, `completeSet`, `toggleSet`, `syncBackoffsFromTopSet`, `proposalFor`, `applyProposal`                                                      |

**Start**: `startWorkout(routineId?)` loads the routine + exercises, captures `currentBodyweight()` **once per session** (prescriptions were rendered against it, so all in-session [[concepts#Bodyweight offset|offset]] math reuses it — see [[bodyweight]]), calls read-only `prescribeWorkout` ([[prescription-pipeline]]) for slot-aligned prescriptions, computes `plannedCounts` via `buildPlannedCounts` (using live prescribed set counts so deload scaling is reflected in adherence), creates an empty `Workout`, and opens the sheet. A prescription failure is swallowed — a workout can always start. The tracker builds one card per slot via `prescribedSetEntry`.

**UI shell**: `WorkoutBottomSheet.vue` — a minimizable `AppBottomSheet` with live duration and a rest stopwatch that resets on each completed set, paging between `WorkoutTrackerPanel` and `WorkoutCalculatorPanel`. Set rows (`WorkoutSetRow.vue`) keep weights in kg internally and validate on complete (`setValid`); any finite added weight is valid — `0` (plain bodyweight) and negatives (assistance) included.

## Live back-off derivation & cold-start governor

Two automatic, non-modal in-session derivation rules keep targets synchronized as you lift:

1. **Top-set → back-off live derivation** — `syncBackoffsFromTopSet(card, offsetKg)` (`useWorkoutTracker.ts`):
   - Before the top set (`role: "top"`) is completed, back-off rows (`role: "backoff"`) show provisional weights (`provisional: true`, visually distinguished in `WorkoutSetRow.vue`, or empty on cold start).
   - The moment the user completes the top set with `actualTopWeight`, every still-incomplete back-off row automatically recalculates to `deriveBackoffWeightFromFraction(actualTopWeight, backoffFraction, offsetKg)` (applying `percentageDrop` in **total-load space**) and clears `provisional: false`.
   - Editing or re-completing the top set recalculates incomplete back-off rows; **already-completed back-off rows are never overwritten**.
   - Uncompleting the top set restores incomplete back-off rows to their provisional target (or blank on cold start).
2. **Cold-start governor (straight sets)** — `fillColdStartFromGovernor(card)` (`useWorkoutTracker.ts`):
   - Automatic (no confirm): on a [[concepts#Cold start|cold-start]] straight-set card (`target.weight == null`), completing Set 1 with valid weight, reps, and RPE computes its implied e1RM (`proposeSetAdjustment`) and fills the remaining empty pending rows. Non-destructive and idempotent.
   - On a cold-start `topset_backoff` card, completing the top set immediately populates back-off weights via `syncBackoffsFromTopSet` above.

## Green dot represcription

Mechanics home for [[concepts#Green dot|green dot]]. Built on `proposeSetAdjustment` (`src/engine/adjustment.ts`) — which derives a demonstrated e1RM from a completed set (`impliedE1rm`, in total-load space when a [[concepts#Bodyweight offset|bodyweight offset]] applies), re-renders the next pending straight set's weight for its `(reps, targetRpe)`, and returns `null` when the change is within the ±`PRESCRIBED_WEIGHT_TOLERANCE_KG` (2.5 kg) `weightMatches` band or when `target.rpe == null` (so back-off sets are never touched and never compete with `syncBackoffsFromTopSet`):

1. **Proposal surfacing** — `proposalFor` (`useWorkoutTracker.ts`): for a pending, prescription-backed straight set whose immediately preceding completed set has valid reps/weight/RPE, compute a proposal. The set's index badge becomes a clickable green dot; `ReprescriptionPopover.vue` shows Load `old → new`.
2. **Apply with cascade** — `applyProposal` (`useWorkoutTracker.ts`): user-confirmed; updates the set's target and cascades through remaining pending straight sets **of that card only**.

Guardrail: adjustments are **today-only** and never touch [[concepts#c1RM|c1RM]]. Post-workout evaluation always re-renders the original prescription from `c1RM` so a mid-session drop can never mask a miss ([[applying-results]]).

## Snapshot persistence

An in-progress workout survives app death via a localStorage snapshot (`src/composables/workoutPersistence.ts`): key `yafa:activeWorkout`, versioned (`SNAPSHOT_VERSION` currently `4` — bumped for the reworked prescription and provisional back-off shapes). The snapshot embeds everything needed to resume without re-running the engine: workout, routine, exercises map, **slot-aligned** prescriptions, planned counts, calculator sets, cards, session bodyweight, and UI state.

Write path: the tracker debounces `persist()` at 400 ms on any card change and flushes synchronously on `visibilitychange`/`pagehide`. Read path: `restoreActiveWorkout` (`useActiveWorkout.ts`) runs in `main.ts` _before_ the app mounts, rehydrates all refs, and hands the tracker its cards through a one-shot `takePendingRestore`. The snapshot is device-only — deliberately excluded from backups ([[backup-restore#What travels in a backup|backup-restore]]) — and cleared on finish/discard.

## Finish & confirmation ordering

`finishWorkout` and `confirmProposals` (`useActiveWorkout.ts`) execute a two-step finish flow:

```mermaid
sequenceDiagram
    participant UAW as useActiveWorkout
    participant AN as analytics
    participant DB as Dexie
    participant ENG as engine service
    participant UI as WorkoutSummarySheet

    UAW->>UAW: merge calculator sets, set endTime,<br/>drop untouched exercises
    UAW->>AN: buildWorkoutSummary (BEFORE persist)
    Note over UAW,AN: PR history must exclude this session
    UAW->>DB: db.workouts.add(completed)
    UAW->>ENG: evaluateWorkout(completed) → ProgressionProposal[] (read-only)
    UAW->>UAW: reset() then open summary with proposals
    UI->>UAW: user clicks "Save & Done" → confirmProposals(accepted)
    UAW->>ENG: commitProgressionProposals(workoutId, accepted)
    Note over UI,UAW: Dismissing sheet calls closeSummary()<br/>and leaves all c1RMs untouched
```

Building the summary **before** persisting ensures `detectPrs` compares only against prior history and never sees the current session. Calling read-only `evaluateWorkout` **after** persisting produces `ProgressionProposal[]` without mutating any `c1RM`; only clicking **Save & Done** on `WorkoutSummarySheet.vue` calls `confirmProposals` → `commitProgressionProposals` for the checked rows ([[applying-results]]).

## Calculator panel

`WorkoutCalculatorPanel.vue` is a routine-agnostic tool inside the running workout: solve any of weight/reps/RPE from the other two (`solveWeight`/`solveReps`/`solveRpe`, `src/engine/calculator.ts` — using `resolveRpeMatrix`, so results match engine prescriptions) anchored on `liveEffectiveE1rm` (`src/engine/state.ts` — the mid-session mirror of cold-start seeding and ±10% catch-up). For bodyweight exercises the solvers run in total-load space and results convert back to added weight ([[bodyweight]]); the numeric keypad's **±** key enters assistance weights. Sets logged here are kept separate (`calculatorSets`) and merged into the workout only at finish.

## Key functions

| Function                            | File                                    | Note                                             |
| ----------------------------------- | --------------------------------------- | ------------------------------------------------ |
| `startWorkout`                      | `src/composables/useActiveWorkout.ts`   | Load → read-only prescribe → open sheet          |
| `finishWorkout`                     | `src/composables/useActiveWorkout.ts`   | Summary → persist → read-only evaluate → sheet   |
| `confirmProposals` / `closeSummary` | `src/composables/useActiveWorkout.ts`   | Commits accepted proposals or dismisses cleanly  |
| `restoreActiveWorkout`              | `src/composables/useActiveWorkout.ts`   | Pre-mount snapshot rehydration                   |
| `syncBackoffsFromTopSet`            | `src/composables/useWorkoutTracker.ts`  | Live top-set → back-off derivation & provisional |
| `fillColdStartFromGovernor`         | `src/composables/useWorkoutTracker.ts`  | Auto cold-start fill for straight sets           |
| `proposeSetAdjustment`              | `src/engine/adjustment.ts`              | Pure straight-set proposal; never touches c1RM   |
| `proposalFor` / `applyProposal`     | `src/composables/useWorkoutTracker.ts`  | Green-dot surfacing + card-only cascade          |
| `read/write/clearWorkoutSnapshot`   | `src/composables/workoutPersistence.ts` | Versioned (`v4`) localStorage snapshot           |
| `liveEffectiveE1rm`                 | `src/engine/state.ts`                   | Calculator's live anchor estimate                |
