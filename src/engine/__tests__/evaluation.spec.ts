import { describe, it, expect } from "vitest";
import type {
  Exercise,
  Plan,
  ProgressionState,
  Routine,
  Set as LoggedSet,
  Workout,
} from "../../db/types";
import { defaultFocusProfile } from "../../config/periodization";
import { defaultSlotConfig } from "../../config/progression";
import { resolveRpeMatrix } from "../matrix";
import { applyFocusProfile } from "../periodization";
import { prescribeExercise } from "../prescription";
import { evaluateSlot, evaluateWorkoutPure } from "../evaluation";
import { initState } from "../state";

const M = resolveRpeMatrix();

let setSeq = 0;
const makeSet = (
  actualWeight: number,
  actualReps: number,
  actualRpe?: number,
  overrides: Partial<LoggedSet> = {},
): LoggedSet => ({
  id: `s-${++setSeq}`,
  timestamp: setSeq * 1000,
  targetReps: actualReps,
  actualReps,
  targetWeight: actualWeight,
  actualWeight,
  actualRpe,
  failure: false,
  ...overrides,
});

const stateWith = (
  exerciseId: string,
  c1rm: number | null,
  lastWorkoutId: string | null = null,
): ProgressionState => ({
  exerciseId,
  c1rm,
  lastWorkoutId,
  updated_at: 0,
});

describe("evaluateSlot", () => {
  it("skips slots with drivesProgression === false", () => {
    const cfg = applyFocusProfile(
      defaultSlotConfig("straight", { drivesProgression: false }),
      null,
    );
    const rx = prescribeExercise({
      exerciseId: "curl",
      config: cfg,
      c1rm: null,
      matrix: M,
    });
    expect(
      evaluateSlot({
        exerciseId: "curl",
        exerciseName: "Curl",
        config: cfg,
        prescription: rx,
        state: initState("curl", 0),
        loggedSets: [makeSet(20, 10, 9)],
        matrix: M,
      }),
    ).toBeNull();
  });

  it("proposes 'seed' (defaultAccepted: true) on cold start", () => {
    const cfg = applyFocusProfile(defaultSlotConfig("straight"), null);
    const rx = prescribeExercise({
      exerciseId: "squat",
      config: cfg,
      c1rm: null,
      matrix: M,
    });
    const proposal = evaluateSlot({
      exerciseId: "squat",
      exerciseName: "Squat",
      config: cfg,
      prescription: rx,
      state: initState("squat", 0),
      loggedSets: [makeSet(79, 5, 8)],
      matrix: M,
    });
    expect(proposal).toMatchObject({
      exerciseId: "squat",
      reason: "seed",
      currentC1rm: null,
      delta: null,
      defaultAccepted: true,
    });
    expect(proposal!.proposedC1rm).toBeCloseTo(100, 4);
  });

  it("proposes 'progress' (checked) when all straight sets hit target weight (±2.5kg), reps, and RPE", () => {
    const cfg = applyFocusProfile(
      defaultSlotConfig("straight", {
        targetSets: 3,
        targetReps: 5,
        targetRpe: 8,
        weightIncrement: 2.5,
        incrementUnit: "kg",
      }),
      null,
    );
    const rx = prescribeExercise({
      exerciseId: "squat",
      config: cfg,
      c1rm: 100, // prescribes 79 kg
      matrix: M,
    });
    // Plate-rounded 80 kg is within ±2.5 kg of 79 kg
    const proposal = evaluateSlot({
      exerciseId: "squat",
      exerciseName: "Squat",
      config: cfg,
      prescription: rx,
      state: stateWith("squat", 100),
      loggedSets: [makeSet(80, 5, 8), makeSet(80, 5, 8), makeSet(80, 5, 8)],
      matrix: M,
    });
    expect(proposal).toEqual({
      exerciseId: "squat",
      exerciseName: "Squat",
      reason: "progress",
      currentC1rm: 100,
      proposedC1rm: 102.5,
      delta: 2.5,
      defaultAccepted: true,
    });
  });

  it("proposes 'reset_recommended' (unchecked by default) on missed reps or RPE overshoot at prescribed weight", () => {
    const cfg = applyFocusProfile(
      defaultSlotConfig("straight", {
        targetSets: 3,
        targetReps: 5,
        targetRpe: 8,
      }),
      null,
    );
    const rx = prescribeExercise({
      exerciseId: "squat",
      config: cfg,
      c1rm: 100, // prescribes 79 kg
      matrix: M,
    });

    // Overshot RPE on set 3 (still within ±10% catch-up: 79/0.82 = 96.34 → -3.7%)
    const overshoot = evaluateSlot({
      exerciseId: "squat",
      exerciseName: "Squat",
      config: cfg,
      prescription: rx,
      state: stateWith("squat", 100),
      loggedSets: [makeSet(79, 5, 8), makeSet(79, 5, 8), makeSet(79, 5, 9)],
      matrix: M,
    });
    expect(overshoot).toEqual({
      exerciseId: "squat",
      exerciseName: "Squat",
      reason: "reset_recommended",
      currentC1rm: 100,
      proposedC1rm: 90,
      delta: -10,
      defaultAccepted: false,
    });

    // Missed reps (4 reps @ RPE 8, 79/0.82 = 96.34 → within ±10%)
    const missedReps = evaluateSlot({
      exerciseId: "squat",
      exerciseName: "Squat",
      config: cfg,
      prescription: rx,
      state: stateWith("squat", 100),
      loggedSets: [makeSet(79, 5, 8), makeSet(79, 5, 8), makeSet(79, 4, 8)],
      matrix: M,
    });
    expect(missedReps?.reason).toBe("reset_recommended");
    expect(missedReps?.defaultAccepted).toBe(false);
  });

  it("returns null (hold) on missing RPE or off-prescription weight", () => {
    const cfg = applyFocusProfile(
      defaultSlotConfig("straight", {
        targetSets: 2,
        targetReps: 5,
        targetRpe: 8,
      }),
      null,
    );
    const rx = prescribeExercise({
      exerciseId: "squat",
      config: cfg,
      c1rm: 100, // 79 kg
      matrix: M,
    });

    // Missing RPE
    expect(
      evaluateSlot({
        exerciseId: "squat",
        exerciseName: "Squat",
        config: cfg,
        prescription: rx,
        state: stateWith("squat", 100),
        loggedSets: [makeSet(79, 5, undefined), makeSet(79, 5, undefined)],
        matrix: M,
      }),
    ).toBeNull();

    // Off-prescription weight (75 kg is 4 kg off 79 kg, outside ±2.5 kg, inside ±10%)
    expect(
      evaluateSlot({
        exerciseId: "squat",
        exerciseName: "Squat",
        config: cfg,
        prescription: rx,
        state: stateWith("squat", 100),
        loggedSets: [makeSet(75, 5, 8), makeSet(75, 5, 8)],
        matrix: M,
      }),
    ).toBeNull();
  });

  it("judges topset_backoff solely on the top set (back-offs never block or trigger resets)", () => {
    const cfg = applyFocusProfile(
      defaultSlotConfig("topset_backoff", {
        targetReps: 5,
        targetRpe: 8,
        backOffSets: 2,
        backOffReps: 5,
        percentageDrop: 10,
        weightIncrement: 2.5,
      }),
      null,
    );
    const rx = prescribeExercise({
      exerciseId: "deadlift",
      config: cfg,
      c1rm: 100, // top 79 kg
      matrix: M,
    });

    // Top set succeeded; back-off sets missed reps / ground to RPE 10 → still progress!
    const proposal = evaluateSlot({
      exerciseId: "deadlift",
      exerciseName: "Deadlift",
      config: cfg,
      prescription: rx,
      state: stateWith("deadlift", 100),
      loggedSets: [makeSet(79, 5, 8), makeSet(71, 3, 10), makeSet(71, 2, 10)],
      matrix: M,
    });
    expect(proposal?.reason).toBe("progress");
    expect(proposal?.proposedC1rm).toBe(102.5);
  });

  it("proposes 'recalibrate' (checked) when corroborated e1RM diverges past ±10%", () => {
    const cfg = applyFocusProfile(
      defaultSlotConfig("straight", {
        targetSets: 2,
        targetReps: 5,
        targetRpe: 8,
      }),
      null,
    );
    const rx = prescribeExercise({
      exerciseId: "bench",
      config: cfg,
      c1rm: 100,
      matrix: M,
    });
    // Two sets at 95 kg × 5 @ 8 → implied e1RM ≈ 120.25 (+20.25% > +10%)
    const proposal = evaluateSlot({
      exerciseId: "bench",
      exerciseName: "Bench",
      config: cfg,
      prescription: rx,
      state: stateWith("bench", 100),
      loggedSets: [makeSet(95, 5, 8), makeSet(95, 5, 8)],
      matrix: M,
    });
    expect(proposal?.reason).toBe("recalibrate");
    expect(proposal?.defaultAccepted).toBe(true);
    expect(proposal!.proposedC1rm).toBeCloseTo(
      100 + 0.7 * (95 / 0.79 - 100),
      4,
    );
  });

  it("suppresses progress and reset_recommended on deload weeks, allowing only seed or >±10% recalibrate", () => {
    const cfg = applyFocusProfile(
      defaultSlotConfig("straight", {
        targetSets: 4,
        targetReps: 5,
        targetRpe: 8,
        periodized: true,
      }),
      defaultFocusProfile("deload"), // 2 sets × 5 @ RPE 6.5
    );
    const rx = prescribeExercise({
      exerciseId: "squat",
      config: cfg,
      c1rm: 100, // 74 kg
      matrix: M,
    });

    // Normal deload completion → no proposal
    expect(
      evaluateSlot({
        exerciseId: "squat",
        exerciseName: "Squat",
        config: cfg,
        prescription: rx,
        state: stateWith("squat", 100),
        loggedSets: [makeSet(74, 5, 6.5), makeSet(74, 5, 6.5)],
        matrix: M,
      }),
    ).toBeNull();

    // Deload missed reps → still no reset proposal
    expect(
      evaluateSlot({
        exerciseId: "squat",
        exerciseName: "Squat",
        config: cfg,
        prescription: rx,
        state: stateWith("squat", 100),
        loggedSets: [makeSet(74, 3, 7.5), makeSet(74, 3, 7.5)],
        matrix: M,
      }),
    ).toBeNull();

    // Massive >±10% qualifying lift during deload → recalibrate IS allowed
    const huge = evaluateSlot({
      exerciseId: "squat",
      exerciseName: "Squat",
      config: cfg,
      prescription: rx,
      state: stateWith("squat", 100),
      loggedSets: [makeSet(100, 5, 8.5), makeSet(100, 5, 8.5)],
      matrix: M,
    });
    expect(huge?.reason).toBe("recalibrate");
  });
});

describe("evaluateWorkoutPure (multi-slot precedence & idempotency)", () => {
  const bench: Exercise = {
    id: "bench",
    name: "Bench Press",
    primaryMuscleGroups: ["Chest"],
    bodyweightFactor: 0,
    created_at: 0,
  };
  const routine: Routine = {
    id: "r1",
    name: "Push",
    exercises: [
      {
        exerciseId: "bench",
        config: defaultSlotConfig("straight", {
          targetSets: 1,
          targetReps: 5,
          targetRpe: 8,
          drivesProgression: true,
        }),
      },
      {
        exerciseId: "bench",
        config: defaultSlotConfig("straight", {
          targetSets: 1,
          targetReps: 8,
          targetRpe: 8,
          drivesProgression: true,
        }),
      },
    ],
    created_at: 0,
  };
  const plan: Plan = {
    id: "p1",
    name: "Plain",
    routineIds: ["r1"],
    active: true,
    created_at: 0,
    periodizationMode: "none",
    deloadEveryNWeeks: null,
  };

  it("merges duplicate drivesProgression slots by precedence (progress > reset_recommended)", () => {
    const workout: Workout = {
      id: "w1",
      routineId: "r1",
      startTime: 1000,
      exercises: [
        // Slot 1 (5@8 → 79kg): regressed (missed reps)
        { exerciseId: "bench", sets: [makeSet(79, 4, 8.5)] },
        // Slot 2 (8@8 → 70kg): succeeded!
        { exerciseId: "bench", sets: [makeSet(70, 8, 8)] },
      ],
    };

    const proposals = evaluateWorkoutPure({
      workout,
      routine,
      plan,
      exercises: new Map([["bench", bench]]),
      states: new Map([["bench", stateWith("bench", 100)]]),
      bodyweightKg: undefined,
    });
    expect(proposals).toHaveLength(1);
    expect(proposals[0].reason).toBe("progress");
  });

  it("skips exercises already committed for this workoutId (idempotency)", () => {
    const workout: Workout = {
      id: "w1",
      routineId: "r1",
      startTime: 1000,
      exercises: [{ exerciseId: "bench", sets: [makeSet(79, 5, 8)] }],
    };
    const proposals = evaluateWorkoutPure({
      workout,
      routine,
      plan,
      exercises: new Map([["bench", bench]]),
      states: new Map([["bench", stateWith("bench", 100, "w1")]]),
      bodyweightKg: undefined,
    });
    expect(proposals).toEqual([]);
  });
});
