---
title: Set Structures & Slot Configuration
aliases:
  [
    Progression Models,
    Set Structures,
    SetStructure,
    RoutineExerciseConfig,
    Straight Sets,
    Top Set Back-off,
  ]
tags: [yafa/planning, yafa/engine]
area: planning
order: 2
updated: 2026-12-14
---

# Set Structures & Slot Configuration

The reworked engine replaces the legacy multi-model taxonomy (`linear`, `double`, `topset_backoff`, `none`) with **one unified progression loop** and **two set structures** (`straight` and `topset_backoff`), configured via a single flat `RoutineExerciseConfig` on each routine slot. There are no competing state machines (`doubleRepCursor`, `regressionStreak`, `resetPending`) and no separate `rpeCeiling` knob — a single `targetRpe` both prescribes the load and judges the session.

> User-facing overview: [README — Set Structures & Unified Progression](../../README.md)

## Flat slot configuration (`RoutineExerciseConfig`)

Declared in `src/db/types.ts`:

```mermaid
classDiagram
    class RoutineExerciseConfig {
        setStructure: "straight" | "topset_backoff"
        targetSets: number
        targetReps: number
        targetRpe: number
        backOffSets?: number
        backOffReps?: number
        percentageDrop?: number
        weightIncrement: number
        incrementUnit: "kg" | "percent"
        drivesProgression: boolean
        periodized: boolean
    }
```

| Field               | Type                             | Default                            | Purpose                                                                                      |
| ------------------- | -------------------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------- |
| `setStructure`      | `"straight" \| "topset_backoff"` | `"straight"`                       | Determines how sets are prescribed and evaluated.                                            |
| `targetSets`        | `number`                         | `3`                                | Working sets (used by `straight`).                                                           |
| `targetReps`        | `number`                         | `8` (`5` for new `topset_backoff`) | Target reps per set (`straight`) or top-set target reps (`topset_backoff`).                  |
| `targetRpe`         | `number`                         | `8`                                | Single effort knob: prescribes the load via the RPE matrix AND judges outcome on evaluation. |
| `backOffSets`       | `number` _(topset only)_         | `3`                                | Number of back-off sets after the top set.                                                   |
| `backOffReps`       | `number` _(topset only)_         | _(defaults to `targetReps`)_       | Explicit target reps for back-off sets (never matrix-derived).                               |
| `percentageDrop`    | `number` _(topset only)_         | `10`                               | Percentage drop from the **actual logged top-set total load** (e.g. `10` = −10%).            |
| `weightIncrement`   | `number`                         | `2.5`                              | `c1RM` bump proposed on a successful session (never a direct bar-load delta).                |
| `incrementUnit`     | `"kg" \| "percent"`              | `"kg"`                             | Flat kg addition or compounding % of current `c1RM`.                                         |
| `drivesProgression` | `boolean`                        | `true`                             | Whether this slot proposes `c1RM` updates on workout finish.                                 |
| `periodized`        | `boolean`                        | `true` _(when plan is periodized)_ | Whether active plan periodization overrides this slot's reps, RPE, and deload volume.        |

## Defaults and normalization

`src/config/progression.ts` is the single source of truth for slot defaults and read-time backfill:

- `DEFAULT_SLOT_CONFIG`: `straight`, 3 × 8 @ RPE 8, +2.5 kg, `drivesProgression: true`, `periodized: true`.
- `DEFAULT_TOPSET_EXTRAS`: `backOffSets: 3`, `percentageDrop: 10`.
- `defaultSlotConfig(setStructure, overrides?)`: builds a fresh config when adding a slot or switching structures (`topset_backoff` starts at 5 reps top set + 3×5 back-offs at −10%).
- `normalizeSlotConfig(saved?)`: fills any missing keys from defaults at every read boundary (config sheet, preview, `applyFocusProfile`, `getConfigSetCount`). Saved values always win; explicit `undefined` never clobbers a default. For `topset_backoff`, missing `backOffReps` defaults to `targetReps`.

Legacy pre-v13 configs (`progressionModel` / `progressionParams` / `lockedFields`) are migrated into this flat shape by `migrateSlotConfig` (`src/db/migrations.ts`) during both the Dexie v13 upgrade and backup import normalization ([[data-model]], [[backup-restore]]).

## Set structure behavior matrix

| Structure        | Prescription (`prescribeExercise`, `src/engine/prescription.ts`)                                                                                                                   | In-session live behavior (`useWorkoutTracker.ts`)                                                                                                                                           | Post-workout evaluation (`evaluateSlot`, `src/engine/evaluation.ts`)                                                                                                                                                                            |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `straight`       | `targetSets` rows at `(effectiveReps, effectiveRpe)` with `weight = roundToLoadable(weightFromE1rm(c1rm, reps, rpe) − bwOffset)`                                                   | Cold-start governor auto-fills remaining empty rows from Set 1; [[concepts#Green dot\|green-dot]] represcription surfaces on ±2.5 kg drift                                                  | **Success**: all prescribed sets at prescribed weight (±2.5 kg), `actualReps ≥ targetReps`, `actualRpe ≤ targetRpe` → `progress`. **Regression**: worst set missed reps or overshot RPE at prescribed weight → `reset_recommended` (unchecked). |
| `topset_backoff` | Row 1 (`role: "top"`): `effectiveReps @ effectiveRpe` from `c1RM`. Rows 2..N (`role: "backoff"`): explicit `backOffReps`, `rpe: null`, **provisional** weight at `−percentageDrop` | Completing or editing the top set immediately recalculates all incomplete back-off rows from the **actual logged top-set total load** (`syncBackoffsFromTopSet`); no green dot on back-offs | Only the **top set** judges success/regression using the same weight/reps/RPE criteria; back-off sets never block progression or trigger resets.                                                                                                |

Both structures share the same cold-start seeding (`seed`) and >±10% divergence catch-up (`recalibrate`) rules — see [[applying-results]].

## Slot toggles

### `drivesProgression`

Replaces the legacy `none` progression model cleanly:

- **`true`** (default): post-workout evaluation examines this slot and may propose a `c1RM` update (`seed`, `recalibrate`, `progress`, or `reset_recommended`).
- **`false`**: the slot still **reads** `c1RM` to prescribe weights (if seeded) and logs sets normally for volume, adherence, and PRs, but `evaluateSlot` / `evaluateWorkoutPure` skips it completely — it never generates a `c1RM` proposal.

### `periodized`

Replaces per-field `lockedFields` and `LockToggle.vue` with one clear opt-in switch:

- **`true`**: active plan periodization (Block week or DUP routine Focus Profile, plus deload weeks) overrides `targetReps`, `targetRpe`, and deload volume (`setMultiplier`). For `topset_backoff`, `backOffReps` tracks `targetReps` when equal/unset, or stays independent when configured to a custom rep count.
- **`false`**: plan periodization — **including deload weeks** — leaves the slot strictly untouched (`isDeload: false`). See [[mesocycles#Applying a Focus Profile to a slot|mesocycles]].

## Key functions

| Function              | File                         | Note                                                           |
| --------------------- | ---------------------------- | -------------------------------------------------------------- |
| `DEFAULT_SLOT_CONFIG` | `src/config/progression.ts`  | Single source of slot defaults                                 |
| `defaultSlotConfig`   | `src/config/progression.ts`  | Fresh config builder for straight / top-set                    |
| `normalizeSlotConfig` | `src/config/progression.ts`  | Read-time backfill                                             |
| `getConfigSetCount`   | `src/utils/progression.ts`   | Planned set count fallback (`1 + backOffSets` or `targetSets`) |
| `prescribeExercise`   | `src/engine/prescription.ts` | Renders straight or top-set/back-off sets                      |
| `evaluateSlot`        | `src/engine/evaluation.ts`   | Unified per-slot proposal evaluation                           |
| `applyIncrement`      | `src/engine/state.ts`        | Flat kg or compounding % `c1RM` increment                      |
