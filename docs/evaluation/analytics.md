---
title: Analytics
aliases: [Analytics, Adherence, Workout Summary, PRs, Charts]
tags: [yafa/evaluation]
area: evaluation
order: 2
updated: 2026-12-14
---

# Analytics

Everything in `src/analytics/` is a **read-only view over history**. The firewall invariant comes first because it shapes the whole module: [[concepts#Adherence|adherence]] scores, PRs, and chart aggregations **never feed progression** — `c1RM` moves only through user-confirmed proposals in [[applying-results]] or explicit manual edits. Analytics may reuse pure engine _math_ (`resolveRpeMatrix`, `impliedE1rm`, `isQualifyingSet`, `peakImpliedE1rm`, `bodyweightOffsetKg`) but never engine _state transitions_.

## Chart pipeline

```mermaid
flowchart LR
    HIST["workouts / measurements<br/>(Dexie)"] --> COMPUTE["computeWorkoutSeries /<br/>computeMeasurementSeries<br/>(pure aggregation)"]
    CONFIG["AnalyticsChartConfig<br/>(sourceKind, metric, bucket)"] --> BUILD["buildChartSeries<br/>(loads data, applies timeframe)"]
    COMPUTE --> BUILD
    BUILD --> CHART["AnalyticsChart.vue<br/>(Chart.js Bar / Line)"]
    BUILD --> CSV["buildChartCsv<br/>(per-chart CSV export)"]
```

- **Config** — `AnalyticsChartConfig` ([[data-model#Key types|data-model]]): a source (`global` | `muscle` | `exercise` | `measurement`), a metric (`workouts` | `sets` | `reps` | `volume` | `e1rm` | `value`), and a bucket (`session` | `week` | `month` | `mesocycle`). CRUD + drag-ordering in `src/db/analyticsCharts.ts`.
- **Aggregation core** — `computeWorkoutSeries` (`src/analytics/compute.ts`), pure: buckets history, computes the metric per bucket, omits empty buckets (never zero-fills). e1RM buckets take the **max** qualifying [[concepts#Implied e1RM|implied e1RM]] via `resolveRpeMatrix(exercise.id)` — for bodyweight exercises each set is first lifted to total load with that **workout's** bodyweight (`pickBodyweightAt`, see [[bodyweight]]), so plotted e1RMs track true capacity. Muscle-scoped charts attribute work fractionally: `DIRECT_MULTIPLIER` (1.0) for primary muscles, `INDIRECT_MULTIPLIER` (0.5) for secondary. Measurement charts average entries per bucket (`computeMeasurementSeries`, `compute.ts`).
- **Loader** — `buildChartSeries(config, timeframe)` (`src/analytics/service.ts`) is the only Dexie-touching analytics layer: applies the trailing-window timeframe, resolves the active plan's cycle for mesocycle bucketing via `activeMesocycleSpec` (supports both `block` plans using `mesocycle.length` and `dup` plans with `deloadEveryNWeeks > 0`), and dispatches to the pure core.
- **Rendering** — `AnalyticsChart.vue` (tree-shaken Chart.js; stacked bars show direct solid / indirect translucent; tooltips get a "full math" breakdown from `presentation.ts`, rendering bodyweight best sets as `added + offset BW`). `AnalyticsPage.vue` hosts the chart list in a `liveQuery` so charts update as data changes, with a persisted global timeframe toggle.

## Workout summary, adherence and PRs

Built by `buildWorkoutSummary` (`src/analytics/service.ts`) → `computeWorkoutSummary` (`src/analytics/summary.ts`), **before** the workout persists — ordering owned by [[workout-tracking#Finish & confirmation ordering|workout-tracking]]. Rendered by `WorkoutSummarySheet.vue` (`SummaryHero.vue`, `PrHighlights.vue`, and interactive `CalibrationSummary.vue`).

### Simplified adherence

`computeAdherence(workout, plannedCounts)` (`src/analytics/summary.ts`) computes a clean prescribed-set completion ratio:

$$\text{score} = \text{round}\!\left(\frac{\min(\text{completedPrescribedSets},\ \text{totalPrescribedSets})}{\text{totalPrescribedSets}} \times 100\right)$$

- Only prescribed sets count toward `totalPrescribedSets` (per exercise, capped at `min(logged, planned)` so extra sets on one exercise cannot compensate for skipped sets on another).
- Skipping prescribed sets lowers the score proportionally.
- Extra/unplanned sets neither penalize nor push the score above 100%.
- Weight, rep, and RPE deviations do **not** affect adherence (all legacy penalty weights and the "Why not 100%?" breakdown UI were removed).
- If a workout has `0` prescribed sets (e.g. an ad-hoc session), `computeAdherence` returns `null` and `SummaryHero.vue` omits the circular gauge.
- Gauge color bands in `SummaryHero.vue`: green `≥ 90`, amber `75–89`, red `< 75`.

### Personal records (PRs)

`detectPrs` (internal, `src/analytics/summary.ts`):

- **e1RM PR**: the session's `peakImpliedE1rm` (qualifying sets only) beats every prior session's best qualifying set. Comparison runs in **total-load space** with **each session's own workout-time bodyweight** (`pickBodyweightAt`), so logging a new bodyweight never creates or destroys past PRs ([[bodyweight]]); the reported PR weight converts back to added weight.
- **Volume PR**: session tonnage (`sum(actualWeight × actualReps)`) beats every prior session for that exercise.
- History deliberately excludes the current session (`workouts.filter(w => w.id !== workout.id)`).

### Interactive c1RM proposals

Alongside the read-only summary metrics, `WorkoutSummarySheet.vue` displays the `ProgressionProposal[]` returned by `evaluateWorkout` in `CalibrationSummary.vue`, where each exercise has an Accept/Skip toggle before committing — see [[applying-results]].

## History and routine stats

- `groupByWeek` (`src/analytics/history.ts`) — week-of-month grouping for `WorkoutHistoryPage.vue` (display-only).
- `computeRoutineStats` (`src/analytics/routineStats.ts`) — per-routine this-week count and "last performed" label; drives the dashboard's weekly-target indicator.
- `presentation.ts` — pure labels/titles/tooltip text; chart type selection (`chartTypeFor`: bar, stacked bar, or line).

## CSV export

Any chart exports to CSV (`AnalyticsChartCard.vue` → `buildChartCsv`, `src/analytics/chartCsv.ts`): the file lists the chart's configuration, a per-period value table whose columns adapt to the chart type (stacked bars get Direct/Indirect/Total; e1RM lines get best-set context), and a step-by-step guide (`chartGuideLines`, `chartCsvText.ts`) for rebuilding the chart in Excel or Google Sheets. Exports always span full history while keeping the configured bucket; units follow the user's display units.

## Key functions

| Function                   | File                            | Note                                             |
| -------------------------- | ------------------------------- | ------------------------------------------------ |
| `computeWorkoutSeries`     | `src/analytics/compute.ts`      | Pure bucket/metric aggregation                   |
| `computeMeasurementSeries` | `src/analytics/compute.ts`      | Bucket-averaged measurements                     |
| `activeMesocycleSpec`      | `src/analytics/service.ts`      | Block or DUP-deload cycle spec for bucketing     |
| `buildChartSeries`         | `src/analytics/service.ts`      | Dexie loader + timeframe window                  |
| `buildWorkoutSummary`      | `src/analytics/service.ts`      | Summary loader (excludes current session)        |
| `computeWorkoutSummary`    | `src/analytics/summary.ts`      | Duration / sets / volume / adherence / PRs       |
| `computeAdherence`         | `src/analytics/summary.ts`      | Prescribed-set completion ratio (analytics-only) |
| `detectPrs` (internal)     | `src/analytics/summary.ts`      | e1RM (total-load) + volume PRs                   |
| `buildChartCsv`            | `src/analytics/chartCsv.ts`     | Config + table + rebuild guide                   |
| `computeRoutineStats`      | `src/analytics/routineStats.ts` | Dashboard weekly stats                           |
