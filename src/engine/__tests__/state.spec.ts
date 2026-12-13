import { describe, it, expect } from "vitest";
import type { Set as LoggedSet } from "../../db/types";
import { resolveRpeMatrix } from "../matrix";
import {
  applyIncrement,
  applyProposalToState,
  applyReset,
  catchUpC1rm,
  corroboratedE1rm,
  initState,
  liveEffectiveE1rm,
} from "../state";

const M = resolveRpeMatrix();

let idSeq = 0;
const set = (
  actualWeight: number,
  actualReps: number,
  actualRpe?: number,
): LoggedSet => ({
  id: `s-${++idSeq}`,
  timestamp: idSeq,
  targetReps: actualReps,
  actualReps,
  targetWeight: actualWeight,
  actualWeight,
  actualRpe,
  failure: false,
});

describe("initState / applyIncrement / applyReset / applyProposalToState", () => {
  it("initializes minimal ProgressionState with null c1rm and lastWorkoutId", () => {
    expect(initState("squat", 500)).toEqual({
      exerciseId: "squat",
      c1rm: null,
      lastWorkoutId: null,
      updated_at: 500,
    });
  });

  it("applies flat kg and compounding percent increments without rounding", () => {
    expect(applyIncrement(100, 2.5, "kg")).toBe(102.5);
    expect(applyIncrement(100, 2.5, "percent")).toBeCloseTo(102.5, 6);
    expect(applyIncrement(200, 2.5, "percent")).toBeCloseTo(205, 6);

    const a = applyIncrement(100, 2.5, "percent");
    const b = applyIncrement(a, 2.5, "percent");
    expect(b).toBeCloseTo(105.0625, 6);
  });

  it("drops c1RM by 10% on reset", () => {
    expect(applyReset(150)).toBeCloseTo(135, 6);
  });

  it("applies a proposal idempotently per workoutId", () => {
    const s0 = initState("bench", 100);
    const s1 = applyProposalToState(s0, 120, "w1", 200);
    expect(s1).toEqual({
      exerciseId: "bench",
      c1rm: 120,
      lastWorkoutId: "w1",
      updated_at: 200,
    });
    // Re-committing same workoutId is a strict no-op
    const s2 = applyProposalToState(s1, 130, "w1", 300);
    expect(s2).toBe(s1);
  });
});

describe("corroboratedE1rm / catchUpC1rm / liveEffectiveE1rm", () => {
  it("drops the single most extreme observation when >= 2 sets exist, trusts single set directly", () => {
    expect(corroboratedE1rm([], 100)).toBeNull();
    expect(corroboratedE1rm([130], 100)).toBe(130);
    // One fluke typo (200) + two normal sets (101, 102) → picks 102, not 200
    expect(corroboratedE1rm([101, 102, 200], 100)).toBe(102);
    // Two corroborated jumps (130, 135) → picks 130 (2nd-furthest)
    expect(corroboratedE1rm([130, 135], 100)).toBe(130);
  });

  it("only triggers catch-up past ±10% and closes 70% of the gap", () => {
    expect(catchUpC1rm(100, 110)).toBe(100); // exactly +10% → unchanged
    expect(catchUpC1rm(100, 90)).toBe(100); // exactly -10% → unchanged
    expect(catchUpC1rm(100, 120)).toBeCloseTo(114, 6); // 100 + 0.7 * 20
    expect(catchUpC1rm(100, 80)).toBeCloseTo(86, 6); // 100 - 0.7 * 20
  });

  it("computes liveEffectiveE1rm for cold start, normal, and divergent sessions", () => {
    // Cold start seeds from session sets
    const cold = liveEffectiveE1rm(M, [set(79, 5, 8)], null);
    expect(cold).toBeCloseTo(100, 4);

    // Within ±10% → stays at current c1rm
    expect(liveEffectiveE1rm(M, [set(82, 5, 8)], 100)).toBe(100);

    // Past ±10% with corroborated sets → returns caught-up value
    const jumped = liveEffectiveE1rm(
      M,
      [set(100, 5, 8), set(100, 5, 8)], // ~126.58 e1rm
      100,
    );
    expect(jumped).toBeCloseTo(100 + 0.7 * (100 / 0.79 - 100), 4);
  });
});
