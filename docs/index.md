---
title: YAFA Architecture
aliases: [Architecture Map, MOC, Documentation Index]
tags: [yafa/moc]
area: shared
order: 0
updated: 2026-12-14
---

# YAFA Architecture — Map of Content

This doc set explains **how yafa-pwa works under the hood**: the data model, the planning surface, the workout engine, and everything that happens after a set is logged. Every claim is anchored to code by function name and file path.

**Boundary with the [README](../README.md):** the README owns the philosophy, feature narrative, and user-facing behavior. These docs own code anchoring, data flow, orderings, and invariants. Read the README first if you're new to the domain concepts; read [[concepts]] for the precise vocabulary.

## System at a glance

YAFA is an **offline-first PWA** (Vue 3 Composition API, TypeScript, Dexie/IndexedDB, Tailwind v4). All domain data lives in IndexedDB on the device; an in-progress workout is snapshotted to localStorage. The heart of the app is a **pure, Vue-free workout engine**: every prescribed weight derives from a single per-exercise planning anchor ([[concepts#c1RM|c1RM]]) through the global [[concepts#RPE matrix|RPE matrix]], and every finished session produces **user-confirmable c1RM proposals** rather than silent mutations.

```mermaid
flowchart TD
    subgraph UI["UI — src/components"]
        DASH["Dashboard.vue"]
        SHEETS["Sheets: Preview / Tracker / Summary / Config"]
    end
    subgraph COMP["Composables — src/composables"]
        UAW["useActiveWorkout"]
        UWT["useWorkoutTracker"]
    end
    subgraph ENGINE["Engine — src/engine"]
        SVC["service.ts<br/>(only Dexie-touching engine file)"]
        PURE["pure modules<br/>periodization / prescription / evaluation / state /<br/>matrix / bodyweight / adjustment / calculator / comparison"]
    end
    subgraph DATA["Data — src/db"]
        DB["db.ts (Dexie schema)"]
        REPO["repository.ts (CRUD)"]
    end
    subgraph ANALYTICS["Analytics — src/analytics"]
        AGG["compute / summary / service"]
    end
    UI --> COMP
    COMP -->|"prescribeWorkout / evaluateWorkout / commitProgressionProposals"| SVC
    SVC --> PURE
    SVC -->|"reads/writes"| DB
    UI -->|"CRUD via"| REPO
    REPO --> DB
    ANALYTICS -->|"reads history"| DB
    UI -->|"charts / summary"| ANALYTICS
```

The dependency rule from CLAUDE.md: engine functions stay pure (everything injectable), all DB access goes through `repository.ts` or `service.ts`, composables hold Vue-specific logic only.

## The exercise lifecycle

One exercise's journey through a training session — each stage is owned by one doc:

```mermaid
flowchart LR
    NORM["normalizeSlotConfig"] --> PER["resolveFocusProfile +<br/>applyFocusProfile"]
    PER --> PRESC["prescribeExercise<br/>(read-only)"]
    PRESC --> EXEC["UI execution<br/>(live back-offs + green dot)"]
    EXEC --> EVAL["evaluateWorkoutPure<br/>(ProgressionProposal[])"]
    EVAL --> CONFIRM["WorkoutSummarySheet<br/>(user Accept / Skip)"]
    CONFIRM --> COMMIT["commitProgressionProposals<br/>(transactional)"]
```

| Stage                    | Function                                                        | Owning doc                |
| ------------------------ | --------------------------------------------------------------- | ------------------------- |
| Config resolution        | `normalizeSlotConfig`                                           | [[progression-models]]    |
| Periodization & focus    | `resolveFocusProfile`, `applyFocusProfile`                      | [[mesocycles]]            |
| Bodyweight offset        | `bodyweightOffsetKg`, `liftSets`                                | [[bodyweight]]            |
| Prescription             | `prescribeExercise`, `deriveBackoffWeight`                      | [[prescription-pipeline]] |
| Slot alignment           | `prescribeWorkout` slot-aligned array contract                  | [[slot-alignment]]        |
| Execution & live updates | `syncBackoffsFromTopSet`, `proposeSetAdjustment`                | [[workout-tracking]]      |
| Evaluation & proposals   | `evaluateWorkoutPure`, `evaluateSlot`, `catchUpC1rm`            | [[applying-results]]      |
| Proposal confirmation    | `commitProgressionProposals`, `applyProposalToState`            | [[applying-results]]      |
| RPE matrix & e1RM math   | `resolveRpeMatrix`, `matrixPct`, `impliedE1rm`                  | [[rpe-matrix]]            |
| Post-hoc analysis        | `computeWorkoutSummary`, `computeAdherence`, `buildChartSeries` | [[analytics]]             |

The best single code reference for the full wiring is the integration harness `src/engine/__tests__/loop.spec.ts`, which exercises prescribe → evaluate → confirm/commit across cold start, progression, recalibration, deloads, DUP, and bodyweight offsets without Dexie.

## Reading paths

**Foundations**

1. [[concepts]] — the vocabulary (c1RM, Focus Profile, qualifying set, progression proposal, …)
2. [[data-model]] — Dexie schema (v13), entities, repository invariants
3. [[backup-restore]] — export/import, v13 migration normalization, and the raw-workout recovery fallback

**Planning** — what the user configures

1. [[plans-and-routines]] — Plan → Routine → exercise slot hierarchy and config resolution
2. [[progression-models]] — Set structures (`straight` / `topset_backoff`), `drivesProgression`, `periodized`, and slot defaults
3. [[mesocycles]] — Periodization modes (`none` / `block` / `dup`), Focus Profiles, and deloads
4. [[rpe-matrix]] — The global RTS RPE matrix, weight math, qualifying sets, and the `resolveRpeMatrix` extensibility seam

**Execution** — what happens when you train

1. [[prescription-pipeline]] — Read-only preview and prescribe, straight sets, provisional back-offs, cold start
2. [[slot-alignment]] — Why prescriptions and tracker cards stay slot-aligned (never collapsed by exercise id)
3. [[workout-tracking]] — The running workout: live top-set → back-off derivation, cold-start governor, green dot, snapshots
4. [[bodyweight]] — The added↔total weight model for bodyweight exercises

**Evaluation** — what happens after you train

1. [[applying-results]] — Post-workout evaluation, `ProgressionProposal[]`, catch-up, and user-confirmed commits
2. [[analytics]] — Charts, simplified prescribed-set adherence, PRs, CSV export

## UI surface map

The only place this doc set enumerates UI components — topical docs reference them from here.

| Component                                                                                 | Purpose                                                              | Owning doc                |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | ------------------------- |
| `Dashboard.vue`                                                                           | Home hub: start workout, active-plan routines, quick nav             | [[workout-tracking]]      |
| `PlansPage.vue` / `PlanDetailsPage.vue`                                                   | Browse/activate plans, periodization summary & entry point           | [[plans-and-routines]]    |
| `RoutineDetailsPage.vue`                                                                  | Exercise slots, drag-reorder, slot badges, config entry              | [[plans-and-routines]]    |
| `ExerciseConfigSheet.vue`                                                                 | Set structure picker, targets, `drivesProgression` & `periodized`    | [[progression-models]]    |
| `MesocycleSheet.vue` / `FocusProfileEditor.vue` / `MesocycleChart.vue`                    | Periodization mode (`none`/`block`/`dup`), editable Focus Profiles   | [[mesocycles]]            |
| `ExerciseDetailsPage.vue` / `ExerciseC1rmCard.vue`                                        | Exercise history, analytics, manual c1RM edit / −10% reset / clear   | [[applying-results]]      |
| `ExerciseFormSheet.vue`                                                                   | Exercise editor: muscles, notes, bodyweight involvement              | [[bodyweight]]            |
| `WorkoutPreviewSheet.vue`                                                                 | Read-only prescription preview, active Focus Profile, manual c1RM    | [[prescription-pipeline]] |
| `WorkoutBottomSheet.vue`                                                                  | Minimizable running-workout shell (Tracker/Calculator pager)         | [[workout-tracking]]      |
| `WorkoutTrackerPanel.vue` / `WorkoutTrackerCard.vue` / `WorkoutSetRow.vue`                | Set logging rows, provisional back-off badges, green-dot badges      | [[workout-tracking]]      |
| `ReprescriptionPopover.vue`                                                               | Green-dot proposal UI (straight sets)                                | [[workout-tracking]]      |
| `WorkoutCalculatorPanel.vue`                                                              | Solve-for-the-third calculator, live effective e1RM                  | [[workout-tracking]]      |
| `summary/WorkoutSummarySheet.vue` (+ `SummaryHero`, `PrHighlights`, `CalibrationSummary`) | Post-workout summary + interactive Accept/Skip c1RM proposal commits | [[applying-results]]      |
| `AnalyticsPage.vue` / `AnalyticsChart.vue` / `AnalyticsChartCard.vue`                     | Configurable charts, CSV export                                      | [[analytics]]             |
| `MeasurementsPage.vue`                                                                    | Body measurement tracking (incl. the system Bodyweight type)         | [[data-model]]            |
| `ImportExportSheet.vue`                                                                   | Backup export/import with merge preview                              | [[backup-restore]]        |
| `SettingsPage.vue` / `RpeMatrixTable.vue`                                                 | Theme, units, read-only global RPE matrix display, danger zone       | [[rpe-matrix]]            |
| `AppBottomSheet.vue` / `ConfirmDialog.vue` / `NumericKeypad.vue`                          | Shared primitives (drag-dismiss sheet, confirms, keypad)             | —                         |

Routes live in `src/router/index.ts`: `/` dashboard, `/plans(/:id)`, `/routines/:id`, `/exercises(/:id)`, `/analytics`, `/measurements`, `/history`, `/settings`, `/install`.

## Maintenance

- **References:** code is cited by symbol name + file path, never line numbers. When updating a doc, verify the symbol still exists (`rg -n "<symbol>" <path>`) and bump `updated` in the frontmatter.
- **Constants:** cited by name with the current value in parentheses ("`CATCHUP_THRESHOLD` (currently 10%)") so a tuning change doesn't silently falsify prose. All tuning values live in `src/engine/constants.ts`.
- **Verification:** wikilink targets must match a filename or alias (escape `|` as `\|` inside tables); Mermaid blocks use only Obsidian-bundled diagram types (`flowchart`, `sequenceDiagram`, `stateDiagram-v2`, `erDiagram`, `classDiagram`).
