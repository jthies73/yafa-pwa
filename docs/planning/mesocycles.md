---
title: Mesocycles & Periodization
aliases:
  [Periodization, Mesocycle Planning, MesocycleSheet, Focus Profiles, DUP]
tags: [yafa/planning, yafa/engine]
area: planning
order: 3
updated: 2026-12-14
---

# Mesocycles & Periodization

A plan controls how rep/RPE emphasis and deloads evolve over time via `periodizationMode: "none" | "block" | "dup"`. Instead of brittle additive deltas and per-field locks, periodization supplies concrete **[[concepts#Focus Profile|Focus Profiles]]** (`targetReps`, `targetRpe`, `setMultiplier`), and each routine slot opts in or out with a single `periodized` toggle. All pure periodization math lives in `src/engine/periodization.ts`.

> User-facing overview: [README — Periodization (Block & DUP)](../../README.md)

## Focus Profiles & default presets

Declared in `src/db/types.ts`:

- `PeriodizationFocus`: `"hypertrophy" | "strength" | "peaking" | "deload"`.
- `FocusProfile`: `{ focus, targetReps: number | null, targetRpe: number, setMultiplier?: number }`.

Default presets (`DEFAULT_FOCUS_PROFILES`, `defaultFocusProfile`, `sanitizeFocusProfile`, `formatFocusProfile`, `FOCUS_META`, `FOCUS_ORDER`, `MESOCYCLE_PRESETS`) live in `src/config/periodization.ts`. Presets pre-fill when picking a focus and are **editable per week** in Block mode or **per routine** in DUP mode:

| Focus         | Default `targetReps` | Default `targetRpe` | Default `setMultiplier` | Notes                            |
| ------------- | -------------------- | ------------------- | ----------------------- | -------------------------------- |
| `hypertrophy` | `10`                 | `8.0`               | `1.0`                   | Higher-rep volume emphasis       |
| `strength`    | `5`                  | `8.5`               | `1.0`                   | Heavy compound strength emphasis |
| `peaking`     | `2`                  | `9.0`               | `1.0`                   | Low-rep, high-intensity peak     |
| `deload`      | `null` _(keep reps)_ | `6.5`               | `0.5` _(min 1 set)_     | Reduced intensity + half volume  |

## Three periodization modes

| Mode    | Stored on `Plan` (`src/db/types.ts`)                                                              | Resolution (`resolveFocusProfile`, `src/engine/periodization.ts`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `none`  | `periodizationMode: "none"`                                                                       | Returns `profile: null`. Every slot uses its own configured sets, reps, and RPE.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `block` | `mesocycle: FocusProfile[]` + optional `mesocycleWeekOverride`                                    | Week index `absWeek % mesocycle.length` (negative-safe) supplies that week's `FocusProfile` to **all** routines trained that week.                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `dup`   | `routineFocuses: Record<routineId, FocusProfile[]>` + `dupRotationOverride` + `deloadEveryNWeeks` | Each routine owns an ordered repeating **rotation** of Focus Profiles (e.g. _Full Body_ → `[Hypertrophy, Strength, Peaking]`) that advances across consecutive completed non-deload sessions of that routine (with tap-to-set next session override via `dupRotationOverride`). A 1-element list stays fixed for separate Heavy/Light routines. When `deloadEveryNWeeks = N` (`≥ 1`), week `N − 1` of every `N`-week cycle overrides with a deload profile preserving the current rotation step's reps (`targetRpe = 6.5`, `setMultiplier = 0.5`) without consuming a working rotation step. |

## Week boundaries & manual override

`weekBoundary(plan, at)` and `absoluteWeekIndex(plan, at)` (`src/engine/periodization.ts`) compute the 0-based absolute week index for a timestamp `at`:

- By default, weeks measure in exact `WEEK_MS` (7-day) intervals from `plan.created_at`.
- If `plan.mesocycleWeekOverride` is set and `at >= override.setAt`, the cycle re-anchors at `override.weekIndex` from `override.setAt` — or from `mostRecentMonday(override.setAt)` when `alignToMonday: true`.
- `weekProgressFrom` / `weekProgressAt` compute the `0..1` fraction elapsed within the current week for UI indicators.

## Applying a Focus Profile to a slot

```mermaid
flowchart LR
    PLAN["Plan + routineId + timestamp"] --> RESOLVE["resolveFocusProfile<br/>(none / block / dup + periodic deload)"]
    RESOLVE --> GATE{"profile != null AND<br/>slot.periodized === true?"}
    GATE -->|no| RAW["Return normalized slot untouched<br/>(isDeload: false)"]
    GATE -->|yes| APPLY["applyFocusProfile"]
    APPLY --> WORK["Working focus:<br/>override targetReps & targetRpe<br/>(backOffReps tracks if equal/unset)"]
    APPLY --> DL["Deload focus:<br/>keep reps, set targetRpe,<br/>scale sets by setMultiplier (min 1)"]
    WORK --> EFF["EffectiveSlotConfig"]
    DL --> EFF
    RAW --> EFF
```

Exact rules in `applyFocusProfile(rawConfig, profile, sourceFocus?)` (`src/engine/periodization.ts`):

- **`periodized: false` (Strict opt-out — Option A)**: when `profile == null` or `base.periodized === false`, returns the normalized slot config completely untouched with `isDeload: false` — even during a deload week. Non-periodized accessories keep their own reps, RPE, set counts, and normal progression eligibility (closed ticket: `docs/tickets/deload-non-periodized-slots.md`).
- **`periodized: true` — Working focus (`hypertrophy` / `strength` / `peaking`)**:
  - Replaces `targetReps` (using `config.focusReps[profile.focus]` when set on the slot, else `profile.targetReps`, clamped ≥ 1) and `targetRpe` (snapped via `snapRpe`).
  - For `topset_backoff`, overrides the top set's reps and RPE; `backOffReps` updates alongside `targetReps` when it was unset or matched the slot's base `targetReps`, and stays independent when configured to a distinct custom rep count.
  - Working weeks keep each slot's configured `targetSets` / `backOffSets` (`setMultiplier = 1.0`).
- **`periodized: true` — Deload focus (`focus === "deload"`)**:
  - Keeps effective reps (`config.focusReps[sourceFocus]` if configured on the slot, else `profile.targetReps ?? base.targetReps` — where `sourceFocus` is the preceding working week in Block mode or the current rotation step in DUP mode).
  - Sets `targetRpe = snapRpe(profile.targetRpe)` (default `6.5`).
  - Scales working sets (`straight`) or back-off sets (`topset_backoff`, when `> 0`) by `setMultiplier` (default `0.5`, clamped to at least `1` set via `max(1, round(sets × mult))`).
  - Sets `isDeload: true`, which tells post-workout evaluation to suppress normal `progress` and `reset_recommended` proposals (allowing only `seed` on cold start or `recalibrate` on >±10% divergence; see [[applying-results]]).

## Where it hooks in

- `routineContext` (`src/engine/service.ts`) resolves the owning plan (active plan wins) and calls `resolveFocusProfile(plan, routine.id, at)` once for `previewWorkout`, `prescribeWorkout`, and `evaluateWorkout`.
- `evaluateWorkout` / `evaluateWorkoutPure` always resolve the profile **as of `workout.startTime`**, not "now", so late evaluation judges against the week and focus that were active when the session began.
- `periodizationPosition` (`src/engine/service.ts`) packages `PeriodizationPosition` (mode, profile, week index/count, deload flag, workouts this week, week progress) for `WorkoutPreviewSheet.vue`.
- Analytics (`activeMesocycleSpec` in `src/analytics/service.ts`) supports `mesocycle` chart bucketing for both `block` plans (cycle length = `mesocycle.length`) and `dup` plans with `deloadEveryNWeeks` set (cycle length = `deloadEveryNWeeks`).

## UI

- **`MesocycleSheet.vue`** — periodization editor: `None` / `Block` / `DUP` segmented mode picker; Block week builder with presets (`MESOCYCLE_PRESETS`), drag-reorder, per-week editable `FocusProfileEditor.vue`, manual current-week override (with Monday alignment), and live `MesocycleChart.vue`; DUP per-routine Focus Profile rotations (`DUP_ROTATION_PRESETS`, `+ Add session focus`, tap `S#` to set next session focus) and periodic deload interval (`deloadEveryNWeeks`). Saves via `setPlanPeriodization` and `setPlanWeekOverride`.
- **`ExerciseConfigSheet.vue`** — places **Follow Plan Periodization** (`periodized`) above the target inputs when `periodizationEnabled` is true. While `periodized` is On, hides plan-controlled `Reps` and `Target RPE` fields and offers an optional **Reps per Focus** (`Plan Default` / `Custom`) override for lifts needing their own rep ranges per phase (`focusReps`).
- **`WorkoutPreviewSheet.vue`** — displays the active Focus Profile banner (mode, Block week or DUP rotation step `Session X of Y`, reps @ RPE, deload badge) before starting.

## Key functions

| Function                                         | File                          | Note                                                    |
| ------------------------------------------------ | ----------------------------- | ------------------------------------------------------- |
| `resolveFocusProfile`                            | `src/engine/periodization.ts` | Resolves `none` / `block` / `dup` (+ periodic deload)   |
| `applyFocusProfile`                              | `src/engine/periodization.ts` | Applies Focus Profile to a slot (`EffectiveSlotConfig`) |
| `weekBoundary` / `absoluteWeekIndex`             | `src/engine/periodization.ts` | Calendar + `mesocycleWeekOverride` week math            |
| `mostRecentMonday` / `weekProgressFrom`          | `src/engine/periodization.ts` | Monday snapping and intra-week progress                 |
| `DEFAULT_FOCUS_PROFILES` / `defaultFocusProfile` | `src/config/periodization.ts` | Focus presets                                           |
| `sanitizeFocusProfile` / `formatFocusProfile`    | `src/config/periodization.ts` | Range clamping and compact/full display formatting      |
| `MESOCYCLE_PRESETS`                              | `src/config/periodization.ts` | Block-mode starter presets                              |
| `periodizationPosition`                          | `src/engine/service.ts`       | Preview's week/focus/deload display                     |
