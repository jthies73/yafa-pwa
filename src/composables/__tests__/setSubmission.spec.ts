import { describe, it, expect } from "vitest";
import { effectScope, nextTick } from "vue";
import type { PrescribedSet } from "../../engine/prescription";
import {
  useWorkoutTracker,
  nextUnfinishedSet,
  prescribedSetEntry,
  setValid,
  syncBackoffsFromTopSet,
  type SetEntry,
  type ExerciseCard,
} from "../useWorkoutTracker";

const setEntry = (overrides: Partial<SetEntry> = {}): SetEntry => ({
  id: "set",
  reps: "",
  weight: "",
  rpe: "",
  done: false,
  completedAt: null,
  ...overrides,
});

// A logged/finished set: done with valid reps + weight (RPE is not part of done).
const doneSet = (overrides: Partial<SetEntry> = {}): SetEntry =>
  setEntry({
    reps: "5",
    weight: "100",
    done: true,
    completedAt: 1,
    ...overrides,
  });

const card = (id: string, sets: SetEntry[]): ExerciseCard => ({
  id,
  exerciseId: `ex-${id}`,
  sets,
});

describe("setValid", () => {
  it("accepts 0 and negative weights (bodyweight / assisted sets)", () => {
    expect(setValid(setEntry({ reps: "5", weight: "0" }))).toBe(true);
    expect(setValid(setEntry({ reps: "5", weight: "-10" }))).toBe(true);
    expect(setValid(setEntry({ reps: "5", weight: "100" }))).toBe(true);
  });

  it("still rejects an empty or non-numeric weight and invalid reps", () => {
    expect(setValid(setEntry({ reps: "5", weight: "" }))).toBe(false);
    expect(setValid(setEntry({ reps: "5", weight: "abc" }))).toBe(false);
    expect(setValid(setEntry({ reps: "0", weight: "100" }))).toBe(false);
    expect(setValid(setEntry({ reps: "", weight: "100" }))).toBe(false);
  });
});

describe("nextUnfinishedSet", () => {
  it("returns the next still-unfinished set in the same card", () => {
    const c = card("a", [doneSet(), setEntry(), setEntry()]);
    expect(nextUnfinishedSet([c], 0, 0)).toEqual({ cardIndex: 0, setIndex: 1 });
  });

  it("skips finished sets (e.g. cold-start filled rows that are already logged)", () => {
    const c = card("a", [doneSet(), doneSet(), setEntry()]);
    expect(nextUnfinishedSet([c], 0, 0)).toEqual({ cardIndex: 0, setIndex: 2 });
  });

  it("crosses into the next card when the current one is fully logged", () => {
    const a = card("a", [doneSet(), doneSet()]);
    const b = card("b", [doneSet(), setEntry()]);
    expect(nextUnfinishedSet([a, b], 0, 1)).toEqual({
      cardIndex: 1,
      setIndex: 1,
    });
  });

  it("never walks backward to an earlier unfinished set in the same card", () => {
    const c = card("a", [setEntry(), doneSet()]);
    // Submitting set 1 (last) leaves set 0 unfinished, but focus does not jump back.
    expect(nextUnfinishedSet([c], 0, 1)).toBeNull();
  });

  it("returns null when nothing remains to log", () => {
    const c = card("a", [doneSet(), doneSet()]);
    expect(nextUnfinishedSet([c], 0, 1)).toBeNull();
  });
});

// ── proposalFor: the set-adjustment recommendation visibility rule ─────────────
// A green dot is offered ONLY on an unfinished set whose immediately-preceding
// set has been submitted (done, with valid reps/weight/RPE) AND whose outcome
// triggers a meaningfully different re-prescription.
const withTracker = <T>(
  fn: (t: ReturnType<typeof useWorkoutTracker>) => T,
): T => {
  const scope = effectScope();
  try {
    return scope.run(() => fn(useWorkoutTracker()))!;
  } finally {
    scope.stop();
  }
};

const target: PrescribedSet = { reps: 5, rpe: 8, weight: 100, role: "top" };

describe("proposalFor", () => {
  it("offers a proposal when a submitted, divergent predecessor precedes an unfinished set", () => {
    withTracker((t) => {
      // Prev 100×5 @ 9.5 is far harder than the target RPE 8 → propose lighter.
      const c = card("a", [
        doneSet({ id: "prev", rpe: "9.5" }),
        setEntry({ id: "cur", target }),
      ]);
      expect(t.proposalFor(c, 1)).not.toBeNull();
    });
  });

  it("offers nothing until the predecessor is submitted", () => {
    withTracker((t) => {
      const c = card("a", [
        setEntry({ id: "prev", reps: "5", weight: "100", rpe: "9.5" }), // not done
        setEntry({ id: "cur", target }),
      ]);
      expect(t.proposalFor(c, 1)).toBeNull();
    });
  });

  it("offers nothing on a set that is already finished", () => {
    withTracker((t) => {
      const c = card("a", [
        doneSet({ id: "prev", rpe: "9.5" }),
        doneSet({ id: "cur", rpe: "8", target }),
      ]);
      expect(t.proposalFor(c, 1)).toBeNull();
    });
  });

  it("offers nothing when the predecessor's outcome is on target (no re-prescription)", () => {
    withTracker((t) => {
      const c = card("a", [
        doneSet({ id: "prev", rpe: "8" }), // 100×5 @ 8 == target → within tolerance
        setEntry({ id: "cur", target }),
      ]);
      expect(t.proposalFor(c, 1)).toBeNull();
    });
  });

  it("offers nothing when the submitted predecessor carries no RPE", () => {
    withTracker((t) => {
      const c = card("a", [
        doneSet({ id: "prev", rpe: "" }), // can't imply an e1RM without RPE
        setEntry({ id: "cur", target }),
      ]);
      expect(t.proposalFor(c, 1)).toBeNull();
    });
  });

  it("offers nothing for the first set (no predecessor)", () => {
    withTracker((t) => {
      const c = card("a", [setEntry({ id: "cur", target })]);
      expect(t.proposalFor(c, 0)).toBeNull();
    });
  });

  it("never offers a green-dot proposal on back-off sets", () => {
    withTracker((t) => {
      const backoffTarget: PrescribedSet = {
        reps: 5,
        rpe: null,
        weight: 90,
        role: "backoff",
        provisional: false,
        backoffFraction: 0.9,
      };
      const c = card("a", [
        doneSet({ id: "top", weight: "100", rpe: "9.5", target }),
        setEntry({ id: "b1", reps: "5", weight: "90", target: backoffTarget }),
      ]);
      expect(t.proposalFor(c, 1)).toBeNull();
    });
  });
});

// ── Live top-set → back-off derivation ────────────────────────────────────────

const topSetBackoffCard = (opts?: {
  prescribedTop?: number | null;
  provisionalBackoff?: number | null;
  backoffFraction?: number;
  backOffCount?: number;
}): ExerciseCard => {
  const prescribedTop =
    opts?.prescribedTop === undefined ? 100 : opts.prescribedTop;
  const fraction = opts?.backoffFraction ?? 0.9;
  const provisionalBackoff =
    opts?.provisionalBackoff === undefined
      ? prescribedTop != null
        ? Math.round(prescribedTop * fraction * 10) / 10
        : null
      : opts.provisionalBackoff;
  const backOffCount = opts?.backOffCount ?? 2;

  const topEntry = prescribedSetEntry({
    reps: 5,
    rpe: 8.5,
    weight: prescribedTop,
    role: "top",
  });
  const backoffs = Array.from({ length: backOffCount }, () =>
    prescribedSetEntry({
      reps: 5,
      rpe: null,
      weight: provisionalBackoff,
      role: "backoff",
      provisional: true,
      backoffFraction: fraction,
    }),
  );
  return card("top-card", [topEntry, ...backoffs]);
};

describe("syncBackoffsFromTopSet", () => {
  it("recalculates provisional back-offs from actual top-set weight and clears provisional flag", () => {
    const c = topSetBackoffCard({ prescribedTop: 100, backoffFraction: 0.9 });
    // Before completion: provisional 90 kg
    expect(c.sets[1].weight).toBe("90");
    expect(c.sets[1].target?.provisional).toBe(true);

    // Lifter hits 105 kg on the top set
    c.sets[0].weight = "105";
    c.sets[0].done = true;
    syncBackoffsFromTopSet(c);

    expect(c.sets[1].weight).toBe("94.5");
    expect(c.sets[1].target?.weight).toBe(94.5);
    expect(c.sets[1].target?.provisional).toBe(false);
    expect(c.sets[2].weight).toBe("94.5");
    expect(c.sets[2].target?.provisional).toBe(false);
  });

  it("recalculates only still-incomplete back-offs when the top set is edited, never overwriting completed ones", () => {
    const c = topSetBackoffCard({ prescribedTop: 100, backoffFraction: 0.9 });
    c.sets[0].weight = "105";
    c.sets[0].done = true;
    syncBackoffsFromTopSet(c);

    // Complete first back-off at 94.5 kg
    c.sets[1].done = true;
    c.sets[1].completedAt = 2000;

    // Correct top set weight to 100 kg
    c.sets[0].weight = "100";
    syncBackoffsFromTopSet(c);

    // Completed back-off stays untouched at 94.5 kg
    expect(c.sets[1].weight).toBe("94.5");
    expect(c.sets[1].target?.weight).toBe(94.5);
    // Remaining incomplete back-off recalculates to 90 kg
    expect(c.sets[2].weight).toBe("90");
    expect(c.sets[2].target?.weight).toBe(90);
    expect(c.sets[2].target?.provisional).toBe(false);
  });

  it("fills empty cold-start back-offs immediately when top set is completed", () => {
    const c = topSetBackoffCard({
      prescribedTop: null,
      provisionalBackoff: null,
      backoffFraction: 0.85,
    });
    expect(c.sets[1].weight).toBe("");
    expect(c.sets[1].target?.provisional).toBe(true);

    c.sets[0].weight = "80";
    c.sets[0].done = true;
    syncBackoffsFromTopSet(c);

    expect(c.sets[1].weight).toBe("68");
    expect(c.sets[1].target?.weight).toBe(68);
    expect(c.sets[1].target?.provisional).toBe(false);
  });

  it("applies the percentage drop in total-load space for bodyweight-offset exercises", () => {
    // bodyweightOffset = 80 kg, actual added top weight = 20 kg → total = 100 kg
    // 10% drop → 90 kg total → 10 kg added
    const c = topSetBackoffCard({ prescribedTop: 15, backoffFraction: 0.9 });
    c.sets[0].weight = "20";
    c.sets[0].done = true;
    syncBackoffsFromTopSet(c, 80);

    expect(c.sets[1].weight).toBe("10");
    expect(c.sets[1].target?.weight).toBe(10);
    expect(c.sets[1].target?.provisional).toBe(false);
  });

  it("reverts incomplete back-offs to provisional when the top set is un-completed, keeping completed ones intact", () => {
    const c = topSetBackoffCard({ prescribedTop: 100, backoffFraction: 0.9 });
    c.sets[0].weight = "110";
    c.sets[0].done = true;
    syncBackoffsFromTopSet(c);
    expect(c.sets[1].weight).toBe("99");
    expect(c.sets[2].weight).toBe("99");

    // Finish B1, then undo the top set
    c.sets[1].done = true;
    c.sets[0].done = false;
    syncBackoffsFromTopSet(c);

    expect(c.sets[1].weight).toBe("99");
    expect(c.sets[1].target?.provisional).toBe(false);
    expect(c.sets[2].weight).toBe("90");
    expect(c.sets[2].target?.weight).toBe(90);
    expect(c.sets[2].target?.provisional).toBe(true);
  });
});

describe("useWorkoutTracker live derivation & cold-start governor", () => {
  it("completeSet / toggleSet and reactive top-set weight edits keep incomplete back-offs synced", async () => {
    const scope = effectScope();
    try {
      const tracker = scope.run(() => useWorkoutTracker())!;
      const c = topSetBackoffCard({ prescribedTop: 100, backoffFraction: 0.9 });
      tracker.cards.value = [c];
      await nextTick();

      // Complete top set at 105 kg
      tracker.cards.value[0].sets[0].weight = "105";
      tracker.completeSet(tracker.cards.value[0], 0);
      expect(tracker.cards.value[0].sets[1].weight).toBe("94.5");
      expect(tracker.cards.value[0].sets[1].target?.provisional).toBe(false);

      // Edit completed top set weight in place (blur without pressing Enter)
      tracker.cards.value[0].sets[0].weight = "110";
      await nextTick();
      expect(tracker.cards.value[0].sets[1].weight).toBe("99");
      expect(tracker.cards.value[0].sets[2].weight).toBe("99");

      // Undo top set via toggleSet → incomplete back-offs revert to provisional 90 kg
      tracker.toggleSet(tracker.cards.value[0], 0);
      expect(tracker.cards.value[0].sets[1].weight).toBe("90");
      expect(tracker.cards.value[0].sets[1].target?.provisional).toBe(true);
    } finally {
      scope.stop();
    }
  });

  it("cold-start straight-set governor auto-fills remaining empty sets from set 1", () => {
    withTracker((t) => {
      const straightTarget: PrescribedSet = {
        reps: 8,
        rpe: 8,
        weight: null,
        role: "straight",
      };
      const c = card("straight-cold", [
        prescribedSetEntry(straightTarget),
        prescribedSetEntry(straightTarget),
        prescribedSetEntry(straightTarget),
      ]);
      c.sets[0].weight = "60";
      t.completeSet(c, 0);

      expect(c.sets[1].weight).toBe("60");
      expect(c.sets[1].target?.weight).toBe(60);
      expect(c.sets[2].weight).toBe("60");
    });
  });
});

describe("addSet", () => {
  it("prefills values and target from the latest set of that exercise", () => {
    withTracker((t) => {
      const c = card("a", [
        setEntry({ id: "s1", reps: "5", weight: "100", rpe: "8", target }),
      ]);
      t.addSet(c);
      expect(c.sets.length).toBe(2);
      const added = c.sets[1];
      expect(added.reps).toBe("5");
      expect(added.weight).toBe("100");
      expect(added.rpe).toBe("8");
      expect(added.done).toBe(false);
      expect(added.target).toEqual(target);
    });
  });

  it("allows mid-session re-prescriptions on added sets when predecessor diverges", () => {
    withTracker((t) => {
      const c = card("a", [
        doneSet({ id: "s1", reps: "5", weight: "100", rpe: "9.5", target }),
        setEntry({ id: "s2", reps: "5", weight: "100", rpe: "8", target }),
      ]);
      t.addSet(c);
      expect(c.sets.length).toBe(3);
      // Set 3 (index 2) has target cloned from Set 2.
      // If Set 2 is also finished with RPE 9.5, Set 3 receives a re-prescription proposal.
      c.sets[1] = doneSet({
        id: "s2",
        reps: "5",
        weight: "100",
        rpe: "9.5",
        target,
      });
      expect(t.proposalFor(c, 2)).not.toBeNull();
    });
  });
});
