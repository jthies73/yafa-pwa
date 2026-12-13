import type { FocusProfile, PeriodizationFocus } from "../db/types";

/**
 * Single source of truth for periodization focuses and their default Focus Profiles.
 *
 * `intensity` and `volume` (0..1) are approximate values used to draw the
 * mesocycle chart. `colorVar` references a CSS token from `style.css` `@theme`.
 */
export interface FocusMeta {
  label: string;
  short: string;
  intensity: number; // 0..1, visualization only
  volume: number; // 0..1, visualization only
  colorVar: string;
}

export const FOCUS_META: Record<PeriodizationFocus, FocusMeta> = {
  hypertrophy: {
    label: "Hypertrophy",
    short: "Hyp",
    intensity: 0.55,
    volume: 0.95,
    colorVar: "var(--color-focus-hypertrophy)",
  },
  strength: {
    label: "Strength",
    short: "Str",
    intensity: 0.8,
    volume: 0.65,
    colorVar: "var(--color-focus-strength)",
  },
  peaking: {
    label: "Peaking",
    short: "Peak",
    intensity: 1.0,
    volume: 0.3,
    colorVar: "var(--color-focus-peaking)",
  },
  deload: {
    label: "Deload",
    short: "DL",
    intensity: 0.4,
    volume: 0.2,
    colorVar: "var(--color-focus-deload)",
  },
};

/** Default Focus Profile presets — pre-filled when picking a focus, editable per week or routine. */
export const DEFAULT_FOCUS_PROFILES: Record<PeriodizationFocus, FocusProfile> =
  {
    hypertrophy: {
      focus: "hypertrophy",
      targetReps: 10,
      targetRpe: 8.0,
      setMultiplier: 1.0,
    },
    strength: {
      focus: "strength",
      targetReps: 5,
      targetRpe: 8.5,
      setMultiplier: 1.0,
    },
    peaking: {
      focus: "peaking",
      targetReps: 2,
      targetRpe: 9.0,
      setMultiplier: 1.0,
    },
    deload: {
      focus: "deload",
      targetReps: null,
      targetRpe: 6.5,
      setMultiplier: 0.5,
    },
  };

/** Fresh copy of the default Focus Profile for a given focus. */
export function defaultFocusProfile(focus: PeriodizationFocus): FocusProfile {
  return { ...DEFAULT_FOCUS_PROFILES[focus] };
}

/** Display/selection order for the focuses. */
export const FOCUS_ORDER: PeriodizationFocus[] = [
  "hypertrophy",
  "strength",
  "peaking",
  "deload",
];

const weeksOf = (focuses: PeriodizationFocus[]): FocusProfile[] =>
  focuses.map((focus) => defaultFocusProfile(focus));

/** One-click starting points surfaced as preset buttons in the editor. */
export const MESOCYCLE_PRESETS: { name: string; weeks: FocusProfile[] }[] = [
  {
    name: "Classic 6-week peak",
    weeks: weeksOf([
      "hypertrophy",
      "hypertrophy",
      "strength",
      "strength",
      "peaking",
      "deload",
    ]),
  },
  {
    name: "4-week accumulation",
    weeks: weeksOf(["hypertrophy", "hypertrophy", "hypertrophy", "deload"]),
  },
];
