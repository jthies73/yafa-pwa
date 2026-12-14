---
title: Concepts & Glossary
aliases: [Glossary, Concepts, Terminology]
tags: [yafa/concepts]
area: shared
order: 1
updated: 2026-12-14
---

# Concepts & Glossary

Canonical definitions for the terms used across this documentation set. **Definitions live here; mechanics live in the linked home docs.** Every other doc links a term here on first mention and never redefines it.

> User-facing overview of the underlying philosophy: [README — Core Philosophy](../README.md)

## Adherence

A 0–100 integer score measuring the share of prescribed working sets completed in a session: `round(min(completedPrescribedSets, totalPrescribedSets) / totalPrescribedSets × 100)` (omitted as `null` when a session has zero prescribed sets). Extra sets neither penalize nor push the score above 100%, and weight, rep, or RPE deviations do not affect it. Adherence is **analytics-only**: it colors the post-workout summary gauge but never feeds progression decisions. Anchor: `computeAdherence` in `src/analytics/summary.ts`.
Mechanics: [[analytics#Workout summary, adherence and PRs|analytics]]

## Bodyweight offset

The bridge between the two weight spaces of a bodyweight exercise: `total load = added weight + offset`, where `offset = bodyweightFactor × bodyweight`. Stored set weights are always the **added** weight (0 = plain bodyweight, negative = assistance); [[#c1RM|c1RM]] and e1RMs live in **total-load** space. Offset 0 is a strict identity, so factor-0 exercises take the exact factor-0 code path. Anchor: `src/engine/bodyweight.ts`.
Mechanics: [[bodyweight]]

## c1RM

The **calculative 1RM** — the single persistent planning anchor for one exercise. Every prescribed weight is `c1rm × matrixPct(reps, rpe)`, minus any [[#Bodyweight offset|bodyweight offset]]. It moves only when the lifter **confirms** a [[#Progression proposal|progression proposal]] on the workout summary sheet (seed, progress, recalibrate, or opt-in −10% reset) or edits/resets it manually. It lives in **total-load space**, is kept **unrounded** (only rendered weights snap to loadable increments), and is the only strength value progression persists. Distinct from [[#Demonstrated e1RM|demonstrated e1RM]] and the analytics-only [[#Implied e1RM|implied e1RM]]. Anchor: `ProgressionState.c1rm`, `src/db/types.ts`.
Mechanics: [[applying-results]] (movement), [[prescription-pipeline]] (consumption)

## Catch-up

The single-move recalibration proposal that triggers when a session's [[#Demonstrated e1RM|demonstrated e1RM]] diverges from [[#c1RM|c1RM]] by more than ±`CATCHUP_THRESHOLD` (currently 10%): evaluation proposes jumping `CATCHUP_CLOSE_FRACTION` (currently 70%) of the gap toward the estimate (`reason: "recalibrate"`, checked by default). When it triggers it takes precedence over the deterministic progress/reset rules for that session. Anchor: `catchUpC1rm` in `src/engine/state.ts`.
Mechanics: [[applying-results#Catch-up|applying-results]]

## Cold start

The state before an exercise's [[#c1RM|c1RM]] is seeded (`c1rm === null`): prescriptions render with `weight: null` (free-entry rows). During the session, the first logged set governs the rest of the card (straight sets auto-fill via the cold-start governor; top-set/back-off fills back-offs via `percentageDrop`), and post-workout evaluation proposes a `seed` from the best qualifying set (with a relaxed usable-set fallback). Anchors: `prescribeExercise` in `src/engine/prescription.ts`, `fillColdStartFromGovernor` / `syncBackoffsFromTopSet` in `src/composables/useWorkoutTracker.ts`, cold-start branch of `evaluateSlot` in `src/engine/evaluation.ts`.
Mechanics: [[prescription-pipeline#Cold start|prescription-pipeline]], [[workout-tracking#Live back-off derivation & cold-start governor|workout-tracking]]

## Demonstrated e1RM

The e1RM a session actually **demonstrated**, computed in total-load space from that session's [[#Qualifying set|qualifying sets]]. For `topset_backoff`, if the top set itself qualifies it is used directly; otherwise, across qualifying sets, a lone qualifying set is used directly while with two or more the single furthest-from-anchor set is dropped as a possible fluke and the next-furthest is used. Never used for prescriptions directly — it is the signal [[#Catch-up|catch-up]] weighs against c1RM. Anchors: `corroboratedE1rm` in `src/engine/state.ts`, `demonstratedE1rmForCatchUp` in `src/engine/evaluation.ts`.
Mechanics: [[applying-results#Catch-up|applying-results]]

## Focus Profile

A concrete periodization target bundle (`{ focus, targetReps, targetRpe, setMultiplier? }`) owned by a week in `block` mode or by a routine in `dup` mode. Instead of additive deltas, a Focus Profile **replaces** target reps and target RPE (and scales set volume on deloads) on every slot where `periodized === true`. Anchors: `FocusProfile` in `src/db/types.ts`, `DEFAULT_FOCUS_PROFILES` in `src/config/periodization.ts`, `resolveFocusProfile` / `applyFocusProfile` in `src/engine/periodization.ts`.
Mechanics: [[mesocycles]]

## Green dot

The in-session **represcription proposal** for straight-set exercises. When a completed set demonstrates capacity whose re-rendered load for the next pending set differs by more than ±`PRESCRIBED_WEIGHT_TOLERANCE_KG` (currently 2.5 kg), the next set's index badge turns into a clickable green dot; accepting recalculates remaining pending sets of that exercise card. Proposals are today-only guardrails — they **never touch c1RM** and do not compete with top-set back-off derivation. Anchor: `proposeSetAdjustment` in `src/engine/adjustment.ts`, UI in `ReprescriptionPopover.vue`.
Mechanics: [[workout-tracking#Green dot represcription|workout-tracking]]

## Implied e1RM

The analytics-side e1RM implied by any logged set: `weight ÷ matrixPct(reps, rpe)` (in total-load space). Used for charts, PRs, and history — it never feeds prescription (which always renders from [[#c1RM|c1RM]]). Anchor: `impliedE1rm` in `src/engine/matrix.ts`.
Mechanics: [[rpe-matrix#Lookup and derivation|rpe-matrix]], [[analytics]]

## Loadable increment

The granularity rendered weights snap to (`LOADABLE_INCREMENT_KG`, currently 0.1 kg). Rounding happens only on rendered weights (after subtracting any [[#Bodyweight offset|bodyweight offset]]) — [[#c1RM|c1RM]] itself stays unrounded. Not to be confused with `weightIncrement`, the per-success c1RM bump. Anchor: `roundToLoadable` in `src/engine/matrix.ts`.
Mechanics: [[rpe-matrix#Lookup and derivation|rpe-matrix]]

## Periodization opt-in (`periodized`)

The single boolean toggle on each routine slot controlling whether active plan periodization overrides that slot's reps, RPE, and deload volume. When `periodized === false`, plan periodization — **including deload weeks** — leaves the slot strictly untouched (Option A strict opt-out; see `docs/tickets/deload-non-periodized-slots.md`). Anchors: `RoutineExerciseConfig.periodized` in `src/db/types.ts`, `applyFocusProfile` in `src/engine/periodization.ts`.
Mechanics: [[mesocycles#Applying a Focus Profile to a slot|mesocycles]], [[progression-models#Slot toggles|progression-models]]

## Progression proposal

The read-only output of post-workout evaluation (`ProgressionProposal`): one optional proposed `c1RM` update per unique exercise (`seed`, `recalibrate`, `progress`, or `reset_recommended`). `seed`, `recalibrate`, and `progress` default to **accepted** (`defaultAccepted: true`); `reset_recommended` (−10%) defaults to **unchecked** (`defaultAccepted: false`). Nothing mutates Dexie until the lifter confirms on `WorkoutSummarySheet.vue`, which commits only accepted proposals transactionally (guarded for idempotency by `lastWorkoutId`). Anchors: `ProgressionProposal` / `evaluateWorkoutPure` in `src/engine/evaluation.ts`, `commitProgressionProposals` in `src/engine/service.ts`.
Mechanics: [[applying-results]]

## Qualifying set

A logged set honest enough to inform calibration: `actualRpe ≥ QUALIFYING_MIN_RPE` (currently 8), `reps` between 1 and `QUALIFYING_MAX_REPS` (currently 10), and positive weight — judged in **total-load space**, so a plain bodyweight rep qualifies once its [[#Bodyweight offset|offset]] is added. Only qualifying sets produce [[#Demonstrated e1RM|demonstrated e1RMs]], drive [[#Catch-up|catch-up]], or count toward e1RM PRs (cold-start seeding prefers qualifying sets and falls back to any usable set with RPE). Anchor: `isQualifyingSet` in `src/engine/matrix.ts`.
Mechanics: [[rpe-matrix#Qualifying sets|rpe-matrix]]

## RPE matrix

The global RTS-based lookup grid mapping `(reps 1–15, RPE 6–10 in 0.5 steps)` to a percentage of 1RM (`DEFAULT_RPE_MATRIX`). Lookups interpolate **only on the RPE axis** (rep rows are exact) and clamp at the grid edges. All engine consumers obtain the matrix through the `resolveRpeMatrix(exerciseId?)` extensibility seam so future per-exercise curve models can plug in without rewiring callers. Anchors: `RpeMatrix` in `src/db/types.ts`, `resolveRpeMatrix` / `matrixPct` in `src/engine/matrix.ts`.
Mechanics: [[rpe-matrix]]

## Set structure

How a routine slot prescribes and evaluates its working sets: `straight` (all sets share one target reps/RPE; every set must hit target to progress) or `topset_backoff` (one top set drives progression, followed by explicit-rep back-off sets whose weights derive live from the **actual logged top-set total load** via `percentageDrop`). Replaces the legacy progression-model taxonomy. Anchor: `SetStructure` in `src/db/types.ts`.
Mechanics: [[progression-models]], [[prescription-pipeline]]

## Slot alignment

Prescriptions are arrays **aligned to routine slot positions**, never keyed by `exerciseId`. The same exercise can appear in multiple slots of one routine with different set structures, rep/RPE targets, or periodization opt-in flags — collapsing by `exerciseId` would mis-render cards and evaluate against the wrong targets. Every consumer (tracker, snapshot, evaluation occurrence-order queues) preserves slot position. Anchor: `prescribeWorkout` return contract in `src/engine/service.ts`.
Mechanics: [[slot-alignment]]
