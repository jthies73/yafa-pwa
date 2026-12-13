import { describe, it, expect } from "vitest";
import { defaultSlotConfig } from "../../config/progression";
import { resolveRpeMatrix, roundToLoadable, weightFromE1rm } from "../matrix";
import { applyFocusProfile } from "../periodization";
import {
  deriveBackoffWeight,
  deriveBackoffWeightFromFraction,
  prescribeExercise,
} from "../prescription";

const M = resolveRpeMatrix();

describe("prescribeExercise", () => {
  it("prescribes straight sets from c1RM at (targetReps, targetRpe)", () => {
    const cfg = applyFocusProfile(
      defaultSlotConfig("straight", {
        targetSets: 4,
        targetReps: 5,
        targetRpe: 8,
      }),
      null,
    );
    const rx = prescribeExercise({
      exerciseId: "squat",
      config: cfg,
      c1rm: 100,
      matrix: M,
    });

    expect(rx.setStructure).toBe("straight");
    expect(rx.c1rm).toBe(100);
    expect(rx.sets).toHaveLength(4);
    for (const s of rx.sets) {
      expect(s).toEqual({
        reps: 5,
        rpe: 8,
        weight: 79, // 100 * 0.79
        role: "straight",
      });
    }
  });

  it("prescribes cold start (c1rm == null) with null weights and explicit reps", () => {
    const straight = applyFocusProfile(
      defaultSlotConfig("straight", {
        targetSets: 3,
        targetReps: 8,
        targetRpe: 8,
      }),
      null,
    );
    const rxStraight = prescribeExercise({
      exerciseId: "bench",
      config: straight,
      c1rm: null,
      matrix: M,
    });
    expect(
      rxStraight.sets.every(
        (s) => s.weight === null && s.reps === 8 && s.rpe === 8,
      ),
    ).toBe(true);

    const topset = applyFocusProfile(
      defaultSlotConfig("topset_backoff", {
        targetReps: 5,
        targetRpe: 8.5,
        backOffSets: 2,
        backOffReps: 6,
        percentageDrop: 10,
      }),
      null,
    );
    const rxTop = prescribeExercise({
      exerciseId: "deadlift",
      config: topset,
      c1rm: null,
      matrix: M,
    });
    expect(rxTop.sets).toHaveLength(3);
    expect(rxTop.sets[0]).toEqual({
      reps: 5,
      rpe: 8.5,
      weight: null,
      role: "top",
    });
    expect(rxTop.sets[1]).toEqual({
      reps: 6,
      rpe: null,
      weight: null,
      role: "backoff",
      provisional: true,
      backoffFraction: 0.9,
    });
  });

  it("prescribes topset_backoff with explicit backOffReps, null RPE, and provisional weight", () => {
    const cfg = applyFocusProfile(
      defaultSlotConfig("topset_backoff", {
        targetReps: 5,
        targetRpe: 8,
        backOffSets: 3,
        backOffReps: 5,
        percentageDrop: 10,
      }),
      null,
    );
    const rx = prescribeExercise({
      exerciseId: "squat",
      config: cfg,
      c1rm: 150,
      matrix: M,
    });

    const expectedTop = roundToLoadable(weightFromE1rm(M, 150, 5, 8)); // 118.5
    const expectedBack = roundToLoadable(expectedTop * 0.9); // 106.7
    expect(rx.sets).toHaveLength(4);
    expect(rx.sets[0]).toEqual({
      reps: 5,
      rpe: 8,
      weight: expectedTop,
      role: "top",
    });
    for (const bo of rx.sets.slice(1)) {
      expect(bo).toEqual({
        reps: 5,
        rpe: null,
        weight: expectedBack,
        role: "backoff",
        provisional: true,
        backoffFraction: 0.9,
      });
    }
  });

  it("applies bodyweight offset in total-load space (including negative assistance & back-offs)", () => {
    // Pull-up: total c1RM = 100 kg, bodyweight offset = 80 kg
    // 5 @ RPE 8 → total 79 kg → added −1 kg (assistance)
    const straight = applyFocusProfile(
      defaultSlotConfig("straight", {
        targetSets: 3,
        targetReps: 5,
        targetRpe: 8,
      }),
      null,
    );
    const rx = prescribeExercise({
      exerciseId: "pullup",
      config: straight,
      c1rm: 100,
      matrix: M,
      bodyweightOffsetKg: 80,
    });
    expect(rx.sets[0].weight).toBe(-1);

    // Top-set + back-off: total c1RM = 150, bwOffset = 80
    // Top 5 @ RPE 8 → total 118.5 → added 38.5
    // Back-off −10% of TOTAL (118.5 × 0.9 = 106.65) → added 26.65 → 26.7
    const topset = applyFocusProfile(
      defaultSlotConfig("topset_backoff", {
        targetReps: 5,
        targetRpe: 8,
        backOffSets: 2,
        backOffReps: 5,
        percentageDrop: 10,
      }),
      null,
    );
    const rxTop = prescribeExercise({
      exerciseId: "pullup",
      config: topset,
      c1rm: 150,
      matrix: M,
      bodyweightOffsetKg: 80,
    });
    expect(rxTop.sets[0].weight).toBe(38.5);
    expect(rxTop.sets[1].weight).toBe(26.7);
  });

  it("deriveBackoffWeight matches live top-set → back-off derivation in total-load space", () => {
    expect(deriveBackoffWeight(100, 10, 0)).toBe(90);
    expect(deriveBackoffWeight(20, 10, 80)).toBe(10); // (20+80)*0.9 - 80 = 10
    expect(deriveBackoffWeightFromFraction(20, 0.9, 80)).toBe(10);
  });
});
