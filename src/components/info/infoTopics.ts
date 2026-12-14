// ----------------------------------------------
// Plain-language explanations for the app's domain terms, surfaced by InfoIcon.vue
// as a tap-to-open bottom sheet next to each label. Content only — no logic — so
// the copy lives in one editable place instead of scattered through templates.
//
// Keys are referenced by `<InfoIcon topic="…" />`. Bodies may use blank lines to
// separate paragraphs (rendered with whitespace preserved).
// ----------------------------------------------

export interface InfoTopic {
  title: string;
  body: string;
}

export const INFO_TOPICS: Record<string, InfoTopic> = {
  targetRpe: {
    title: "Target RPE",
    body: `RPE (Rate of Perceived Exertion) is how hard a set felt, from 6 (easy) to 10 (no reps left in the tank). The target RPE is the effort each working set aims for.

It does double duty: it sets the prescribed weight (via the RPE matrix) AND it's what your logged sets are judged against to decide whether you progress, hold, or regress.`,
  },
  adherenceScore: {
    title: "Adherence Score",
    body: `The percentage of prescribed working sets you completed in this session (0–100%). It's a feedback signal only — it never changes your training max (c1RM).

Skipping prescribed sets lowers the score proportionally. Extra or unplanned sets neither penalize the score nor push it above 100%, and weight, rep, or RPE differences do not affect it.`,
  },
  rpeMatrix: {
    title: "RPE Matrix",
    body: `A lookup table mapping reps × RPE to a percentage of your 1-rep max. For example, 5 reps at RPE 8 might be ~84%.

It's the engine's model of effort. The app uses it both ways: to turn your training max (c1RM) into a prescribed weight, and to estimate a 1RM from any set you log.`,
  },
  setStructure: {
    title: "Set Structure",
    body: `How sets are prescribed and evaluated for this slot:

• Straight Sets — all working sets share the same target reps and RPE. Hit every set at target to earn a progression proposal.
• Top Set + Back-Off — one top set sets the pace (and drives progression), followed by lighter back-off sets automatically calculated from your actual logged top-set weight.`,
  },
  drivesProgression: {
    title: "Drives Progression",
    body: `Controls whether this slot proposes c1RM updates on the workout summary sheet after you finish.

Turn it off for accessories or secondary slots where you still want prescribed weights derived from c1RM without triggering progression or reset proposals.`,
  },
  periodized: {
    title: "Follow Plan Periodization",
    body: `When enabled, your plan's active Focus Profile (Block week or DUP session rotation) sets this slot's target reps, target RPE, and deload volume.

Turn it off for isolation or accessory work that should keep its own fixed sets, reps, and RPE across every week.`,
  },
  focusReps: {
    title: "Reps per Focus",
    body: `By default, a periodized exercise uses the plan's Focus Profile target reps. Switch to Custom when a specific lift needs its own rep ranges per phase — for example, Squat at 6 / 4 / 2 while DB Press runs at 12 / 8 / 6.

Leave any focus blank to fall back to the plan's default. Target RPE always follows the plan.`,
  },
  mesocycle: {
    title: "Periodization",
    body: `Shape target reps, RPE, and deload volume across your plan without editing every exercise:

• None — every slot uses its own configured sets, reps, and RPE.
• Block — an ordered cycle of training weeks (e.g. Hypertrophy → Strength → Peaking → Deload) applied to all routines in that week.
• DUP (Daily Undulating) — each routine rotates through its own ordered list of Focus Profiles across consecutive sessions (e.g. Hypertrophy → Strength → Peaking), with optional periodic deload weeks.

Individual exercises can opt in or out via Follow Plan Periodization, and optionally set custom rep targets per focus.`,
  },
  c1rm: {
    title: "Training Max (c1RM)",
    body: `Your "calculative 1RM" — the single working strength anchor every prescribed weight derives from (in total-load space).

After a workout, the engine proposes c1RM updates on the summary sheet for you to confirm or skip. You can also edit, reset (−10%), or clear c1RM manually here at any time.`,
  },
  e1rm: {
    title: "Estimated 1RM (e1RM)",
    body: `A 1-rep-max estimate read off any single set via the RPE matrix (weight ÷ the matrix percentage for those reps and RPE).

It's an analytics signal for tracking trend and spotting PRs. It doesn't directly set your weights — but if your demonstrated e1RM diverges by more than 10% from your c1RM, the engine proposes a recalibration on the summary sheet.`,
  },
  rpe: {
    title: "RPE",
    body: `Rate of Perceived Exertion — how hard a set felt on a 6–10 scale.

RPE 10 means a true max (no reps left); RPE 8 means about two reps in reserve. Logging RPE lets the app gauge effort and estimate your strength without you ever testing a true 1RM.`,
  },
  volumeLoad: {
    title: "Volume Load",
    body: `Total tonnage for the session: every working set's weight × reps, summed.

A rough gauge of how much work you did. Useful for comparing sessions and tracking volume across a block.`,
  },
  prTypes: {
    title: "Personal Records",
    body: `Markers earned when a session beats your history:

• e1RM PR — your best estimated 1-rep max for the exercise.
• Volume PR — the most tonnage you've done for the exercise in one session.`,
  },
  percentageDrop: {
    title: "% Drop",
    body: `How much lighter back-off sets are compared to your actual logged top set (in total-load space).

For example, a 10% drop sets back-off weight to 90% of whatever top-set weight you actually log during the session — before the top set is logged, a provisional weight is shown.`,
  },
  backOffSets: {
    title: "Back-Off Sets",
    body: `The number of lighter sets performed after the top set. Back-off sets accumulate volume at a lower intensity and never block progression or trigger resets.`,
  },
  backOffReps: {
    title: "Back-Off Reps",
    body: `Explicit target reps for each back-off set.

When Back-Off Reps matches Top Set Reps, plan periodization updates both together. Set a different number here to keep custom back-off reps independent of periodization.`,
  },
  weightIncrement: {
    title: "Weight Increment",
    body: `How much your training max (c1RM) rises after a successful session — set it in kg or as a percent of your current training max (c1RM).

A flat kg amount gives consistent jumps regardless of where you are on the strength curve. A percent amount scales with your training max (c1RM), so early gains are larger and increments slow naturally as you approach your ceiling.

Keep it conservative: the app never skips a progression step, so a small increment that sticks every session outperforms an optimistic one that repeatedly stalls.`,
  },
  calculator: {
    title: "RPE Calculator",
    body: `Enter any two of reps, weight, and RPE — the third is calculated using your training max (c1RM) and the RPE matrix.

Results are most accurate in the 1–10 rep range at RPE 7–10. Outside that window the calculation is less reliable since values are clamped at the boundaries of the RPE matrix.`,
  },
};
