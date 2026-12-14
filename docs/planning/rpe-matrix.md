---
title: RPE Matrix & e1RM Math
aliases: [RPE Matrix, e1RM, matrixPct, resolveRpeMatrix]
tags: [yafa/planning, yafa/engine]
area: planning
order: 4
updated: 2026-12-14
---

# RPE Matrix & e1RM Math

All weight math in YAFA flows through `src/engine/matrix.ts`. The [[concepts#RPE matrix|RPE matrix]] maps `(reps, RPE)` to a percentage of 1RM; prescriptions multiply it by [[concepts#c1RM|c1RM]], and evaluation/analytics divide by it to get [[concepts#Implied e1RM|implied e1RMs]].

> User-facing overview: [README — Global RPE Matrix & Weight Math](../../README.md)

Three invariants stated in `src/engine/matrix.ts`:

1. **c1RM is kept unrounded** — only the rendered prescribed weight snaps to [[concepts#Loadable increment|loadable increments]].
2. **All 1RM math operates in total-load space** — stored sets carry the _added_ weight; callers lift bodyweight-factor exercises into total-load space before any matrix math, including `isQualifyingSet` ([[bodyweight]]).
3. **Every consumer obtains its matrix through `resolveRpeMatrix(exerciseId?)`** — preserving an intentional extensibility seam for future per-exercise curve models without rewiring callers.

## Global matrix & extensibility seam

- `RpeMatrix = Record<reps, Record<rpe, pct>>` (`src/db/types.ts`), decimals `0..1`.
- Grid bounds from `src/engine/constants.ts`: reps `MATRIX_MIN_REPS`–`MATRIX_MAX_REPS` (`1–15`), RPE `MATRIX_MIN_RPE`–`MATRIX_MAX_RPE` (`6–10`) in `RPE_STEP` (`0.5`) steps.
- `DEFAULT_RPE_MATRIX` (`src/db/rpeMatrix.ts`) is the single global RTS-based lookup table used across all exercises. Per-exercise matrix overrides and adaptive matrix learning were intentionally removed in the engine rework (`Dexie v13` strips `Exercise.rpeMatrix`).
- **`resolveRpeMatrix(_exerciseId?: string): RpeMatrix`** (`src/engine/matrix.ts`) currently returns `DEFAULT_RPE_MATRIX`, and every pure engine function accepts `matrix: RpeMatrix` explicitly. Keeping this seam ensures a cleaner per-exercise curve model can be reintroduced later in one place without touching call sites.
- `SettingsPage.vue` displays `DEFAULT_RPE_MATRIX` read-only via `RpeMatrixTable.vue`.

## Lookup and derivation

```mermaid
flowchart LR
    EX["resolveRpeMatrix(exerciseId?)"] --> PCT["matrixPct<br/>exact rep rows, linear RPE interpolation"]
    IN["(reps, rpe)"] --> CLAMP["clampLookupReps + snapRpe"]
    CLAMP --> PCT
    PCT --> W["weightFromE1rm<br/>e1rm × pct"]
    W --> ROUND["roundToLoadable<br/>(after subtracting bodyweight offset)"]
    PCT --> INV["impliedE1rm<br/>weight ÷ pct"]
    INV --> PEAK["peakImpliedE1rm / seedE1rm"]
```

`matrixPct(matrix, reps, rpe)` (`src/engine/matrix.ts`) has a deliberate asymmetry:

- **Rep rows are looked up by exact integer** (`clampLookupReps`, clamping to `1–15`; falls back to nearest present row if a sparse matrix is passed).
- **Interpolation happens only on the RPE axis**: RPE is clamped to the row's min/max columns (never extrapolated past `6–10`), exact hits return directly, and off-grid values interpolate linearly between the two bracketing columns.

Derivations:

- `weightFromE1rm(matrix, e1rm, reps, rpe)` returns the raw unrounded total weight (`e1rm × pct`). Callers subtract any [[concepts#Bodyweight offset|bodyweight offset]] and snap via `roundToLoadable` (`LOADABLE_INCREMENT_KG`, currently `0.1 kg`).
- `impliedE1rm(matrix, weight, reps, rpe)` returns `weight ÷ pct` (0 when `weight ≤ 0`).
- `peakImpliedE1rm(matrix, sets, allowSubThreshold?)` returns the highest implied e1RM across eligible sets (peak, not mean; stable tie-break: first set wins).
- `seedE1rm(matrix, sets)` returns the cold-start anchor: peak qualifying set, falling back to peak usable set (`allowSubThreshold = true`).

## Qualifying sets

Mechanics home for [[concepts#Qualifying set|qualifying set]]: `isQualifyingSet` (`src/engine/matrix.ts`) gates which logged sets are honest enough for calibration and analytics:

- `actualRpe >= QUALIFYING_MIN_RPE` (currently `8`)
- `1 <= actualReps <= QUALIFYING_MAX_REPS` (currently `10`)
- `actualWeight > 0` (evaluated in **total-load space** after lifting)

Low-RPE or very-high-rep sets carry too much estimation noise, so they never drive [[concepts#Catch-up|catch-up]] and never count toward e1RM charts or PRs. A relaxed usable-set fallback (`actualRpe != null`, `actualReps >= 1`, `actualWeight > 0`) is used **only** inside `seedE1rm` so a first session of sub-threshold work can still propose an initial cold-start anchor.

## Consumers

- [[prescription-pipeline]] — every prescribed weight (`resolveRpeMatrix` → `weightFromE1rm` → `roundToLoadable`).
- [[workout-tracking]] — straight-set green-dot proposals (`proposeSetAdjustment`) and the calculator solvers (`solveWeight` / `solveReps` / `solveRpe` in `src/engine/calculator.ts` reuse `matrixPct`, so calculated loads match prescribed ones).
- [[applying-results]] — cold-start `seedE1rm` and demonstrated e1RMs for `catchUpC1rm`.
- [[analytics]] — e1RM charts (`computeWorkoutSeries`), e1RM PR detection (`detectPrs`), and workout detail/exercise analytics.

## Key functions

| Function                                 | File                       | Note                                               |
| ---------------------------------------- | -------------------------- | -------------------------------------------------- |
| `resolveRpeMatrix`                       | `src/engine/matrix.ts`     | Global matrix accessor + future extensibility seam |
| `matrixPct`                              | `src/engine/matrix.ts`     | Exact rep rows, linear RPE-axis interpolation      |
| `impliedE1rm`                            | `src/engine/matrix.ts`     | `weight ÷ pct` (total-load space)                  |
| `weightFromE1rm`                         | `src/engine/matrix.ts`     | Raw unrounded `e1rm × pct`                         |
| `roundToLoadable`                        | `src/engine/matrix.ts`     | `0.1 kg` snapping                                  |
| `isQualifyingSet`                        | `src/engine/matrix.ts`     | `RPE ≥ 8`, `1 ≤ reps ≤ 10`, `totalLoad > 0`        |
| `peakImpliedE1rm` / `seedE1rm`           | `src/engine/matrix.ts`     | Best-set e1RM & cold-start seeding policy          |
| `snapRpe` / `clampLookupReps`            | `src/engine/matrix.ts`     | Grid normalization                                 |
| `solveWeight` / `solveReps` / `solveRpe` | `src/engine/calculator.ts` | Calculator solvers on the same matrix              |
