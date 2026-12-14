# YAFA - Yet Another Fitness App

![Yafa Logo](./public/favicon.svg)

**YAFA** is an offline-first, RPE-based workout companion built for lifters who want predictable autoregulation and complete control over their training — not a canned program, not gamified.

For Version 1 (V1), the primary focus is **strength and hypertrophy progression** (Powerbuilding).

---

## 🏋️ Core Philosophy

Instead of rigid percentage templates or opaque black-box heuristics, YAFA is built around a **small, orthogonal, transparent workout engine**:

- **One strength anchor, one progression loop**: Every exercise has a single persisted `c1RM` (calculative 1RM, in total-load space).
- **The lifter is always in control of `c1RM`**: Post-workout evaluation produces **proposals** rather than silent mutations. You confirm or skip every `c1RM` update on the summary sheet, and can edit, reset (−10%), or clear `c1RM` manually at any time.
- **Periodization owns rep & RPE emphasis**: Plans support **None**, **Block**, or **DUP** periodization using customizable **Focus Profiles** (`targetReps`, `targetRpe`, deload volume scaling), and each routine slot opts in or out with a single `periodized` switch.
- **Live performance drives in-session back-offs**: Top-set + back-off exercises derive back-off weights live from the **actual top set logged in that session**.
- **Strict analytics firewall**: Adherence, PRs, and charts are read-only views over history and never mutate `c1RM`.

---

## ⚙️ Workout Engine Architecture

YAFA's engine separates concerns into pure, Vue-free, independently testable modules (`src/engine/`) behind a thin Dexie orchestration layer (`src/engine/service.ts`). For deep technical documentation anchored to symbols and invariants, see [docs/index.md](./docs/index.md).

### Core Concepts: `c1RM` vs. Implied `e1RM`

- **`c1RM` (calculative 1RM)**: The single persistent planning anchor per exercise (stored in **total-load space** = added weight + bodyweight share, kept **unrounded**). Every prescribed weight derives from `c1RM × matrixPct(reps, targetRpe)` minus any bodyweight offset, rounded to `0.1 kg`.
- **Implied / Demonstrated `e1RM`**: Computed from a logged set as `totalWeight ÷ matrixPct(reps, rpe)`. Used for analytics charts, PRs, live mid-session tools, and >±10% catch-up recalibration proposals — never used directly for prescriptions.
- **Qualifying Sets**: Sets with `RPE ≥ 8`, `1 ≤ reps ≤ 10`, and positive total load. Only qualifying sets drive catch-up recalibrations and e1RM PRs/charts (cold-start seeding prefers qualifying sets and falls back to any usable set with RPE).

### Global RPE Matrix & Weight Math

- YAFA uses a single global RTS-based **RPE matrix** covering **reps 1–15 × RPE 6.0–10.0** (in `0.5` steps), viewable read-only under **Settings**.
- Lookups match integer rep rows exactly, interpolate linearly on the RPE axis, and clamp at grid boundaries (no extrapolation).
- **Bodyweight Exercises**: Exercises can specify a `bodyweightFactor` (0–100%). Stored set weights are always **added weight** (`0` = bodyweight, negative = assistance), while `c1RM` and e1RMs live in **total-load space**. Editing `bodyweightFactor` transactionally re-bases `c1RM` so prescribed added weights stay continuous.

---

## 📈 Set Structures & Unified Progression

Each routine slot embeds a clean flat config with **two set structures** and **two opt-in switches**:

1. **Straight Sets (`straight`)**:
   - Prescribes `targetSets` working sets at `(targetReps, targetRpe)`.
   - **Cold start**: Completing Set 1 auto-fills remaining empty rows from its implied e1RM.
   - **Green-dot represcription**: If a logged set shifts the implied weight for the next pending set by more than ±2.5 kg, a clickable green dot offers a today-only load adjustment (never touches `c1RM`).
   - **Evaluation**: Hit every prescribed set at prescribed weight (±2.5 kg), `actualReps ≥ targetReps`, and `actualRpe ≤ targetRpe` → proposes **`progress`** (`c1RM + weightIncrement`, flat kg or compounding %). If the worst set misses reps or overshoots RPE at prescribed weight → proposes **`reset_recommended`** (−10%, unchecked by default).
2. **Top Set + Back-Off (`topset_backoff`)**:
   - Prescribes 1 top set at `(targetReps, targetRpe)` plus `backOffSets` sets at explicit `backOffReps` (no target RPE).
   - **Live Back-Off Derivation**: Before the top set is logged, back-off rows show provisional weights (`−percentageDrop` from the prescribed top set). The instant you complete or edit the top set, all incomplete back-off rows recalculate automatically from your **actual logged top-set total load** (already-completed back-offs are never overwritten).
   - **Evaluation**: Only the **top set** judges success or regression; back-offs never block progression or trigger resets.
3. **Slot Toggles**:
   - **`drivesProgression`** (default on): Turn off for accessories or secondary slots that should still read `c1RM` for prescribed weights without generating progression or reset proposals.
   - **`periodized`** (default on when the plan is periodized): Opts the slot into active plan periodization. When off, plan periodization — including deload weeks — leaves the slot strictly untouched.

---

## ✅ Post-Workout Evaluation & User-Confirmed `c1RM` Updates

Finishing a workout never silently rewrites your training maxes:

1. **Pure Read-Only Evaluation**: After the workout saves, the engine evaluates every `drivesProgression` slot against its **original prescription** (at workout-start periodization and bodyweight) and generates at most one `ProgressionProposal` per exercise:
   - **Calibrated (`seed`, checked by default)**: Cold-start seed from the best qualifying set (relaxed fallback).
   - **Recalibrated (`recalibrate`, checked by default)**: If corroborated demonstrated e1RM diverges from `c1RM` by more than **±10%**, proposes closing **70%** of the gap in one move (takes precedence over normal rules).
   - **Progressed (`progress`, checked by default)**: Adds `weightIncrement` (kg or %) on a non-deload win.
   - **Missed Target — Reset? (`reset_recommended`, unchecked by default)**: Proposes a **−10%** drop on a non-deload miss so one bad day never silently lowers `c1RM`, while keeping a reset one tap away.
   - **Deload Weeks**: Suppress normal increments and reset recommendations (only `seed` or >±10% `recalibrate` can propose).
2. **Confirm on Summary Sheet**: Review every proposal with an **Accept / Skip** toggle and tap **Save & Done** to commit only accepted updates transactionally (or dismiss to leave all `c1RM`s unchanged).
3. **Manual Control Anytime**: Edit `c1RM`, tap **Reset −10%**, or clear back to cold start directly from any Exercise Details page or the Workout Preview sheet.

---

## 📅 Periodization (None, Block & DUP)

Plans support three periodization modes in `MesocycleSheet`:

- **None**: Every slot uses its own configured sets, reps, and RPE.
- **Block**: An ordered cycle of weeks (`FocusProfile[]`) — e.g. Hypertrophy → Strength → Peaking → Deload — with customizable reps, RPE, and volume multiplier per week, plus manual current-week override (with optional Monday alignment).
- **DUP (Daily Undulating Periodization)**: Each routine owns an ordered repeating rotation of `FocusProfile[]` (e.g. _Full Body_ undulating `Hypertrophy → Strength → Peaking` across consecutive sessions, with tap-to-set next session focus), plus optional periodic deload weeks (`deloadEveryNWeeks`) that preserve the current rotation step's working reps while easing RPE (`6.5`) and halving set volume (`0.5×`, min 1 set) without skipping a rotation step.
- **Per-Exercise Focus Overrides**: Periodized exercises hide plan-owned `Reps` and `Target RPE` in `ExerciseConfigSheet`, and optionally allow setting custom rep targets per focus (`Hypertrophy` / `Strength` / `Peaking`) when a specific lift needs its own rep range.

---

## 📊 Analytics & Simplified Adherence

- **Adherence Score**: Simple prescribed-set completion ratio (`completedPrescribedSets / totalPrescribedSets × 100`, capped at 100% per exercise; omitted on ad-hoc workouts with 0 prescribed sets). Extra sets and weight/rep/RPE differences do not penalize adherence.
- **Personal Records**: Tracks **e1RM PRs** (total-load space using workout-time bodyweight) and **Volume PRs** against prior history.
- **Custom Charts & CSV Export**: Configure global, muscle-group, exercise, or body-measurement charts bucketed by session, week, month, or mesocycle/deload cycle, and export any chart to CSV with an Excel/Sheets rebuild guide.

---

## 💾 Data, Backup & Restore

YAFA is **offline-first** — everything lives in IndexedDB on the device. A single portable **`backup.json`** is the way to safeguard or move it.

- **Export** writes one `backup.json` holding exercises, routines, plans, workouts, body measurements, analytics charts, `progressionStates`, and portable settings (theme, units, chart timeframes).
- **Import** is a **non-destructive, idempotent merge** that automatically migrates older pre-v13 backups into the current schema on import without duplicating or deleting local-only data.
- **Resilient workouts**: Backups also include a name-keyed raw fallback (`exercise name → [{ timestamp, reps, weight, rpe }]`). If structured workouts can't be restored, YAFA reconstructs missing exercises and rebuilds **one workout per calendar day** under an unknown routine.
