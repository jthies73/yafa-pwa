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
import { WEEK_MS } from "../constants";
import { bodyweightOffsetKg } from "../bodyweight";
import { evaluateWorkoutPure, type ProgressionProposal } from "../evaluation";
import { resolveRpeMatrix } from "../matrix";
import { applyFocusProfile, resolveFocusProfile } from "../periodization";
import {
  deriveBackoffWeight,
  prescribeExercise,
  type ExercisePrescription,
} from "../prescription";
import { applyProposalToState, initState } from "../state";

// Full end-to-end pure loop tests:
//   resolveFocusProfile → prescribeExercise → log sets → evaluateWorkoutPure → user confirm/skip → applyProposalToState

const M = resolveRpeMatrix();

let seq = 0;
const loggedSet = (weight: number, reps: number, rpe?: number): LoggedSet => ({
  id: `loop-set-${++seq}`,
  timestamp: seq * 1000,
  targetReps: reps,
  actualReps: reps,
  targetWeight: weight,
  actualWeight: weight,
  actualRpe: rpe,
  failure: false,
});

function prescribeRoutine(
  routine: Routine,
  plan: Plan,
  exercises: Map<string, Exercise>,
  states: Map<string, ProgressionState>,
  at: number,
  bodyweightKg?: number,
  priorRoutineStartTimes: number[] = [],
): ExercisePrescription[] {
  const { profile, sourceFocus } = resolveFocusProfile(
    plan,
    routine.id,
    at,
    priorRoutineStartTimes,
  );
  return routine.exercises.map((slot) => {
    const ex = exercises.get(slot.exerciseId)!;
    const st = states.get(slot.exerciseId) ?? initState(slot.exerciseId, at);
    const eff = applyFocusProfile(slot.config, profile, sourceFocus);
    return prescribeExercise({
      exerciseId: ex.id,
      config: eff,
      c1rm: st.c1rm,
      matrix: resolveRpeMatrix(ex.id),
      bodyweightOffsetKg: bodyweightOffsetKg(ex.bodyweightFactor, bodyweightKg),
    });
  });
}

function commitAccepted(
  states: Map<string, ProgressionState>,
  workoutId: string,
  accepted: ProgressionProposal[],
  now: number,
): void {
  for (const p of accepted) {
    const cur = states.get(p.exerciseId) ?? initState(p.exerciseId, now);
    states.set(
      p.exerciseId,
      applyProposalToState(cur, p.proposedC1rm, workoutId, now),
    );
  }
}

describe("full workout engine loop", () => {
  it("runs cold start → confirm seed → steady progression → skip reset → opt-in reset", () => {
    const squat: Exercise = {
      id: "squat",
      name: "Squat",
      primaryMuscleGroups: ["Quads"],
      bodyweightFactor: 0,
      created_at: 0,
    };
    const exercises = new Map([[squat.id, squat]]);
    const routine: Routine = {
      id: "r-lower",
      name: "Lower",
      exercises: [
        {
          exerciseId: "squat",
          config: defaultSlotConfig("straight", {
            targetSets: 3,
            targetReps: 5,
            targetRpe: 8,
            weightIncrement: 2.5,
            incrementUnit: "kg",
          }),
        },
      ],
      created_at: 0,
    };
    const plan: Plan = {
      id: "p1",
      name: "Linear",
      routineIds: ["r-lower"],
      active: true,
      created_at: 0,
      periodizationMode: "none",
      deloadEveryNWeeks: null,
    };
    const states = new Map<string, ProgressionState>();

    // Session 1: Cold start prescribes null weights
    const rx1 = prescribeRoutine(routine, plan, exercises, states, 1000);
    expect(rx1[0].sets.every((s) => s.weight === null)).toBe(true);

    const w1: Workout = {
      id: "w1",
      routineId: routine.id,
      startTime: 1000,
      exercises: [
        {
          exerciseId: "squat",
          sets: [loggedSet(79, 5, 8), loggedSet(79, 5, 8), loggedSet(79, 5, 8)],
        },
      ],
    };
    const prop1 = evaluateWorkoutPure({
      workout: w1,
      routine,
      plan,
      exercises,
      states,
      bodyweightKg: undefined,
    });
    expect(prop1).toHaveLength(1);
    expect(prop1[0].reason).toBe("seed");
    expect(prop1[0].defaultAccepted).toBe(true);
    expect(prop1[0].proposedC1rm).toBeCloseTo(100, 4);

    // User confirms seed
    commitAccepted(states, w1.id, prop1, 2000);
    expect(states.get("squat")!.c1rm).toBeCloseTo(100, 4);

    // Session 2: Prescribes 79 kg → user hits all 3 sets → progress proposed & confirmed
    const rx2 = prescribeRoutine(routine, plan, exercises, states, 3000);
    expect(rx2[0].sets[0].weight).toBe(79);
    const w2: Workout = {
      id: "w2",
      routineId: routine.id,
      startTime: 3000,
      exercises: [
        {
          exerciseId: "squat",
          sets: [loggedSet(79, 5, 8), loggedSet(79, 5, 8), loggedSet(79, 5, 8)],
        },
      ],
    };
    const prop2 = evaluateWorkoutPure({
      workout: w2,
      routine,
      plan,
      exercises,
      states,
      bodyweightKg: undefined,
    });
    expect(prop2[0].reason).toBe("progress");
    expect(prop2[0].proposedC1rm).toBeCloseTo(102.5, 4);
    commitAccepted(states, w2.id, prop2, 4000);

    // Session 3: Fatigued day → overshoots RPE → reset_recommended (unchecked by default)
    const rx3 = prescribeRoutine(routine, plan, exercises, states, 5000);
    const w3Weight = rx3[0].sets[0].weight!; // 81 kg
    const w3: Workout = {
      id: "w3",
      routineId: routine.id,
      startTime: 5000,
      exercises: [
        {
          exerciseId: "squat",
          sets: [
            loggedSet(w3Weight, 5, 8),
            loggedSet(w3Weight, 5, 8.5),
            loggedSet(w3Weight, 4, 9),
          ],
        },
      ],
    };
    const prop3 = evaluateWorkoutPure({
      workout: w3,
      routine,
      plan,
      exercises,
      states,
      bodyweightKg: undefined,
    });
    expect(prop3[0].reason).toBe("reset_recommended");
    expect(prop3[0].defaultAccepted).toBe(false);

    // User leaves reset unchecked (commits empty accepted list) → c1RM stays untouched!
    commitAccepted(
      states,
      w3.id,
      prop3.filter((p) => p.defaultAccepted),
      6000,
    );
    expect(states.get("squat")!.c1rm).toBeCloseTo(102.5, 4);

    // Session 4: Stalled again → user explicitly accepts the −10% reset
    const w4: Workout = { ...w3, id: "w4", startTime: 7000 };
    const prop4 = evaluateWorkoutPure({
      workout: w4,
      routine,
      plan,
      exercises,
      states,
      bodyweightKg: undefined,
    });
    expect(prop4[0].reason).toBe("reset_recommended");
    commitAccepted(states, w4.id, prop4, 8000);
    expect(states.get("squat")!.c1rm).toBeCloseTo(102.5 * 0.9, 4);
  });

  it("handles DUP periodization + periodic deload + top-set live back-off + bodyweight offset", () => {
    const pullup: Exercise = {
      id: "pullup",
      name: "Weighted Pull-Up",
      primaryMuscleGroups: ["Lats"],
      bodyweightFactor: 0.9,
      created_at: 0,
    };
    const curl: Exercise = {
      id: "curl",
      name: "Bicep Curl",
      primaryMuscleGroups: ["Biceps"],
      bodyweightFactor: 0,
      created_at: 0,
    };
    const exercises = new Map([
      [pullup.id, pullup],
      [curl.id, curl],
    ]);

    const routine: Routine = {
      id: "r-pull",
      name: "Pull Strength",
      exercises: [
        {
          exerciseId: "pullup",
          config: defaultSlotConfig("topset_backoff", {
            targetReps: 8,
            targetRpe: 8,
            backOffSets: 4,
            backOffReps: 8,
            percentageDrop: 10,
            weightIncrement: 2.5,
            drivesProgression: true,
            periodized: true,
          }),
        },
        {
          exerciseId: "curl",
          config: defaultSlotConfig("straight", {
            targetSets: 3,
            targetReps: 12,
            targetRpe: 8,
            drivesProgression: false,
            periodized: false,
          }),
        },
      ],
      created_at: 0,
    };

    const plan: Plan = {
      id: "p-dup",
      name: "DUP Plan",
      routineIds: ["r-pull"],
      active: true,
      created_at: 0,
      periodizationMode: "dup",
      deloadEveryNWeeks: 4,
      routineFocuses: {
        "r-pull": [
          {
            focus: "strength",
            targetReps: 5,
            targetRpe: 8.5,
            setMultiplier: 1.0,
          },
        ],
      },
    };

    const bw = 80; // offset for pullup = 0.9 * 80 = 72 kg
    const states = new Map<string, ProgressionState>([
      [
        "pullup",
        { exerciseId: "pullup", c1rm: 120, lastWorkoutId: null, updated_at: 0 },
      ],
      [
        "curl",
        { exerciseId: "curl", c1rm: 50, lastWorkoutId: null, updated_at: 0 },
      ],
    ]);

    // Week 0 (Working DUP Strength): pullup becomes top 5 @ 8.5 + 4×5 back-offs; curl untouched
    const rxWork = prescribeRoutine(routine, plan, exercises, states, 0, bw);
    const expectedTopAdded = Number((120 * M[5][8.5] - 72).toFixed(1)); // 97.2 - 72 = 25.2
    expect(rxWork[0].sets).toHaveLength(5);
    expect(rxWork[0].sets[0]).toMatchObject({
      role: "top",
      reps: 5,
      rpe: 8.5,
      weight: expectedTopAdded,
    });
    expect(rxWork[0].sets[1]).toMatchObject({
      role: "backoff",
      reps: 5,
      rpe: null,
      provisional: true,
    });
    // Live back-off derivation from actual logged top set (say 25 kg added)
    const liveBackoff = deriveBackoffWeight(25, 10, 72); // (25+72)*0.9 - 72 = 15.3
    expect(liveBackoff).toBe(15.3);

    // Curl stays 3×12 @ 8 (periodized = false)
    expect(rxWork[1].sets).toHaveLength(3);
    expect(rxWork[1].sets[0].reps).toBe(12);

    // Finish working workout: pullup progresses, curl skipped (drivesProgression = false)
    const wWork: Workout = {
      id: "w-work",
      routineId: routine.id,
      startTime: 0,
      exercises: [
        {
          exerciseId: "pullup",
          sets: [
            loggedSet(25, 5, 8.5),
            loggedSet(liveBackoff, 5),
            loggedSet(liveBackoff, 5),
          ],
        },
        {
          exerciseId: "curl",
          sets: [
            loggedSet(30, 12, 8),
            loggedSet(30, 12, 8),
            loggedSet(30, 12, 8),
          ],
        },
      ],
    };
    const propWork = evaluateWorkoutPure({
      workout: wWork,
      routine,
      plan,
      exercises,
      states,
      bodyweightKg: bw,
    });
    expect(propWork).toHaveLength(1);
    expect(propWork[0].exerciseId).toBe("pullup");
    expect(propWork[0].reason).toBe("progress");
    commitAccepted(states, wWork.id, propWork, 100);
    expect(states.get("pullup")!.c1rm).toBe(122.5);

    // Week 3 (4th week = periodic DUP deload):
    // Pullup preserves routine's 5 reps, drops RPE to 6.5, halves back-offs 4 → 2!
    const rxDeload = prescribeRoutine(
      routine,
      plan,
      exercises,
      states,
      3 * WEEK_MS,
      bw,
    );
    expect(rxDeload[0].isDeload).toBe(true);
    expect(rxDeload[0].sets).toHaveLength(3); // 1 top + 2 back-offs
    expect(rxDeload[0].sets[0]).toMatchObject({
      role: "top",
      reps: 5,
      rpe: 6.5,
    });

    // Completing deload session generates NO increment proposal
    const deloadTop = rxDeload[0].sets[0].weight!;
    const wDeload: Workout = {
      id: "w-deload",
      routineId: routine.id,
      startTime: 3 * WEEK_MS,
      exercises: [
        {
          exerciseId: "pullup",
          sets: [loggedSet(deloadTop, 5, 6.5)],
        },
      ],
    };
    const propDeload = evaluateWorkoutPure({
      workout: wDeload,
      routine,
      plan,
      exercises,
      states,
      bodyweightKg: bw,
    });
    expect(propDeload).toEqual([]);
  });

  it("applies Block periodization custom profiles across weeks", () => {
    const bench: Exercise = {
      id: "bench",
      name: "Bench",
      primaryMuscleGroups: ["Chest"],
      bodyweightFactor: 0,
      created_at: 0,
    };
    const exercises = new Map([[bench.id, bench]]);
    const routine: Routine = {
      id: "r1",
      name: "Upper",
      exercises: [
        {
          exerciseId: "bench",
          config: defaultSlotConfig("straight", {
            targetSets: 4,
            targetReps: 8,
            targetRpe: 8,
            periodized: true,
          }),
        },
      ],
      created_at: 0,
    };
    const plan: Plan = {
      id: "p-block",
      name: "Block",
      routineIds: ["r1"],
      active: true,
      created_at: 0,
      periodizationMode: "block",
      mesocycle: [
        defaultFocusProfile("hypertrophy"), // 10 @ 8.0
        defaultFocusProfile("strength"), // 5 @ 8.5
        defaultFocusProfile("peaking"), // 2 @ 9.0
        defaultFocusProfile("deload"), // null @ 6.5, 0.5x sets
      ],
      deloadEveryNWeeks: null,
    };
    const states = new Map([
      [
        "bench",
        { exerciseId: "bench", c1rm: 100, lastWorkoutId: null, updated_at: 0 },
      ],
    ]);

    expect(
      prescribeRoutine(routine, plan, exercises, states, 0)[0].sets,
    ).toHaveLength(4);
    expect(
      prescribeRoutine(routine, plan, exercises, states, 0)[0].sets[0],
    ).toMatchObject({
      reps: 10,
      rpe: 8,
      weight: 66,
    });
    expect(
      prescribeRoutine(routine, plan, exercises, states, WEEK_MS)[0].sets[0],
    ).toMatchObject({
      reps: 5,
      rpe: 8.5,
      weight: 81,
    });
    expect(
      prescribeRoutine(routine, plan, exercises, states, 2 * WEEK_MS)[0]
        .sets[0],
    ).toMatchObject({
      reps: 2,
      rpe: 9,
      weight: 92,
    });
    const deloadRx = prescribeRoutine(
      routine,
      plan,
      exercises,
      states,
      3 * WEEK_MS,
    )[0];
    expect(deloadRx.sets).toHaveLength(2); // 4 * 0.5
    expect(deloadRx.sets[0]).toMatchObject({
      reps: 8, // preserved from slot base
      rpe: 6.5,
      weight: 64,
    });
  });
});
