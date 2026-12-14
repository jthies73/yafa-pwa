---
title: Workout Engine Rework — Functional Specification
status: implemented
created: 2026-12-10
updated: 2026-12-14
scope: yafa-pwa
---

# Workout Engine Rework — Functional Specification

## 1. Vision & Guiding Principles

This specification defines a rigorous teardown and rebuild of the `yafa-pwa` workout engine. The goal is to strip away accumulated heuristic complexity and replace it with a **small, orthogonal, rock-solid core** that is predictable for the lifter and clean to build upon.

### Core Principles

1. **One strength anchor, one progression loop.** Every exercise has a single persisted `c1RM` (calculative 1RM, total-load space). There are no competing progression state machines (`doubleRepCursor`, `regressionStreak`, `resetPending`, `none` model).
2. **The user is always in control of `c1RM`.** Post-workout evaluation produces _proposals_ rather than silent mutations. The lifter confirms or skips every `c1RM` change on the workout summary sheet, and can manually adjust or reset `c1RM` at any time.
3. **Periodization owns rep/RPE emphasis.** Instead of brittle additive deltas and per-field locks, periodization (Block or DUP) supplies concrete **Focus Profiles** (`targetReps`, `targetRpe`), and each exercise slot opts in or out with a single `periodized` toggle.
4. **Live performance drives in-session back-offs.** Top-set + back-off weights are derived from the _actual top set logged in that session_, never from a rigid `backOffRpe` matrix solve against `c1RM`.
5. **Strict analytics firewall.** Adherence, PRs, and charts remain read-only views over history and never feed progression decisions.

---

## 2. Teardown Manifest (What Gets Removed)

The following features, data fields, engine modules, and UI surfaces are **deleted** as part of the rework:

| Area                                      | Removed Feature / Concept                                                                                          | Code & Data Impact                                                                                                                                                                                                                                                                                                                                                           |
| :---------------------------------------- | :----------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **RPE Matrix**                            | Adaptive matrix learning (`correctRpeMatrix`, `learnedRpeMatrix`, deviation gate) & manual per-exercise overrides  | Remove learning logic (`fold.ts`), `RPE_MATRIX_CORRECTION_*` constants, `Exercise.rpeMatrix`, `setMatrixCell`, `enforceMatrixMonotonicity`, `ExerciseRpeMatrixEditor.vue`, and override UI. Keep read-only global matrix view in `SettingsPage.vue` and preserve a clean **`resolveRpeMatrix(exerciseId?)` seam** in `matrix.ts` as a placeholder for future reintroduction. |
| **Session Fatigue**                       | Muscle-overlap fatigue tiers (100/75/50/25%), anchor reduction, and evaluation un-fatiguing                        | Delete `src/engine/fatigue.ts`; remove `fatigueReduction` / `fatigueReductionUnit` from configs; remove fatigue toggle from `WorkoutCalculatorPanel.vue` and fatigue UI from `ExerciseConfigSheet.vue` / `WorkoutPreviewSheet.vue`.                                                                                                                                          |
| **Progression Models**                    | `linear`, `double`, `topset_backoff`, `none` taxonomy & `doubleRepCursor`                                          | Remove `ProgressionModelType` union, `doubleRepCursor` on `ProgressionState`, `advanceDoubleCursor`, and per-model branching. Replaced by a single unified progression loop + `setStructure` (`straight` \| `topset_backoff`).                                                                                                                                               |
| **RPE Ceiling**                           | Separate `rpeCeiling` load-cap knob                                                                                | Remove `rpeCeiling` from all configs, UI, and prescription load math. Single `targetRpe` both prescribes and judges.                                                                                                                                                                                                                                                         |
| **Regression Streaks & Two-Phase Resets** | `regressionStreak`, `resetPending`, `consumeReset`, `REGRESSION_RESET_TRIGGER`                                     | Remove hidden streak/reset state from `ProgressionState` and `state.ts`; remove pending-reset simulation from `previewWorkout` and write-on-start side effect from `prescribeWorkout`.                                                                                                                                                                                       |
| **Back-off RPE Solving**                  | `backOffRpe` and `solveReps`-derived back-off rep counts                                                           | Remove `backOffRpe` from config and `solveReps` derivation from `prescription.ts`. Back-off reps are explicit; back-off weights derive from actual top-set weight.                                                                                                                                                                                                           |
| **Per-Field Periodization Locks**         | `lockedFields`, `LOCKABLE_FIELDS`, `LockToggle.vue`, fixed `MESO_RPE_DELTA` / `MESO_REP_DELTA`                     | Delete `LockToggle.vue` and `LOCKABLE_FIELDS`. Replaced by Focus Profiles + a single per-slot `periodized` toggle.                                                                                                                                                                                                                                                           |
| **Vestigial Config Fields**               | Legacy top-level mirror fields on `RoutineExerciseConfig` (`targetSets`, `minReps`, etc.)                          | Remove deprecated top-level mirror fields via schema migration.                                                                                                                                                                                                                                                                                                              |
| **Complex Adherence**                     | Multi-factor weighted penalties (`ADHERENCE_WEIGHTS`, RPE/rep/weight deviation scoring, "Why not 100%?" breakdown) | Replace with simple prescribed-set completion ratio; remove breakdown UI from `SummaryHero.vue`.                                                                                                                                                                                                                                                                             |

---

## 3. Functional Architecture of the Rebuilt Engine

The rebuilt engine consists of **six focused, pure modules** (plus one thin Dexie orchestration service `src/engine/service.ts`):

```mermaid
flowchart LR
    PLAN["Plan & Routine<br/>(Mode: None / Block / DUP)"] --> PER["1. Periodization<br/>resolveFocusProfile()"]
    CFG["Slot Config<br/>(SetStructure, drivesProgression, periodized)"] --> PER
    PER --> PRESC["2. Prescription<br/>prescribeExercise()"]
    STATE["ProgressionState<br/>(c1RM only)"] --> PRESC
    MAT["3. Global RPE Matrix<br/>+ Bodyweight Offset"] --> PRESC
    PRESC --> TRACK["4. Live Tracking<br/>(Back-off derivation + Green Dot)"]
    TRACK --> EVAL["5. Evaluation<br/>evaluateWorkout() → Proposals"]
    EVAL --> CONFIRM["6. Summary Sheet<br/>User confirms proposals → commit"]
    CONFIRM --> STATE
```

### Module 1: Global RPE Matrix & Bodyweight Space (`matrix.ts`, `bodyweight.ts`, `calculator.ts`)

- **Single Global Matrix (with Extensibility Seam)**: `DEFAULT_RPE_MATRIX` (reps 1–15, RPE 6–10 in 0.5 steps, RTS-based) is the sole lookup table for all exercises right now. Exact rep-row lookup, linear interpolation on the RPE axis, clamped at grid edges.
  - **Future-proofing placeholder**: All engine consumers continue to obtain their matrix through a thin `resolveRpeMatrix(_exerciseId?: string): RpeMatrix` helper (currently returning `DEFAULT_RPE_MATRIX`) and accept `matrix` as an explicit parameter in pure math functions. Because per-exercise RPE matrix learning is planned to return later with a cleaner model, keeping this seam avoids rewiring callers when it's reintroduced.
- **Weight Math**:
  - `weightFromE1rm(e1rm, reps, rpe) = e1rm × matrixPct(reps, rpe)`
  - `impliedE1rm(weight, reps, rpe) = weight ÷ matrixPct(reps, rpe)`
  - Rendered weights snap to `LOADABLE_INCREMENT_KG` (`0.1 kg`). `c1RM` itself stays unrounded.
- **Qualifying Set Gate**: `isQualifyingSet` remains `actualRpe ≥ 8`, `1 ≤ reps ≤ 10`, and `totalLoad > 0` (judged in total-load space).
- **Bodyweight Offset (Kept)**:
  - `totalLoad = addedWeight + (bodyweightFactor × bodyweightKg)`
  - Stored set weights are always **added weight** (`0` = bodyweight, negative = assistance); `c1RM` and all e1RMs live in **total-load space**.
  - Prescriptions capture current bodyweight once at workout start; evaluation and historical analytics use workout-time bodyweight (`bodyweightAt(workout.startTime)`).
  - Editing `Exercise.bodyweightFactor` continues to re-base `c1RM` transactionally so prescribed added weights stay continuous.
- **Calculator Solvers (Kept)**: `solveWeight`, `solveReps`, `solveRpe` continue to use the global matrix and bodyweight offset (fatigue toggle removed).

---

### Module 2: Exercise Slot Configuration & Set Structures

Each routine slot (`RoutineExercise`) embeds a clean, flat `RoutineExerciseConfig`:

| Field               | Type                             | Default                            | Purpose                                                                           |
| :------------------ | :------------------------------- | :--------------------------------- | :-------------------------------------------------------------------------------- |
| `setStructure`      | `'straight' \| 'topset_backoff'` | `'straight'`                       | Determines how sets are prescribed and evaluated.                                 |
| `targetSets`        | `number`                         | `3`                                | Working sets (for `straight`).                                                    |
| `targetReps`        | `number`                         | `8`                                | Target reps per set (for `straight`), or top-set reps (for `topset_backoff`).     |
| `targetRpe`         | `number`                         | `8`                                | Target RPE for prescription and evaluation (single knob; no ceiling).             |
| `backOffSets`       | `number` _(topset only)_         | `3`                                | Number of back-off sets after the top set.                                        |
| `backOffReps`       | `number` _(topset only)_         | _(defaults to `targetReps`)_       | Explicit target reps for back-off sets (never matrix-derived).                    |
| `percentageDrop`    | `number` _(topset only)_         | `10`                               | Percentage drop from the **actual logged top-set total load** (e.g. `10` = −10%). |
| `weightIncrement`   | `number`                         | `2.5`                              | `c1RM` bump proposed on a successful session.                                     |
| `incrementUnit`     | `'kg' \| 'percent'`              | `'kg'`                             | Flat kg or compounding % of current `c1RM`.                                       |
| `drivesProgression` | `boolean`                        | `true`                             | Whether this slot proposes `c1RM` updates on workout finish.                      |
| `periodized`        | `boolean`                        | `true` _(when plan is periodized)_ | Whether active plan periodization overrides this slot's reps/RPE.                 |

**Key behaviors**:

- **Slot alignment preserved**: Duplicate exercises in the same routine remain distinct ordered slots (no collapsing by `exerciseId` in the tracker).
- **`drivesProgression = false`**: The slot still _reads_ `c1RM` to prescribe weights (if seeded) and logs sets normally for volume/PRs/adherence, but it **never** generates a `c1RM` proposal (no seed, progress, recalibrate, or reset). This cleanly replaces the old `none` progression model.

---

### Module 3: Periodization (None, Block, and DUP)

A `Plan` chooses one periodization mode via `periodizationMode: 'none' | 'block' | 'dup'`.

#### Focus Profiles

Instead of additive deltas, periodization uses **Focus Profiles**:

```ts
type PeriodizationFocus = "hypertrophy" | "strength" | "peaking" | "deload";

interface FocusProfile {
  focus: PeriodizationFocus;
  targetReps: number | null; // null for deload (preserves base/routine reps)
  targetRpe: number; // target RPE for the focus (or deload RPE cap/target)
  setMultiplier?: number; // optional volume scaling (e.g. 0.5 on deload, 1.0 otherwise)
}
```

**Default Focus Presets** (pre-filled when selecting a focus, **editable** per week in Block or per routine in DUP):

| Focus         | Default `targetReps` | Default `targetRpe` | Default `setMultiplier` | Notes                           |
| :------------ | :------------------- | :------------------ | :---------------------- | :------------------------------ |
| `hypertrophy` | `10`                 | `8.0`               | `1.0`                   | Higher-rep volume work          |
| `strength`    | `5`                  | `8.5`               | `1.0`                   | Heavy compound focus            |
| `peaking`     | `2`                  | `9.0`               | `1.0`                   | Low-rep high-intensity peak     |
| `deload`      | `null` _(keep reps)_ | `6.5`               | `0.5` _(min 1 set)_     | Reduced intensity + half volume |

#### Mode A: `none` (Unperiodized)

- Slots always use their own configured `targetSets`, `targetReps`, and `targetRpe`.

#### Mode B: `block` (Week-Level Periodization)

- The plan owns an ordered list of weeks (`mesocycle: FocusProfile[]`), wrapping modulo cycle length from `plan.created_at`.
- Every week has a focus label _and_ customizable `targetReps` / `targetRpe` (so Week 1 Strength can be `5 @ 8.0` and Week 2 Strength can be `4 @ 8.5`).
- All routines trained in week `W` receive week `W`'s `FocusProfile`.

#### Mode C: `dup` (Daily Undulating Periodization)

- Each routine in the plan owns its own `FocusProfile` (stored on the plan's routine entry or routine config), e.g.:
  - _Day 1 (Upper Hypertrophy)_ → `hypertrophy`, `10 @ 8.0`
  - _Day 2 (Lower Hypertrophy)_ → `hypertrophy`, `8 @ 8.0` _(same focus, different target reps!)_
  - _Day 3 (Full Body Strength)_ → `strength`, `5 @ 8.5`
- **Periodic Deloads**: The plan configures `deloadEveryNWeeks: number | null` (e.g. `4` = 3 working weeks + 1 deload week; `null` = off). During a deload week, the deload profile overrides the routine's working focus (preserving the routine's reps, dropping RPE to `6.5`, and scaling sets by `setMultiplier`).

#### How a Focus Profile Applies to a Slot

- **`periodized = true`**:
  - Working focus (`hypertrophy` / `strength` / `peaking`): replaces `targetReps` and `targetRpe` with the profile's values. For `topset_backoff`, this overrides the **top set's** reps and RPE (and `backOffReps` if it tracks `targetReps`).
  - Deload focus: keeps the effective reps, sets `targetRpe = profile.targetRpe` (e.g. `6.5`), and scales working/back-off set counts by `setMultiplier` (`max(1, round(sets × setMultiplier))`).
- **`periodized = false`** _(e.g. isolation/accessories)_:
  - Working and deload weeks: strictly untouched — plan periodization never modifies the slot's reps, RPE, or sets, and `isDeload` remains `false` (see closed ticket `docs/tickets/deload-non-periodized-slots.md`, Option A).

---

### Module 4: Prescription & In-Session Execution

#### Prescription (`prescribeWorkout` / `previewWorkout`)

- **Pure & Read-Only at Start**: Because two-phase `resetPending` is removed, `prescribeWorkout` has **zero DB write side effects** — preview and start run the exact same pure pipeline.
- **Straight Sets**: `targetSets` rows at `(effectiveReps, effectiveRpe)` with `weight = roundToLoadable(weightFromE1rm(c1rm, effectiveReps, effectiveRpe) − bwOffset)`.
- **Top Set + Back-off**:
  - Row 1 (`role: 'top'`): `effectiveReps @ effectiveRpe` prescribed from `c1RM`.
  - Rows 2..N (`role: 'backoff'`): `backOffReps` (no target RPE required). Before the top set is logged, rows display a **provisional weight** `roundToLoadable((prescribedTop + bwOffset) × (1 − percentageDrop / 100) − bwOffset)` visually marked as provisional (or empty on cold start).
- **Cold Start (`c1rm == null`)**: All prescribed weights render as `null` (free-entry).

#### In-Session Live Behaviors

1. **Top-Set → Back-Off Live Derivation**:
   - The moment the user completes the top set with `actualTopWeight`, all remaining incomplete back-off rows automatically update to:
     `roundToLoadable((actualTopWeight + bwOffset) × (1 − percentageDrop / 100) − bwOffset)`
   - Editing or re-completing the top set recalculates still-incomplete back-off rows. Already-completed back-off rows are never overwritten.
2. **Cold-Start Governor (Kept)**:
   - On a cold-start straight-set exercise, completing the first set with a valid weight, reps, and RPE auto-fills the remaining empty sets from that set's implied e1RM.
   - On a cold-start top-set exercise, completing the top set immediately fills the back-off weights via the `percentageDrop` rule above.
3. **Green-Dot Represcription (Kept — Straight Sets)**:
   - On straight-set exercises, if a completed set implies an e1RM whose re-rendered load for the next pending set differs by more than `PRESCRIBED_WEIGHT_TOLERANCE_KG` (±2.5 kg), the next set's index badge turns into a green dot offering a today-only load adjustment (with optional cascade to remaining pending sets of that card).
   - Never touches `c1RM`. Does not compete with top-set back-off derivation.
4. **Snapshot Persistence (Kept)**:
   - Active workout state continues to snapshot to `localStorage` (`yafa:activeWorkout`) with a bumped `SNAPSHOT_VERSION` reflecting the simplified schema.

---

### Module 5: Post-Workout Evaluation & User-Confirmed `c1RM` Updates

#### Persisted State (`ProgressionState`)

`ProgressionState` is stripped down to its minimal essential form:

```ts
interface ProgressionState {
  exerciseId: string;
  c1rm: number | null; // Unrounded total-load 1RM anchor
  lastWorkoutId: string | null; // Idempotency guard
  updated_at: number;
}
```

#### Finish Flow (Two-Step: Evaluate → User Confirms)

1. **Build Summary & Persist Workout**:
   - Merge calculator sets, finalize `endTime`, drop untouched exercises.
   - Compute summary metrics (duration, sets, volume, simplified adherence, PRs against prior history).
   - Persist the completed `Workout` to Dexie.
2. **Generate Proposals (Pure — No `c1RM` Writes Yet)**:
   - Call `evaluateWorkout(workout)` which inspects every routine slot with `drivesProgression === true` and returns `ProgressionProposal[]` (at most one proposal per unique `exerciseId`).
   - Slots with `drivesProgression === false` are skipped completely.
   - Evaluation re-renders the session's original prescription (using workout-time bodyweight and the Focus Profile active at `workout.startTime`) so mid-session green-dot changes cannot mask a miss.
   - **Per-exercise evaluation rules**:
     - **Cold Start (`c1rm == null`)**: Seed from best qualifying set (`seedE1rm`, with relaxed fallback). → Proposal: `seed` (**checked by default**).
     - **Large Divergence / Catch-Up**: Compute corroborated demonstrated e1RM across qualifying sets (in total-load space; for `topset_backoff`, use the top set if qualifying, otherwise qualifying sets). If `|demoE1rm − c1rm| / c1rm > 0.10` (±10%): propose `c1rm + 0.70 × (demoE1rm − c1rm)`. → Proposal: `recalibrate` (**checked by default**).
     - **Deterministic Rules (within ±10%)**:
       - _Straight sets_:
         - **Success**: every prescribed set completed at prescribed weight (±2.5 kg), `actualReps ≥ targetReps`, and `actualRpe ≤ targetRpe`. → Proposal: `progress` (`c1rm + increment`, **checked by default**).
         - **Regression**: worst set (highest RPE, tie-broken by fewest reps) at prescribed weight (±2.5 kg) missed reps (`actualReps < targetReps`) or overshot RPE (`actualRpe > targetRpe`). → Proposal: `reset_recommended` (`c1rm × 0.90`, **unchecked by default**).
         - **Hold**: missing RPE, off-prescription weight, or deload week → no proposal (or informational `hold`).
       - _Top set + back-off_:
         - Only the **top set** judges success/regression using the same criteria above (back-offs never block progression or trigger resets).
       - _Deload weeks_:
         - Deload sessions do **not** propose increments or regression resets (only `recalibrate` if a massive >±10% qualifying lift is logged, or `seed` on cold start).
   - **Multiple `drivesProgression = true` slots for the same exercise in one routine**:
     - Evaluate each slot against its own prescription; precedence order if they differ: `seed` > `recalibrate` > `progress` > `reset_recommended` > `hold`.
3. **User Confirmation on `WorkoutSummarySheet`**:
   - Displays all generated proposals in a **Calibration / c1RM Updates** section:
     - Each row shows: Exercise name, Reason badge (`Calibrated` / `Progressed` / `Recalibrated` / `Missed Target — Reset?`), `old c1RM → new c1RM` (and delta), and an **Accept / Skip toggle**.
     - `seed`, `progress`, and `recalibrate` default to **ON** (checked).
     - `reset_recommended` defaults to **OFF** (unchecked) so one fatigued session never silently drops `c1RM`, while giving a one-tap opt-in reset when the user feels stalled.
   - Clicking **Done / Save** commits _only_ the accepted proposals via `commitProgressionProposals(workoutId, acceptedProposals)` in a single Dexie transaction (and stamps `lastWorkoutId` for idempotency).
   - Dismissing without confirming or skipping all leaves `c1RM` unchanged.

#### Always-Available Manual `c1RM` Control

- On `ExerciseDetailsPage.vue` (and accessible from `WorkoutPreviewSheet.vue`), display the exercise's current `c1RM` with:
  - Direct edit (set any value or clear back to cold start).
  - Quick **"Reset −10%"** button (with confirmation).

---

### Module 6: Simplified Adherence & Analytics

- **Adherence Formula**:
  $$\text{adherence} = \text{round}\!\left(\frac{\min(\text{completedPrescribedSets},\ \text{totalPrescribedSets})}{\text{totalPrescribedSets}} \times 100\right)$$
  - Only prescribed sets count toward the denominator.
  - Leaving prescribed sets uncompleted lowers the score proportionally.
  - Extra/unplanned sets neither penalize nor push the score above 100%.
  - Weight, rep, and RPE deviations do **not** affect adherence.
  - If a workout has 0 prescribed sets (e.g. ad-hoc), adherence is omitted (`null`).
- **Summary Sheet UI**:
  - Keeps the circular adherence gauge (green ≥ 90, amber 75–89, red < 75), workout stats (duration, sets, volume), PR highlights, and the new interactive **c1RM Proposals** confirmation list.
  - Removes the "Why not 100%?" penalty breakdown.
- **Analytics Charts (Unchanged core, simplified dependencies)**:
  - Continue reading global `DEFAULT_RPE_MATRIX` + `bodyweightAt` for e1RM charts and PRs.
  - Mesocycle bucketing continues to work for `block` plans (and groups by deload cycles for `dup` plans if `deloadEveryNWeeks` is set).

---

## 4. Data Model & Migration Plan (Dexie v12)

A single Dexie v12 migration transforms existing user data cleanly:

1. **`exercises`**: Strip `rpeMatrix` property from all stored records.
2. **`progressionStates`**: Strip `regressionStreak`, `resetPending`, and `doubleRepCursor` from all stored records (preserving `c1rm`, `lastWorkoutId`, `updated_at`).
3. **`routines`**: Migrate every slot's `RoutineExerciseConfig`:
   - `topset_backoff` → `setStructure: 'topset_backoff'`, copy `topSetTargetReps → targetReps`, `topSetTargetRpe → targetRpe`, `backOffSets`, `percentageDrop`, set `backOffReps = targetReps`; drop `backOffRpe`.
   - `linear` → `setStructure: 'straight'`, keep `targetSets`, `targetReps`, `targetRpe`.
   - `double` → `setStructure: 'straight'`, set `targetReps = maxReps`, keep `targetSets`, `targetRpe`.
   - `none` → `setStructure: 'straight'`, set `drivesProgression: false`.
   - For all others: set `drivesProgression: true`.
   - Set `periodized = !(lockedFields?.length > 0)`.
   - Strip `progressionModel`, `progressionParams`, `rpeCeiling`, `fatigueReduction`, `fatigueReductionUnit`, `lockedFields`, and vestigial top-level mirror fields.
4. **`plans`**:
   - Plans with non-empty `mesocycle` → `periodizationMode: 'block'`, convert each `{ focus }` week to a full `FocusProfile` using the default preset for that focus.
   - Plans without `mesocycle` → `periodizationMode: 'none'`.
   - Initialize `deloadEveryNWeeks: null` and optional `routineFocuses: Record<routineId, FocusProfile>` for `dup` mode.
5. **Backups & Seeds**:
   - Update `src/db/backup.ts` normalization so older backup files migrate through the exact same mapping on import.
   - Update `src/db/seed.ts` and `src/db/devSeed.ts` to use the new clean types.
   - Bump `SNAPSHOT_VERSION` in `src/composables/workoutPersistence.ts`.

---

## 5. Step-by-Step Implementation Roadmap

This work is designed to be executed incrementally in **6 self-contained phases**, each leaving `yarn type-check` and `yarn test:unit` green:

1. **Phase 1 — Teardown & Data Schema (v12)**
   - Delete removed engine/UI files (`fatigue.ts`, `ExerciseRpeMatrixEditor.vue`, `LockToggle.vue`, matrix learning).
   - Update `src/db/types.ts`, add Dexie v12 migration in `src/db/db.ts`, update `repository.ts`, `backup.ts`, `seed.ts`, and `devSeed.ts`.
2. **Phase 2 — Core Engine Rebuild (Pure Modules)**
   - Rebuild `periodization.ts` (None / Block / DUP + Focus Profiles), `prescription.ts` (straight + provisional top-set/back-off), `evaluation.ts` (single loop → `ProgressionProposal[]`), and `state.ts` (minimal `c1RM` + catch-up + `commitProgressionProposals`).
   - Write comprehensive unit + full-loop integration tests (`loop.spec.ts`).
3. **Phase 3 — Planning UI (Plans, Routines & Exercise Config)**
   - Update `MesocycleSheet.vue` / `PlanDetailsPage.vue` to support `none` / `block` / `dup` modes, editable Focus Profiles, and DUP deload intervals.
   - Simplify `ExerciseConfigSheet.vue` (`setStructure`, `drivesProgression`, `periodized`, single `targetRpe`, explicit `backOffReps`).
   - Add manual `c1RM` edit & `−10% Reset` controls to `ExerciseDetailsPage.vue`.
4. **Phase 4 — Active Workout & Live Back-Off Derivation**
   - Wire `useActiveWorkout.ts` & `useWorkoutTracker.ts` to the read-only `prescribeWorkout` and live top-set → back-off weight recalculation.
   - Clean up `WorkoutCalculatorPanel.vue` (remove fatigue toggle) and `WorkoutPreviewSheet.vue` (remove fatigue & pending-reset banners; show active Focus Profile).
5. **Phase 5 — Summary Sheet Confirmation & Simplified Adherence**
   - Simplify `computeAdherence` in `src/analytics/summary.ts` and remove breakdown UI in `SummaryHero.vue`.
   - Rebuild `CalibrationSummary.vue` + `WorkoutSummarySheet.vue` with interactive per-exercise Accept/Skip toggles and transactional commit on confirm.
6. **Phase 6 — Documentation, Polish & Release**
   - Update all affected docs under `yafa-pwa/docs/` (concepts, data-model, planning, execution, evaluation) to match the new engine.
   - Update `public/releases.json`, run full test suite, type-check, lint, and format.

---

## 6. Engineering Standards, Testing & Session Workflow

### Code Quality & Modularity

- Optimize for **small, single-purpose modules** with explicit inputs/outputs and minimal coupling (`src/engine/` remains 100% pure with zero Vue or Dexie dependencies; `service.ts` is the sole DB orchestrator).
- Delete dead code, unused types, and obsolete helpers aggressively during teardown rather than leaving compatibility shims behind (the one intentional seam is `resolveRpeMatrix` in `matrix.ts`).

### Pragmatic Testing

- Focus tests on **high-value invariants and real user flows**:
  - Data migration (v12) and backup normalization.
  - Pure engine core: Focus Profile resolution (None / Block / DUP + deloads), prescription math (straight, top-set/back-off, bodyweight offset), evaluation proposals, and the full end-to-end loop (`loop.spec.ts`).
  - Critical live-tracking rules (top-set → back-off derivation, cold-start governor, proposal commit idempotency).
- **Avoid test bloat**: do not write redundant unit tests for trivial wrappers, static configs, or thin UI pass-throughs.

### UX Priority & Raising Issues (`docs/tickets/`)

- **UX comes first**: every flow (configuring Block vs. DUP, toggling `drivesProgression` / `periodized`, seeing live back-off weights update after a top set, confirming/skipping `c1RM` proposals on the summary sheet) should feel obvious, low-friction, and mobile-first.
- **Challenge questionable details**: whenever something during implementation feels inconsistent, confusing, or overcomplicated from a UX or domain standpoint, flag it explicitly and log a short ticket in `yafa-pwa/docs/tickets/<slug>.md` (problem, why it matters, proposed options) so we can resolve it deliberately instead of burying compromises in code.

### Recommended Session Split

To keep context sharp and prevent drift across a large refactor, execute the roadmap across **4–5 focused sessions**, referencing this spec (`docs/engine-rework-spec.md`) at the start of each:

| Session       | Scope                                                                | Why Group Together                                                                                                                                                                                                                     |
| :------------ | :------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Session 1** | **Phase 1 + Phase 2** _(Teardown, Dexie v12, & Pure Engine Rebuild)_ | Schema changes and pure engine modules move in lockstep; ends with a clean, tested engine core and green `yarn type-check` / `yarn test:unit` (updating broken call sites minimally or stubbing where Phase 3–5 UI will replace them). |
| **Session 2** | **Phase 3** _(Planning UI: Block/DUP, Exercise Config, Manual c1RM)_ | Focused entirely on planning & configuration UX (`MesocycleSheet`, `PlanDetailsPage`, `ExerciseConfigSheet`, `ExerciseDetailsPage`).                                                                                                   |
| **Session 3** | **Phase 4** _(Active Workout, Live Back-Offs, Preview & Calculator)_ | Focused entirely on execution-time UX (`useActiveWorkout`, `useWorkoutTracker`, `WorkoutPreviewSheet`, `WorkoutCalculatorPanel`).                                                                                                      |
| **Session 4** | **Phase 5** _(Summary Sheet Confirmation & Simplified Adherence)_    | Focused on post-workout UX (`summary.ts`, `SummaryHero`, `CalibrationSummary`, `WorkoutSummarySheet`).                                                                                                                                 |
| **Session 5** | **Phase 6** _(Docs Sync, Cleanup, Tickets Review & Release)_         | Final pass over `yafa-pwa/docs/`, `releases.json`, any open `docs/tickets/`, and full verification.                                                                                                                                    |
