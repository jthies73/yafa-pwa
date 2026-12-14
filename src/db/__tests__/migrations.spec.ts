import { describe, it, expect } from "vitest";
import {
  migrateExerciseRecord,
  migrateFocusProfile,
  migratePlanRecord,
  migrateProgressionStateRecord,
  migrateRoutineRecord,
  migrateSlotConfig,
} from "../migrations";
import { normalizeBackupData, type BackupFile } from "../backup";
import { DEFAULT_FOCUS_PROFILES } from "../../config/periodization";

describe("v13 migration helpers", () => {
  it("strips rpeMatrix from exercises and ensures bodyweightFactor", () => {
    const rec: Record<string, unknown> = {
      id: "bench",
      name: "Bench",
      primaryMuscleGroups: ["Chest"],
      rpeMatrix: { 1: { 10: 1 } },
      created_at: 1,
    };
    migrateExerciseRecord(rec);
    expect("rpeMatrix" in rec).toBe(false);
    expect(rec.bodyweightFactor).toBe(0);

    // Preserves explicit bodyweightFactor
    const bwRec: Record<string, unknown> = {
      id: "pullup",
      name: "Pull Up",
      primaryMuscleGroups: ["Lats"],
      bodyweightFactor: 0.9,
      created_at: 1,
    };
    migrateExerciseRecord(bwRec);
    expect(bwRec.bodyweightFactor).toBe(0.9);
  });

  it("strips streak, resetPending, and doubleRepCursor from progressionStates", () => {
    const state: Record<string, unknown> = {
      exerciseId: "squat",
      c1rm: 140,
      regressionStreak: 2,
      resetPending: true,
      doubleRepCursor: 8,
      lastWorkoutId: "w-1",
      updated_at: 1000,
    };
    migrateProgressionStateRecord(state);
    expect(state).toEqual({
      exerciseId: "squat",
      c1rm: 140,
      lastWorkoutId: "w-1",
      updated_at: 1000,
    });
  });

  it("migrates legacy linear, double, topset_backoff, and none slot configs", () => {
    const topset = migrateSlotConfig({
      progressionModel: "topset_backoff",
      progressionParams: {
        topSetTargetReps: 5,
        topSetTargetRpe: 8.5,
        rpeCeiling: 9.5,
        backOffSets: 2,
        backOffRpe: 7,
        percentageDrop: 12,
        weightIncrement: 5,
        incrementUnit: "kg",
        fatigueReduction: 10,
        fatigueReductionUnit: "percent",
      },
      lockedFields: [],
    });
    expect(topset).toEqual({
      setStructure: "topset_backoff",
      targetSets: 3,
      targetReps: 5,
      targetRpe: 8.5,
      backOffSets: 2,
      backOffReps: 5,
      percentageDrop: 12,
      weightIncrement: 5,
      incrementUnit: "kg",
      drivesProgression: true,
      periodized: true,
    });

    const linear = migrateSlotConfig({
      progressionModel: "linear",
      progressionParams: {
        targetSets: 4,
        targetReps: 6,
        targetRpe: 8,
        rpeCeiling: 9,
        weightIncrement: 2.5,
        incrementUnit: "percent",
        fatigueReduction: 10,
        fatigueReductionUnit: "percent",
      },
      targetSets: 4,
      targetReps: 6,
      lockedFields: ["targetReps"],
    });
    expect(linear).toEqual({
      setStructure: "straight",
      targetSets: 4,
      targetReps: 6,
      targetRpe: 8,
      weightIncrement: 2.5,
      incrementUnit: "percent",
      drivesProgression: true,
      periodized: false, // had lockedFields
    });

    const double = migrateSlotConfig({
      progressionModel: "double",
      progressionParams: {
        targetSets: 3,
        minReps: 8,
        maxReps: 12,
        targetRpe: 8.5,
        rpeCeiling: 9.5,
        weightIncrement: 2.5,
        incrementUnit: "kg",
        fatigueReduction: 10,
        fatigueReductionUnit: "percent",
      },
      minReps: 8,
      maxReps: 12,
    });
    expect(double).toEqual({
      setStructure: "straight",
      targetSets: 3,
      targetReps: 12, // maxReps
      targetRpe: 8.5,
      weightIncrement: 2.5,
      incrementUnit: "kg",
      drivesProgression: true,
      periodized: true,
    });

    const none = migrateSlotConfig({
      progressionModel: "none",
      progressionParams: {
        targetSets: 2,
        targetReps: 15,
        targetRpe: 7.5,
        fatigueReduction: 0,
        fatigueReductionUnit: "kg",
      },
    });
    expect(none).toEqual({
      setStructure: "straight",
      targetSets: 2,
      targetReps: 15,
      targetRpe: 7.5,
      weightIncrement: 2.5,
      incrementUnit: "kg",
      drivesProgression: false,
      periodized: true,
    });
  });

  it("migrates legacy plans into block or none periodizationMode with full FocusProfiles", () => {
    const blockPlan: Record<string, unknown> = {
      id: "p1",
      name: "Block Plan",
      routineIds: ["r1"],
      active: true,
      created_at: 100,
      mesocycle: [{ focus: "hypertrophy" }, { focus: "deload" }],
    };
    migratePlanRecord(blockPlan);
    expect(blockPlan.periodizationMode).toBe("block");
    expect(blockPlan.deloadEveryNWeeks).toBeNull();
    expect(blockPlan.mesocycle).toEqual([
      DEFAULT_FOCUS_PROFILES.hypertrophy,
      DEFAULT_FOCUS_PROFILES.deload,
    ]);

    const plainPlan: Record<string, unknown> = {
      id: "p2",
      name: "Plain Plan",
      routineIds: ["r2"],
      active: false,
      created_at: 100,
    };
    migratePlanRecord(plainPlan);
    expect(plainPlan.periodizationMode).toBe("none");
    expect(plainPlan.deloadEveryNWeeks).toBeNull();
    expect(plainPlan.mesocycle).toBeUndefined();

    // v13 → v14: single per-routine FocusProfile wraps into a 1-element rotation array
    const v13DupPlan: Record<string, unknown> = {
      id: "p3",
      name: "DUP Plan",
      routineIds: ["r1"],
      active: false,
      created_at: 100,
      periodizationMode: "dup",
      deloadEveryNWeeks: 4,
      routineFocuses: {
        r1: { focus: "strength", targetReps: 5, targetRpe: 8.5 },
      },
    };
    migratePlanRecord(v13DupPlan);
    expect(v13DupPlan.routineFocuses).toEqual({
      r1: [
        {
          focus: "strength",
          targetReps: 5,
          targetRpe: 8.5,
          setMultiplier: 1.0,
        },
      ],
    });
    // Idempotent on already-migrated array
    migratePlanRecord(v13DupPlan);
    expect(v13DupPlan.routineFocuses).toEqual({
      r1: [
        {
          focus: "strength",
          targetReps: 5,
          targetRpe: 8.5,
          setMultiplier: 1.0,
        },
      ],
    });
  });

  it("is strictly idempotent across repeated runs and backup normalization", () => {
    const routine: Record<string, unknown> = {
      id: "r1",
      name: "Upper",
      exercises: [
        {
          exerciseId: "bench",
          config: {
            progressionModel: "double",
            progressionParams: {
              targetSets: 3,
              minReps: 6,
              maxReps: 10,
              targetRpe: 8,
              rpeCeiling: 9,
              weightIncrement: 2.5,
              incrementUnit: "kg",
              fatigueReduction: 10,
              fatigueReductionUnit: "percent",
            },
          },
        },
      ],
      created_at: 1,
    };
    migrateRoutineRecord(routine);
    const once = JSON.parse(JSON.stringify(routine));
    migrateRoutineRecord(routine);
    expect(routine).toEqual(once);

    const backupData = {
      exercises: [
        {
          id: "bench",
          name: "Bench",
          primaryMuscleGroups: ["Chest"],
          rpeMatrix: { 1: { 10: 1 } },
          created_at: 1,
        },
      ],
      routines: [routine],
      plans: [
        {
          id: "p1",
          name: "Block",
          routineIds: ["r1"],
          active: true,
          created_at: 1,
          mesocycle: [{ focus: "strength" }],
        },
      ],
      workouts: [],
      progressionStates: [
        {
          exerciseId: "bench",
          c1rm: 100,
          regressionStreak: 1,
          resetPending: false,
          lastWorkoutId: null,
          updated_at: 1,
        },
      ],
    } as unknown as BackupFile["data"];

    normalizeBackupData(backupData);
    const afterFirst = JSON.parse(JSON.stringify(backupData));
    normalizeBackupData(backupData);
    expect(backupData).toEqual(afterFirst);
    expect(backupData.plans[0].periodizationMode).toBe("block");
    expect(backupData.plans[0].mesocycle?.[0]).toEqual(
      migrateFocusProfile({ focus: "strength" }),
    );
    expect("rpeMatrix" in backupData.exercises[0]).toBe(false);
    expect("regressionStreak" in backupData.progressionStates![0]).toBe(false);
  });
});
