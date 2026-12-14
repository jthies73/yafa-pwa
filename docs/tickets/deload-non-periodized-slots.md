---
title: Should Deload Weeks Ease RPE on Non-Periodized Slots?
status: closed
created: 2026-12-11
resolved: 2026-12-14
scope: yafa-pwa
---

# Should Deload Weeks Ease RPE on Non-Periodized Slots?

## Problem

In `docs/engine-rework-spec.md` (Section 3, Module 3), the behavior of a `periodized: false` slot (e.g., bicep curls, lateral raises) during a deload week is left open:

> _"Deload focus: keeps reps and sets, optionally eases `targetRpe` down to `min(targetRpe, deload.targetRpe)` (or leaves untouched — configurable/explicit in preview)."_

Currently, `applyFocusProfile` in `src/engine/periodization.ts` leaves `periodized: false` slots completely untouched on both working and deload weeks (`isDeload: false`), keeping the mental model of `periodized: false` strictly orthogonal ("periodization never modifies this slot").

## Why It Matters

- **UX clarity**: If a lifter turns off "Follow Plan Periodization" for an isolation lift, silently changing its RPE during a deload week could feel surprising unless explicitly explained in the preview and config sheet.
- **Training ergonomics**: On the other hand, some lifters want isolation work to stay at fixed rep ranges across Hypertrophy/Strength/Peaking weeks, _while still_ getting a lighter deload week (and skipping progression/reset proposals that week).

## Proposed Options

1. **Option A (Current default — Strict opt-out)**: `periodized: false` means plan periodization (including deloads) never modifies the slot or suppresses progression proposals. Simple, zero hidden rules.
2. **Option B (Global deload RPE ease)**: During a deload week, `periodized: false` slots keep their sets and reps, cap `targetRpe` at `min(targetRpe, deload.targetRpe)`, and suppress progression/reset proposals — with a clear "Deload week" pill in `WorkoutPreviewSheet`.
3. **Option C (Per-plan toggle)**: Add a "Deload includes non-periodized exercises" switch in the plan's periodization settings (Phase 3).

## Resolution

**Chosen: Option A — Strict opt-out.** `periodized: false` keeps its strictly orthogonal meaning: plan periodization (including deload weeks) never modifies the slot's sets, reps, or target RPE, nor suppresses progression/reset proposals (`isDeload: false` in `applyFocusProfile`). No code change required; documented across `docs/planning/mesocycles.md` and `docs/engine-rework-spec.md`.
