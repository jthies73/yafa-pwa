import { describe, it, expect } from "vitest";
import type { Exercise, Set as LoggedSet, Workout } from "../../db/types";
import { computeWorkoutSummary, type SummaryInput } from "../summary";

// A "perfect" set by default — hits its target reps, weight and RPE (0 penalty).
let nextId = 0;
const set = (overrides: Partial<LoggedSet> = {}): LoggedSet => ({
  id: `set-${++nextId}`,
  timestamp: ++nextId,
  targetReps: 5,
  actualReps: 5,
  targetWeight: 100,
  actualWeight: 100,
  targetRpe: 8,
  actualRpe: 8,
  failure: false,
  ...overrides,
});

const workout = (
  exercises: { exerciseId: string; sets: LoggedSet[] }[],
): Workout => ({
  id: "w1",
  routineId: "r",
  startTime: 1000,
  endTime: 2000,
  exercises,
});

const input = (
  exercises: { exerciseId: string; sets: LoggedSet[] }[],
  plannedCounts: Record<string, number>,
): SummaryInput => ({
  workout: workout(exercises),
  history: [],
  exercisesById: new Map<string, Exercise>(), // empty → PR detection no-ops
  plannedCounts,
});

describe("computeWorkoutSummary — adherence", () => {
  it("completing all prescribed sets scores 100", () => {
    const a = computeWorkoutSummary(
      input([{ exerciseId: "ex1", sets: [set(), set(), set()] }], { ex1: 3 }),
    ).adherence;
    expect(a).toEqual({
      score: 100,
      completedPrescribedSets: 3,
      totalPrescribedSets: 3,
    });
  });

  it("missing prescribed sets lower the score proportionally and round to nearest integer", () => {
    const half = computeWorkoutSummary(
      input([{ exerciseId: "ex1", sets: [set(), set()] }], { ex1: 4 }),
    ).adherence;
    expect(half).toEqual({
      score: 50,
      completedPrescribedSets: 2,
      totalPrescribedSets: 4,
    });

    const twoThirds = computeWorkoutSummary(
      input([{ exerciseId: "ex1", sets: [set(), set()] }], { ex1: 3 }),
    ).adherence;
    expect(twoThirds).toEqual({
      score: 67,
      completedPrescribedSets: 2,
      totalPrescribedSets: 3,
    });
  });

  it("an entirely skipped exercise counts its planned sets in the denominator", () => {
    const a = computeWorkoutSummary(
      input([{ exerciseId: "ex1", sets: [set(), set(), set()] }], {
        ex1: 3,
        ex2: 2,
      }),
    ).adherence;
    expect(a).toEqual({
      score: 60,
      completedPrescribedSets: 3,
      totalPrescribedSets: 5,
    });
  });

  it("extra sets neither penalize nor push the score above 100%, and do not mask skipped exercises", () => {
    const extraOnSame = computeWorkoutSummary(
      input(
        [{ exerciseId: "ex1", sets: [set(), set(), set(), set(), set()] }],
        { ex1: 3 },
      ),
    ).adherence;
    expect(extraOnSame).toEqual({
      score: 100,
      completedPrescribedSets: 3,
      totalPrescribedSets: 3,
    });

    // 2 extra sets on ex1 must not compensate for skipping ex2's 2 planned sets.
    const extraPlusSkipped = computeWorkoutSummary(
      input(
        [
          { exerciseId: "ex1", sets: [set(), set(), set(), set(), set()] },
          { exerciseId: "ex3", sets: [set(), set()] }, // unplanned extra exercise
        ],
        { ex1: 3, ex2: 2 },
      ),
    ).adherence;
    expect(extraPlusSkipped).toEqual({
      score: 60,
      completedPrescribedSets: 3,
      totalPrescribedSets: 5,
    });
  });

  it("weight, rep, and RPE deviations do not affect adherence", () => {
    const a = computeWorkoutSummary(
      input(
        [
          {
            exerciseId: "ex1",
            sets: [
              set({ actualWeight: 50, actualReps: 2, actualRpe: 10 }),
              set({ actualWeight: 130, actualReps: 12, actualRpe: undefined }),
              set({ actualWeight: 80, actualReps: 1, actualRpe: 6 }),
            ],
          },
        ],
        { ex1: 3 },
      ),
    ).adherence;
    expect(a?.score).toBe(100);
  });

  it("returns null adherence when a workout has 0 prescribed sets (ad-hoc)", () => {
    const a = computeWorkoutSummary(
      input([{ exerciseId: "ex1", sets: [set(), set()] }], {}),
    ).adherence;
    expect(a).toBeNull();
  });
});

describe("computeWorkoutSummary — e1RM PRs with bodyweight factor", () => {
  const pullup: Exercise = {
    id: "pullup",
    name: "Pull Up",
    primaryMuscleGroups: ["Lats"],
    bodyweightFactor: 0.9,
    created_at: 0,
  };
  const exercisesById = new Map([[pullup.id, pullup]]);

  const historyWorkout = (
    startTime: number,
    sets: LoggedSet[],
    id: string,
  ): Workout => ({
    id,
    routineId: "r",
    startTime,
    exercises: [{ exerciseId: pullup.id, sets }],
  });

  it("PRs compare TOTAL loads, each session lifted by its own bodyweight", () => {
    // History: 15 kg added at bodyweight 90 → total 15 + 81 = 96.
    // Session: 20 kg added at bodyweight 80 → total 20 + 72 = 92 < 96: no PR
    // even though the ADDED weight rose.
    const summary = computeWorkoutSummary({
      workout: workout([
        {
          exerciseId: pullup.id,
          sets: [set({ actualWeight: 20, actualReps: 5, actualRpe: 8 })],
        },
      ]),
      history: [
        historyWorkout(
          500,
          [set({ actualWeight: 15, actualReps: 5, actualRpe: 8 })],
          "w0",
        ),
      ],
      exercisesById,
      plannedCounts: {},
      bodyweightEntries: [
        { timestamp: 400, value: 90 }, // in effect for the history session
        { timestamp: 900, value: 80 }, // in effect for the current session
      ],
    });
    expect(summary.prs.filter((p) => p.type === "e1rm")).toHaveLength(0);
  });

  it("reports the PR's weight as the ADDED weight the user loaded", () => {
    const summary = computeWorkoutSummary({
      workout: workout([
        {
          exerciseId: pullup.id,
          sets: [set({ actualWeight: 20, actualReps: 5, actualRpe: 8 })],
        },
      ]),
      history: [],
      exercisesById,
      plannedCounts: {},
      bodyweightEntries: [{ timestamp: 400, value: 80 }],
    });
    const pr = summary.prs.find((p) => p.type === "e1rm");
    expect(pr).toBeDefined();
    expect(pr!.weight).toBeCloseTo(20);
  });

  it("without bodyweight entries the detection matches pre-feature behavior", () => {
    const build = (
      bodyweightEntries?: { timestamp: number; value: number }[],
    ) =>
      computeWorkoutSummary({
        workout: workout([
          {
            exerciseId: pullup.id,
            sets: [set({ actualWeight: 20, actualReps: 5, actualRpe: 8 })],
          },
        ]),
        history: [
          historyWorkout(
            500,
            [set({ actualWeight: 15, actualReps: 5, actualRpe: 8 })],
            "w0",
          ),
        ],
        exercisesById,
        plannedCounts: {},
        bodyweightEntries,
      }).prs;
    expect(build([])).toEqual(build(undefined));
    // 20 kg added beats 15 kg added when no bodyweight is known (offset 0).
    expect(build([]).some((p) => p.type === "e1rm")).toBe(true);
  });
});
