import type {
  FocusProfile,
  PeriodizationFocus,
  PeriodizationMode,
  WorkingFocus,
} from "../db/types";
import { MATRIX_MAX_RPE, MATRIX_MIN_RPE, RPE_STEP } from "../engine/constants";

/** Display options for the plan periodization mode segmented selector. */
export const PERIODIZATION_MODES: {
  value: PeriodizationMode;
  label: string;
}[] = [
  { value: "none", label: "None" },
  { value: "block", label: "Block" },
  { value: "dup", label: "DUP" },
];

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

/** Clamp/snap a FocusProfile's editable fields into valid ranges before persisting. */
export function sanitizeFocusProfile(profile: FocusProfile): FocusProfile {
  const defaults = DEFAULT_FOCUS_PROFILES[profile.focus];
  const rawRpe = Number.isFinite(profile.targetRpe)
    ? profile.targetRpe
    : defaults.targetRpe;
  const clampedRpe = Math.min(
    MATRIX_MAX_RPE,
    Math.max(MATRIX_MIN_RPE, Math.round(rawRpe / RPE_STEP) * RPE_STEP),
  );

  const isDeload = profile.focus === "deload";
  const targetReps = isDeload
    ? null
    : Math.max(
        1,
        Math.round(
          profile.targetReps != null && Number.isFinite(profile.targetReps)
            ? profile.targetReps
            : (defaults.targetReps ?? 8),
        ),
      );

  const rawMult =
    profile.setMultiplier != null && Number.isFinite(profile.setMultiplier)
      ? profile.setMultiplier
      : (defaults.setMultiplier ?? (isDeload ? 0.5 : 1.0));
  const setMultiplier =
    Math.round(Math.min(2, Math.max(0.1, rawMult)) * 100) / 100;

  return {
    focus: profile.focus,
    targetReps,
    targetRpe: clampedRpe,
    setMultiplier,
  };
}

/** Human-readable summary of a FocusProfile's targets (e.g. "10 reps @ RPE 8" or "10 @ 8"). */
export function formatFocusProfile(
  profile: FocusProfile,
  compact = false,
): string {
  const mult =
    profile.setMultiplier ?? (profile.focus === "deload" ? 0.5 : 1.0);
  const volPct = Math.round(mult * 100);

  if (profile.targetReps == null) {
    return compact
      ? `RPE ${profile.targetRpe} · ${volPct}%`
      : `RPE ${profile.targetRpe} · ${volPct}% sets`;
  }

  const base = compact
    ? `${profile.targetReps} @ ${profile.targetRpe}`
    : `${profile.targetReps} reps @ RPE ${profile.targetRpe}`;
  if (volPct !== 100) {
    return compact ? `${base} · ${volPct}%` : `${base} · ${volPct}% sets`;
  }
  return base;
}

/** Display/selection order for the focuses. */
export const FOCUS_ORDER: PeriodizationFocus[] = [
  "hypertrophy",
  "strength",
  "peaking",
  "deload",
];

/** Working focuses (non-deload) that support per-slot custom rep overrides. */
export const WORKING_FOCUS_ORDER: WorkingFocus[] = [
  "hypertrophy",
  "strength",
  "peaking",
];

const weeksOf = (focuses: PeriodizationFocus[]): FocusProfile[] =>
  focuses.map((focus) => defaultFocusProfile(focus));

/** One-click starting points surfaced as preset buttons in Block mode. */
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

/** Starter session-to-session rotations for DUP mode. */
export const DUP_ROTATION_PRESETS: {
  name: string;
  profiles: FocusProfile[];
}[] = [
  {
    name: "Hyp / Str",
    profiles: weeksOf(["hypertrophy", "strength"]),
  },
  {
    name: "Hyp / Str / Peak",
    profiles: weeksOf(["hypertrophy", "strength", "peaking"]),
  },
];
