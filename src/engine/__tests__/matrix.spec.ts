import { describe, it, expect } from "vitest";
import { DEFAULT_RPE_MATRIX } from "../../db/rpeMatrix";
import type { Set as LoggedSet } from "../../db/types";
import {
  clampLookupReps,
  impliedE1rm,
  isQualifyingSet,
  matrixPct,
  peakImpliedE1rm,
  resolveRpeMatrix,
  roundToLoadable,
  seedE1rm,
  snapRpe,
  weightFromE1rm,
} from "../matrix";

const M = DEFAULT_RPE_MATRIX;

let nextId = 0;
const makeSet = (overrides: Partial<LoggedSet> = {}): LoggedSet => ({
  id: `set-${++nextId}`,
  timestamp: nextId,
  targetReps: 5,
  actualReps: 5,
  targetWeight: 100,
  actualWeight: 100,
  actualRpe: 8,
  failure: false,
  ...overrides,
});

describe("resolveRpeMatrix", () => {
  it("returns DEFAULT_RPE_MATRIX as the global extensibility seam", () => {
    expect(resolveRpeMatrix()).toBe(DEFAULT_RPE_MATRIX);
    expect(resolveRpeMatrix("barbell-back-squat")).toBe(DEFAULT_RPE_MATRIX);
  });
});

describe("matrixPct", () => {
  it("returns the exact cell on a grid hit", () => {
    expect(matrixPct(M, 5, 8)).toBe(0.79);
    expect(matrixPct(M, 3, 6)).toBe(0.79);
    expect(matrixPct(M, 1, 10)).toBe(1.0);
  });

  it("interpolates linearly on the RPE axis", () => {
    expect(matrixPct(M, 5, 8.25)).toBeCloseTo(0.8, 5);
  });

  it("clamps RPE below/above the grid to the row endpoints", () => {
    expect(matrixPct(M, 5, 5)).toBe(matrixPct(M, 5, 6));
    expect(matrixPct(M, 5, 11)).toBe(matrixPct(M, 5, 10));
  });

  it("clamps reps outside 1–15 and rounds fractional reps", () => {
    expect(matrixPct(M, 0, 8)).toBe(matrixPct(M, 1, 8));
    expect(matrixPct(M, 99, 8)).toBe(matrixPct(M, 15, 8));
    expect(matrixPct(M, 4.6, 8)).toBe(matrixPct(M, 5, 8));
  });
});

describe("impliedE1rm / weightFromE1rm", () => {
  it("round-trips weight ↔ e1rm at the same (reps, rpe)", () => {
    const e1rm = impliedE1rm(M, 100, 5, 8);
    expect(weightFromE1rm(M, e1rm, 5, 8)).toBeCloseTo(100, 6);
  });

  it("computes impliedE1rm = weight / pct and returns raw weightFromE1rm", () => {
    expect(impliedE1rm(M, 79, 5, 8)).toBeCloseTo(100, 6);
    expect(weightFromE1rm(M, 123, 5, 8)).toBeCloseTo(97.17, 6);
  });

  it("guards non-positive weight", () => {
    expect(impliedE1rm(M, 0, 5, 8)).toBe(0);
    expect(impliedE1rm(M, -5, 5, 8)).toBe(0);
  });
});

describe("roundToLoadable", () => {
  it("rounds to 0.1 kg by default and honors custom increments", () => {
    expect(roundToLoadable(101.23)).toBe(101.2);
    expect(roundToLoadable(101.27)).toBe(101.3);
    expect(roundToLoadable(101.3, 2.5)).toBe(102.5);
    expect(roundToLoadable(101.234, 0)).toBe(101.234);
  });
});

describe("snapRpe / clampLookupReps", () => {
  it("snaps RPE to 0.5 grid clamped 6–10 and clamps reps 1–15", () => {
    expect(snapRpe(8.24)).toBe(8);
    expect(snapRpe(8.25)).toBe(8.5);
    expect(snapRpe(11)).toBe(10);
    expect(snapRpe(5)).toBe(6);
    expect(clampLookupReps(4.6)).toBe(5);
    expect(clampLookupReps(0)).toBe(1);
    expect(clampLookupReps(50)).toBe(15);
  });
});

describe("isQualifyingSet / peakImpliedE1rm / seedE1rm", () => {
  it("gates qualifying sets on RPE >= 8, 1 <= reps <= 10, weight > 0", () => {
    expect(isQualifyingSet(makeSet({ actualRpe: 8, actualReps: 10 }))).toBe(
      true,
    );
    expect(isQualifyingSet(makeSet({ actualRpe: 7.5 }))).toBe(false);
    expect(isQualifyingSet(makeSet({ actualReps: 11 }))).toBe(false);
    expect(isQualifyingSet(makeSet({ actualRpe: undefined }))).toBe(false);
    expect(isQualifyingSet(makeSet({ actualWeight: 0 }))).toBe(false);
  });

  it("prefers qualifying peak and falls back to usable set for seedE1rm", () => {
    const subLimit = makeSet({ actualWeight: 80, actualReps: 5, actualRpe: 6 });
    const highRep = makeSet({ actualWeight: 60, actualReps: 20, actualRpe: 9 });
    expect(peakImpliedE1rm(M, [subLimit])).toBeNull();
    expect(seedE1rm(M, [subLimit])).toBeCloseTo(impliedE1rm(M, 80, 5, 6), 5);
    expect(seedE1rm(M, [highRep])).toBeCloseTo(impliedE1rm(M, 60, 15, 9), 5);
  });
});
