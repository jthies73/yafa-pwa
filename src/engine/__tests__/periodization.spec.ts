import { describe, it, expect } from "vitest";
import type { FocusProfile, Plan } from "../../db/types";
import { defaultFocusProfile } from "../../config/periodization";
import { defaultSlotConfig } from "../../config/progression";
import { DAY_MS, WEEK_MS } from "../constants";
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
      sourceFocus: null,
      weekIndex: null,
      weekCount: null,
      rotationIndex: null,
      rotationCount: null,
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
      sourceFocus: "strength",
      weekIndex: 0,
      weekCount: 3,
      isDeload: false,
    });
    expect(resolveFocusProfile(p, "r1", WEEK_MS)).toMatchObject({
      profile: w1,
      sourceFocus: "strength",
      weekIndex: 1,
      isDeload: false,
    });
    expect(resolveFocusProfile(p, "r1", 2 * WEEK_MS)).toMatchObject({
      profile: w2,
      sourceFocus: "strength", // carried from preceding working week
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

  it("rotates per-routine FocusProfiles session-to-session in 'dup' mode with periodic deloads", () => {
    const hyp = defaultFocusProfile("hypertrophy");
    const str = defaultFocusProfile("strength");
    const peak = defaultFocusProfile("peaking");

    const p = makePlan({
      periodizationMode: "dup",
      routineIds: ["r1"],
      deloadEveryNWeeks: 4, // 3 working weeks + 1 deload week
      routineFocuses: { r1: [hyp, str, peak] },
    });

    // Session 1 (0 prior) → Hypertrophy
    const s1 = 0;
    expect(resolveFocusProfile(p, "r1", s1, [])).toMatchObject({
      profile: hyp,
      sourceFocus: "hypertrophy",
      rotationIndex: 0,
      rotationCount: 3,
      weekIndex: 0,
      weekCount: 4,
      isDeload: false,
    });

    // Session 2 (1 prior) → Strength
    const s2 = 2 * DAY_MS;
    expect(resolveFocusProfile(p, "r1", s2, [s1])).toMatchObject({
      profile: str,
      sourceFocus: "strength",
      rotationIndex: 1,
      rotationCount: 3,
      isDeload: false,
    });

    // Session 3 (2 prior) → Peaking
    const s3 = 4 * DAY_MS;
    expect(resolveFocusProfile(p, "r1", s3, [s1, s2])).toMatchObject({
      profile: peak,
      sourceFocus: "peaking",
      rotationIndex: 2,
      rotationCount: 3,
      isDeload: false,
    });

    // Session 4 wraps back to Hypertrophy
    const s4 = WEEK_MS;
    expect(resolveFocusProfile(p, "r1", s4, [s1, s2, s3])).toMatchObject({
      profile: hyp,
      rotationIndex: 0,
      isDeload: false,
    });

    // Week 3 (4th week): deload overrides working focus, preserving current rotation step's reps
    // With 4 prior working sessions, next rotation step is index 1 (Strength, 5 reps).
    const dlTs = 3 * WEEK_MS + DAY_MS;
    const dlRes = resolveFocusProfile(p, "r1", dlTs, [s1, s2, s3, s4]);
    expect(dlRes).toMatchObject({
      weekIndex: 3,
      weekCount: 4,
      rotationIndex: 1,
      sourceFocus: "strength",
      isDeload: true,
      profile: {
        focus: "deload",
        targetReps: 5,
        targetRpe: 6.5,
        setMultiplier: 0.5,
      },
    });

    // Week 4 (after deload): the deload session does NOT consume a working rotation step,
    // so the lifter picks up right at Strength (index 1)!
    const postDl = 4 * WEEK_MS;
    expect(
      resolveFocusProfile(p, "r1", postDl, [s1, s2, s3, s4, dlTs]),
    ).toMatchObject({
      profile: str,
      rotationIndex: 1,
      weekIndex: 0,
      isDeload: false,
    });
  });

  it("honors dupRotationOverride to manually set next session's focus", () => {
    const hyp = defaultFocusProfile("hypertrophy");
    const str = defaultFocusProfile("strength");
    const peak = defaultFocusProfile("peaking");
    const overrideAt = 10 * DAY_MS;
    const p = makePlan({
      periodizationMode: "dup",
      deloadEveryNWeeks: null,
      routineFocuses: { r1: [hyp, str, peak] },
      dupRotationOverride: { r1: { focusIndex: 2, setAt: overrideAt } },
    });

    // Before override: normal count-based rotation
    expect(resolveFocusProfile(p, "r1", 5 * DAY_MS, [DAY_MS])).toMatchObject({
      profile: str,
      rotationIndex: 1,
    });

    // Right at/after override: jumps to index 2 (Peaking), ignoring older workouts
    expect(
      resolveFocusProfile(p, "r1", overrideAt + DAY_MS, [DAY_MS, 5 * DAY_MS]),
    ).toMatchObject({
      profile: peak,
      rotationIndex: 2,
    });

    // One workout completed after override advances from 2 → 0 (Hypertrophy)
    expect(
      resolveFocusProfile(p, "r1", overrideAt + 3 * DAY_MS, [
        DAY_MS,
        overrideAt + DAY_MS,
      ]),
    ).toMatchObject({
      profile: hyp,
      rotationIndex: 0,
    });
  });

  it("supports DUP single-focus routines without periodic deloads", () => {
    const prof = defaultFocusProfile("strength");
    const p = makePlan({
      periodizationMode: "dup",
      deloadEveryNWeeks: null,
      routineFocuses: { r1: [prof] },
    });
    expect(resolveFocusProfile(p, "r1", 10 * WEEK_MS)).toEqual({
      mode: "dup",
      profile: prof,
      sourceFocus: "strength",
      weekIndex: null,
      weekCount: null,
      rotationIndex: 0,
      rotationCount: 1,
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

  it("honors per-slot focusReps overrides and carries them into deload via sourceFocus", () => {
    const squat = defaultSlotConfig("straight", {
      targetSets: 4,
      targetReps: 8,
      targetRpe: 8,
      periodized: true,
      focusReps: { hypertrophy: 6, strength: 3 },
    });

    // Custom reps override plan defaults, while targetRpe still follows plan
    expect(
      applyFocusProfile(squat, defaultFocusProfile("hypertrophy")),
    ).toMatchObject({
      targetSets: 4,
      targetReps: 6,
      targetRpe: 8.0,
      isDeload: false,
    });
    expect(
      applyFocusProfile(squat, defaultFocusProfile("strength")),
    ).toMatchObject({
      targetReps: 3,
      targetRpe: 8.5,
    });
    // Unset focus (peaking) falls back to plan's FocusProfile targetReps
    expect(
      applyFocusProfile(squat, defaultFocusProfile("peaking")),
    ).toMatchObject({
      targetReps: 2,
      targetRpe: 9.0,
    });
    // Deload week preserves custom focusReps of the preceding/active sourceFocus
    expect(
      applyFocusProfile(squat, defaultFocusProfile("deload"), "strength"),
    ).toMatchObject({
      targetSets: 2,
      targetReps: 3,
      targetRpe: 6.5,
      isDeload: true,
    });
  });

  it("leaves periodized = false slots untouched on both working and deload profiles", () => {
    const cfg = defaultSlotConfig("straight", {
      targetSets: 3,
      targetReps: 12,
      targetRpe: 8,
      periodized: false,
      focusReps: { hypertrophy: 6 },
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
