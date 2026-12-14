import { describe, it, expect } from "vitest";
import {
  FOCUS_META,
  FOCUS_ORDER,
  MESOCYCLE_PRESETS,
  formatFocusProfile,
  sanitizeFocusProfile,
} from "../periodization";
import type { PeriodizationFocus } from "../../db/types";

const FOCUSES = Object.keys(FOCUS_META) as PeriodizationFocus[];

describe("periodization focus config", () => {
  it("FOCUS_ORDER lists every focus exactly once", () => {
    expect([...FOCUS_ORDER].sort()).toEqual([...FOCUSES].sort());
    expect(new Set(FOCUS_ORDER).size).toBe(FOCUS_ORDER.length);
  });

  it("intensity and volume are normalised to 0..1", () => {
    for (const f of FOCUSES) {
      expect(FOCUS_META[f].intensity).toBeGreaterThanOrEqual(0);
      expect(FOCUS_META[f].intensity).toBeLessThanOrEqual(1);
      expect(FOCUS_META[f].volume).toBeGreaterThanOrEqual(0);
      expect(FOCUS_META[f].volume).toBeLessThanOrEqual(1);
    }
  });

  it("encodes the classic curve: peaking = highest intensity, hypertrophy = highest volume", () => {
    const maxIntensity = Math.max(
      ...FOCUSES.map((f) => FOCUS_META[f].intensity),
    );
    const maxVolume = Math.max(...FOCUSES.map((f) => FOCUS_META[f].volume));
    expect(FOCUS_META.peaking.intensity).toBe(maxIntensity);
    expect(FOCUS_META.hypertrophy.volume).toBe(maxVolume);
    // Deload is the easy week: low on both axes.
    expect(FOCUS_META.deload.volume).toBeLessThan(FOCUS_META.strength.volume);
    expect(FOCUS_META.deload.intensity).toBeLessThan(
      FOCUS_META.strength.intensity,
    );
  });

  it("every focus has a CSS-var color and a label", () => {
    for (const f of FOCUSES) {
      expect(FOCUS_META[f].colorVar).toMatch(/^var\(--color-focus-/);
      expect(FOCUS_META[f].label.length).toBeGreaterThan(0);
      expect(FOCUS_META[f].short.length).toBeGreaterThan(0);
    }
  });

  it("presets only reference known focuses and are non-empty", () => {
    expect(MESOCYCLE_PRESETS.length).toBeGreaterThan(0);
    for (const preset of MESOCYCLE_PRESETS) {
      expect(preset.weeks.length).toBeGreaterThan(0);
      for (const week of preset.weeks) {
        expect(FOCUSES).toContain(week.focus);
      }
    }
  });

  it("sanitizeFocusProfile clamps reps, snaps RPE to 0.5 steps, and preserves deload null reps", () => {
    expect(
      sanitizeFocusProfile({
        focus: "strength",
        targetReps: 0,
        targetRpe: 8.3,
        setMultiplier: 1.0,
      }),
    ).toEqual({
      focus: "strength",
      targetReps: 1,
      targetRpe: 8.5,
      setMultiplier: 1.0,
    });

    expect(
      sanitizeFocusProfile({
        focus: "peaking",
        targetReps: 2.7,
        targetRpe: 12,
      }),
    ).toEqual({
      focus: "peaking",
      targetReps: 3,
      targetRpe: 10,
      setMultiplier: 1.0,
    });

    expect(
      sanitizeFocusProfile({
        focus: "deload",
        targetReps: 8,
        targetRpe: 5.2,
        setMultiplier: 0.05,
      }),
    ).toEqual({
      focus: "deload",
      targetReps: null,
      targetRpe: 6,
      setMultiplier: 0.1,
    });
  });

  it("formatFocusProfile renders working and deload profiles cleanly", () => {
    expect(
      formatFocusProfile({
        focus: "strength",
        targetReps: 5,
        targetRpe: 8.5,
        setMultiplier: 1.0,
      }),
    ).toBe("5 reps @ RPE 8.5");
    expect(
      formatFocusProfile(
        {
          focus: "strength",
          targetReps: 5,
          targetRpe: 8.5,
          setMultiplier: 1.0,
        },
        true,
      ),
    ).toBe("5 @ 8.5");
    expect(
      formatFocusProfile({
        focus: "deload",
        targetReps: null,
        targetRpe: 6.5,
        setMultiplier: 0.5,
      }),
    ).toBe("RPE 6.5 · 50% sets");
    expect(
      formatFocusProfile(
        {
          focus: "deload",
          targetReps: null,
          targetRpe: 6.5,
          setMultiplier: 0.5,
        },
        true,
      ),
    ).toBe("RPE 6.5 · 50%");
  });
});
