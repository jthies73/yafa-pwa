import { describe, it, expect } from "vitest";
import type { FocusProfile, Plan } from "../../db/types";
import { defaultFocusProfile } from "../../config/periodization";
import { defaultSlotConfig } from "../../config/progression";
import { WEEK_MS } from "../constants";
import {
  absoluteWeekIndex,
  applyFocusProfile,
  mostRecentMonday,
  resolveFocusProfile,
  weekProgressAt,
} from "../periodization";

const makePlan = (overrides: Partial<Plan> = {}): Plan => ({
  id: "plan-1",
  name: "Test Plan",
  routineIds: ["r1", "r2"],
  active: true,
  created_at: 0,
  periodizationMode: "none",
  deloadEveryNWeeks: null,
  ...overrides,
});

describe("mostRecentMonday / absoluteWeekIndex / weekProgressAt", () => {
  it("returns Monday 00:00 local time on or before the timestamp", () => {
    for (const day of [
      "2024-03-04",
      "2024-03-05",
      "2024-03-06",
      "2024-03-07",
      "2024-03-08",
      "2024-03-09",
      "2024-03-10",
    ]) {
      const ts = new Date(`${day}T12:00:00`).getTime();
      const mon = new Date(mostRecentMonday(ts));
      expect(mon.getDay()).toBe(1);
      expect(mon.getHours()).toBe(0);
      expect(mon.getMinutes()).toBe(0);
      expect(mon.getTime()).toBeLessThanOrEqual(ts);
    }
  });

  it("computes week index from created_at and honors mesocycleWeekOverride", () => {
    const p = makePlan({ created_at: 1000 });
    expect(absoluteWeekIndex(undefined, 1000)).toBe(0);
    expect(absoluteWeekIndex(p, 1000 + 2 * WEEK_MS)).toBe(2);
    expect(absoluteWeekIndex(p, 500)).toBe(0);

    p.mesocycleWeekOverride = {
      weekIndex: 5,
      setAt: 1000 + 4 * WEEK_MS,
      alignToMonday: false,
    };
    // Before override takes effect → original created_at math
    expect(absoluteWeekIndex(p, 1000 + 2 * WEEK_MS)).toBe(2);
    // At and after override → override anchor
    expect(absoluteWeekIndex(p, 1000 + 4 * WEEK_MS)).toBe(5);
    expect(absoluteWeekIndex(p, 1000 + 5 * WEEK_MS)).toBe(6);
  });

  it("computes fractional week progress within [0, 1]", () => {
    expect(weekProgressAt(0, false, WEEK_MS * 0.5)).toBeCloseTo(0.5, 5);
  });
});

describe("resolveFocusProfile", () => {
  it("returns null profile in 'none' mode", () => {
    const p = makePlan({ periodizationMode: "none" });
    expect(resolveFocusProfile(p, "r1", 0)).toEqual({
      mode: "none",
      profile: null,
      weekIndex: null,
      weekCount: null,
      isDeload: false,
    });
  });

  it("resolves and wraps custom weekly FocusProfiles in 'block' mode", () => {
    const w0: FocusProfile = {
      focus: "strength",
      targetReps: 5,
      targetRpe: 8.0,
      setMultiplier: 1.0,
    };
    const w1: FocusProfile = {
      focus: "strength",
      targetReps: 4,
      targetRpe: 8.5,
      setMultiplier: 1.0,
    };
    const w2 = defaultFocusProfile("deload");
    const p = makePlan({
      periodizationMode: "block",
      mesocycle: [w0, w1, w2],
    });

    expect(resolveFocusProfile(p, "r1", 0)).toMatchObject({
      mode: "block",
      profile: w0,
      weekIndex: 0,
      weekCount: 3,
      isDeload: false,
    });
    expect(resolveFocusProfile(p, "r1", WEEK_MS)).toMatchObject({
      profile: w1,
      weekIndex: 1,
      isDeload: false,
    });
    expect(resolveFocusProfile(p, "r1", 2 * WEEK_MS)).toMatchObject({
      profile: w2,
      weekIndex: 2,
      isDeload: true,
    });
    // Wraps modulo 3
    expect(resolveFocusProfile(p, "r1", 3 * WEEK_MS)).toMatchObject({
      profile: w0,
      weekIndex: 0,
      isDeload: false,
    });
  });

  it("resolves per-routine FocusProfiles in 'dup' mode with optional periodic deloads", () => {
    const upperHyp: FocusProfile = {
      focus: "hypertrophy",
      targetReps: 10,
      targetRpe: 8.0,
      setMultiplier: 1.0,
    };
    const lowerHyp: FocusProfile = {
      focus: "hypertrophy",
      targetReps: 8,
      targetRpe: 8.0,
      setMultiplier: 1.0,
    };
    const fullStr: FocusProfile = {
      focus: "strength",
      targetReps: 5,
      targetRpe: 8.5,
      setMultiplier: 1.0,
    };

    const p = makePlan({
      periodizationMode: "dup",
      routineIds: ["r1", "r2", "r3"],
      deloadEveryNWeeks: 4, // 3 working weeks + 1 deload week
      routineFocuses: { r1: upperHyp, r2: lowerHyp, r3: fullStr },
    });

    // Working weeks (0, 1, 2): each routine gets its own profile
    expect(resolveFocusProfile(p, "r1", 0)).toMatchObject({
      profile: upperHyp,
      weekIndex: 0,
      weekCount: 4,
      isDeload: false,
    });
    expect(resolveFocusProfile(p, "r2", WEEK_MS)).toMatchObject({
      profile: lowerHyp,
      weekIndex: 1,
      isDeload: false,
    });
    expect(resolveFocusProfile(p, "r3", 2 * WEEK_MS)).toMatchObject({
      profile: fullStr,
      weekIndex: 2,
      isDeload: false,
    });

    // Week 3 (4th week): deload overrides working focus, preserving the routine's reps!
    const r1Deload = resolveFocusProfile(p, "r1", 3 * WEEK_MS);
    expect(r1Deload).toMatchObject({
      weekIndex: 3,
      weekCount: 4,
      isDeload: true,
      profile: {
        focus: "deload",
        targetReps: 10, // preserved from r1's working profile
        targetRpe: 6.5,
        setMultiplier: 0.5,
      },
    });
    const r3Deload = resolveFocusProfile(p, "r3", 3 * WEEK_MS);
    expect(r3Deload.profile?.targetReps).toBe(5); // preserved from r3

    // Week 4 wraps back to working week
    expect(resolveFocusProfile(p, "r3", 4 * WEEK_MS)).toMatchObject({
      profile: fullStr,
      weekIndex: 0,
      isDeload: false,
    });
  });

  it("supports DUP without periodic deloads (deloadEveryNWeeks = null)", () => {
    const prof = defaultFocusProfile("strength");
    const p = makePlan({
      periodizationMode: "dup",
      deloadEveryNWeeks: null,
      routineFocuses: { r1: prof },
    });
    expect(resolveFocusProfile(p, "r1", 10 * WEEK_MS)).toEqual({
      mode: "dup",
      profile: prof,
      weekIndex: null,
      weekCount: null,
      isDeload: false,
    });
  });
});

describe("applyFocusProfile", () => {
  it("replaces targetReps and targetRpe when periodized = true", () => {
    const cfg = defaultSlotConfig("straight", {
      targetSets: 4,
      targetReps: 8,
      targetRpe: 8,
      periodized: true,
    });
    const eff = applyFocusProfile(cfg, defaultFocusProfile("strength"));
    expect(eff.targetSets).toBe(4);
    expect(eff.targetReps).toBe(5);
    expect(eff.targetRpe).toBe(8.5);
    expect(eff.isDeload).toBe(false);
  });

  it("leaves periodized = false slots untouched on both working and deload profiles", () => {
    const cfg = defaultSlotConfig("straight", {
      targetSets: 3,
      targetReps: 12,
      targetRpe: 8,
      periodized: false,
    });
    expect(
      applyFocusProfile(cfg, defaultFocusProfile("peaking")),
    ).toMatchObject({
      targetSets: 3,
      targetReps: 12,
      targetRpe: 8,
      isDeload: false,
    });
    expect(applyFocusProfile(cfg, defaultFocusProfile("deload"))).toMatchObject(
      {
        targetSets: 3,
        targetReps: 12,
        targetRpe: 8,
        isDeload: false,
      },
    );
  });

  it("updates backOffReps with targetReps when tracking, preserves custom distinct backOffReps", () => {
    const tracking = defaultSlotConfig("topset_backoff", {
      targetReps: 5,
      backOffReps: 5,
      backOffSets: 3,
      periodized: true,
    });
    const effTrack = applyFocusProfile(
      tracking,
      defaultFocusProfile("hypertrophy"),
    );
    expect(effTrack.targetReps).toBe(10);
    expect(effTrack.backOffReps).toBe(10);

    const custom = defaultSlotConfig("topset_backoff", {
      targetReps: 3,
      backOffReps: 8,
      backOffSets: 3,
      periodized: true,
    });
    const effCustom = applyFocusProfile(
      custom,
      defaultFocusProfile("strength"),
    );
    expect(effCustom.targetReps).toBe(5);
    expect(effCustom.backOffReps).toBe(8);
  });

  it("scales working and back-off sets on deload (min 1) and preserves reps", () => {
    const straight = defaultSlotConfig("straight", {
      targetSets: 4,
      targetReps: 8,
      targetRpe: 8,
      periodized: true,
    });
    const deload = defaultFocusProfile("deload");
    expect(applyFocusProfile(straight, deload)).toMatchObject({
      targetSets: 2,
      targetReps: 8,
      targetRpe: 6.5,
      isDeload: true,
    });

    const singleSet = defaultSlotConfig("straight", {
      targetSets: 1,
      periodized: true,
    });
    expect(applyFocusProfile(singleSet, deload).targetSets).toBe(1);

    const topset = defaultSlotConfig("topset_backoff", {
      targetReps: 5,
      backOffSets: 4,
      backOffReps: 5,
      periodized: true,
    });
    expect(applyFocusProfile(topset, deload)).toMatchObject({
      targetReps: 5,
      targetRpe: 6.5,
      backOffSets: 2,
      backOffReps: 5,
      isDeload: true,
    });
  });
});
