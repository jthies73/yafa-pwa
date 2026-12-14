import { describe, it, expect } from "vitest";
import type { RoutineExerciseConfig } from "../../db/types";
import { defaultSlotConfig } from "../../config/progression";
import { getConfigSetCount } from "../progression";

describe("getConfigSetCount", () => {
  it("defaults to 3 without a config", () => {
    expect(getConfigSetCount(undefined)).toBe(3);
  });

  it("counts top set + back-offs for topset_backoff", () => {
    expect(
      getConfigSetCount(
        defaultSlotConfig("topset_backoff", { backOffSets: 2 }),
      ),
    ).toBe(3);
  });

  it("backfills missing optional fields via normalization", () => {
    const partial = {
      setStructure: "topset_backoff",
    } as unknown as RoutineExerciseConfig;
    expect(getConfigSetCount(partial)).toBe(4); // 1 top + default 3 back-offs
  });

  it("uses targetSets for straight sets", () => {
    expect(
      getConfigSetCount(defaultSlotConfig("straight", { targetSets: 5 })),
    ).toBe(5);
  });
});
