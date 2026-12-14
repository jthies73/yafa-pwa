import { db } from "./db";
import { BODYWEIGHT_TYPE_ID } from "./measurements";
import { defaultFocusProfile } from "../config/periodization";
import type {
  Exercise,
  MeasurementType,
  Routine,
  Plan,
  AnalyticsChartConfig,
} from "./types";

const measurementTypes: MeasurementType[] = [
  {
    id: BODYWEIGHT_TYPE_ID,
    name: "Bodyweight",
    category: "WEIGHT",
    isSystem: true,
    created_at: Date.now(),
  },
];

const defaultCharts: AnalyticsChartConfig[] = [
  {
    id: "default-workouts-per-week",
    name: "Workouts Per Week",
    sourceKind: "global",
    metric: "workouts",
    bucket: "week",
    order: 0,
    created_at: Date.now(),
  },
];

const exercises: Exercise[] = [
  // ── jthies73's favourites ────────────────────────────────────────────────────
  {
    id: "barbell-back-squat",
    name: "Barbell Back Squat",
    primaryMuscleGroups: ["Quads", "Glutes", "Hamstrings"],
    secondaryMuscleGroups: ["Lower Back", "Core"],
    notes: "",
    bodyweightFactor: 0,
    created_at: Date.now(),
  },
  {
    id: "barbell-bench-press",
    name: "Barbell Bench Press",
    primaryMuscleGroups: ["Lower Chest", "Upper Chest"],
    secondaryMuscleGroups: ["Front Delts", "Triceps", "Core"],
    notes: "",
    bodyweightFactor: 0,
    created_at: Date.now(),
  },
  {
    id: "bicep-curl",
    name: "Barbell Bicep Curl",
    primaryMuscleGroups: ["Biceps"],
    secondaryMuscleGroups: ["Forearms"],
    notes: "",
    bodyweightFactor: 0,
    created_at: Date.now(),
  },
  {
    id: "conventional-deadlift",
    name: "Conventional Deadlift",
    primaryMuscleGroups: ["Hamstrings", "Glutes", "Lower Back"],
    secondaryMuscleGroups: ["Quads", "Lats", "Traps", "Forearms"],
    notes: "",
    bodyweightFactor: 0,
    created_at: Date.now(),
  },
  {
    id: "dumbbell-lateral-raise",
    name: "Dumbbell Lateral Raise",
    primaryMuscleGroups: ["Side Delts"],
    secondaryMuscleGroups: ["Traps"],
    notes: "",
    bodyweightFactor: 0,
    created_at: Date.now(),
  },
  {
    id: "overhead-press",
    name: "Overhead Press",
    primaryMuscleGroups: ["Front Delts", "Side Delts"],
    secondaryMuscleGroups: ["Triceps", "Upper Chest", "Core"],
    notes: "",
    bodyweightFactor: 0,
    created_at: Date.now(),
  },
  {
    id: "hyperextensions",
    name: "Hyperextensions",
    primaryMuscleGroups: ["Hamstrings", "Glutes", "Lower Back"],
    secondaryMuscleGroups: [],
    notes: "",
    bodyweightFactor: 0,
    created_at: Date.now(),
  },
  {
    id: "leg-extensions",
    name: "Leg Extensions",
    primaryMuscleGroups: ["Quads"],
    secondaryMuscleGroups: [],
    notes: "",
    bodyweightFactor: 0,
    created_at: Date.now(),
  },
  {
    id: "leg-curl",
    name: "Leg Curl",
    primaryMuscleGroups: ["Hamstrings"],
    secondaryMuscleGroups: [],
    notes: "",
    bodyweightFactor: 0,
    created_at: Date.now(),
  },
  {
    id: "leg-press",
    name: "Leg Press",
    primaryMuscleGroups: ["Quads", "Hamstrings", "Glutes"],
    secondaryMuscleGroups: ["Calves"],
    notes: "",
    bodyweightFactor: 0,
    created_at: Date.now(),
  },
  {
    id: "pendley-row",
    name: "Pendley Row",
    primaryMuscleGroups: ["Upper Back"],
    secondaryMuscleGroups: ["Lats", "Lower Back"],
    notes: "",
    bodyweightFactor: 0,
    created_at: Date.now(),
  },
  {
    id: "pull-ups-weighted",
    name: "Pull Ups (Weighted)",
    primaryMuscleGroups: ["Lats", "Upper Back"],
    secondaryMuscleGroups: ["Biceps", "Forearms"],
    notes: "",
    bodyweightFactor: 0,
    created_at: Date.now(),
  },
  {
    id: "seated-row",
    name: "Seated Row",
    primaryMuscleGroups: ["Upper Back", "Lats"],
    secondaryMuscleGroups: ["Forearms"],
    notes: "",
    bodyweightFactor: 0,
    created_at: Date.now(),
  },
  {
    id: "triceps-pushdowns",
    name: "Triceps Pushdowns",
    primaryMuscleGroups: ["Triceps"],
    secondaryMuscleGroups: [],
    notes: "",
    bodyweightFactor: 0,
    created_at: Date.now(),
  },
];

const routines: Routine[] = [
  {
    id: "upper-body",
    name: "Upper Body",
    exercises: [
      {
        exerciseId: "overhead-press",
        config: {
          setStructure: "topset_backoff",
          targetSets: 3,
          targetReps: 6,
          targetRpe: 8,
          backOffSets: 3,
          backOffReps: 6,
          percentageDrop: 10,
          weightIncrement: 2.5,
          incrementUnit: "kg",
          drivesProgression: true,
          periodized: true,
        },
      },
      {
        exerciseId: "pull-ups-weighted",
        config: {
          setStructure: "straight",
          targetSets: 2,
          targetReps: 10,
          targetRpe: 8,
          weightIncrement: 2.5,
          incrementUnit: "kg",
          drivesProgression: true,
          periodized: true,
        },
      },
      {
        exerciseId: "barbell-bench-press",
        config: {
          setStructure: "straight",
          targetSets: 2,
          targetReps: 10,
          targetRpe: 8,
          weightIncrement: 2.5,
          incrementUnit: "kg",
          drivesProgression: true,
          periodized: true,
        },
      },
      {
        exerciseId: "seated-row",
        config: {
          setStructure: "straight",
          targetSets: 2,
          targetReps: 12,
          targetRpe: 8,
          weightIncrement: 2.5,
          incrementUnit: "kg",
          drivesProgression: true,
          periodized: false,
        },
      },
      {
        exerciseId: "triceps-pushdowns",
        config: {
          setStructure: "straight",
          targetSets: 3,
          targetReps: 15,
          targetRpe: 8,
          weightIncrement: 2.5,
          incrementUnit: "kg",
          drivesProgression: true,
          periodized: false,
        },
      },
    ],
    created_at: Date.now(),
  },
  {
    id: "lower-body",
    name: "Lower Body",
    exercises: [
      {
        exerciseId: "barbell-back-squat",
        config: {
          setStructure: "topset_backoff",
          targetSets: 3,
          targetReps: 5,
          targetRpe: 8,
          backOffSets: 2,
          backOffReps: 5,
          percentageDrop: 10,
          weightIncrement: 2.5,
          incrementUnit: "kg",
          drivesProgression: true,
          periodized: true,
        },
      },
      {
        exerciseId: "hyperextensions",
        config: {
          setStructure: "straight",
          targetSets: 2,
          targetReps: 10,
          targetRpe: 9,
          weightIncrement: 2.5,
          incrementUnit: "kg",
          drivesProgression: true,
          periodized: false,
        },
      },
      {
        exerciseId: "leg-extensions",
        config: {
          setStructure: "straight",
          targetSets: 2,
          targetReps: 15,
          targetRpe: 8,
          weightIncrement: 2.5,
          incrementUnit: "kg",
          drivesProgression: true,
          periodized: false,
        },
      },
    ],
    created_at: Date.now(),
  },
  {
    id: "full-body",
    name: "Full Body",
    exercises: [
      {
        exerciseId: "conventional-deadlift",
        config: {
          setStructure: "topset_backoff",
          targetSets: 3,
          targetReps: 4,
          targetRpe: 8,
          backOffSets: 3,
          backOffReps: 4,
          percentageDrop: 10,
          weightIncrement: 5,
          incrementUnit: "kg",
          drivesProgression: true,
          periodized: true,
        },
      },
      {
        exerciseId: "barbell-bench-press",
        config: {
          setStructure: "straight",
          targetSets: 2,
          targetReps: 12,
          targetRpe: 8,
          weightIncrement: 2.5,
          incrementUnit: "kg",
          drivesProgression: true,
          periodized: true,
        },
      },
      {
        exerciseId: "pendley-row",
        config: {
          setStructure: "straight",
          targetSets: 2,
          targetReps: 8,
          targetRpe: 9,
          weightIncrement: 2.5,
          incrementUnit: "kg",
          drivesProgression: true,
          periodized: true,
        },
      },
      {
        exerciseId: "bicep-curl",
        config: {
          setStructure: "straight",
          targetSets: 2,
          targetReps: 15,
          targetRpe: 8,
          weightIncrement: 2.5,
          incrementUnit: "kg",
          drivesProgression: true,
          periodized: false,
        },
      },
    ],
    created_at: Date.now(),
  },
];

const plans: Plan[] = [
  {
    id: "plan-powerbuilding-2026",
    name: "Powerbuilding 2026",
    routineIds: ["upper-body", "lower-body", "full-body"],
    active: true,
    created_at: Date.now(),
    periodizationMode: "block",
    mesocycle: [
      defaultFocusProfile("hypertrophy"),
      defaultFocusProfile("hypertrophy"),
      defaultFocusProfile("strength"),
      defaultFocusProfile("strength"),
      defaultFocusProfile("peaking"),
      defaultFocusProfile("deload"),
    ],
    deloadEveryNWeeks: null,
  },
];

/**
 * Checks if the database is empty, and if so, seeds it with initial default data.
 */
export async function seedDatabase() {
  const count = await db.exercises.count();
  if (count > 0) {
    console.log("YAFA: Database already contains data. Skipping seeding.");
    return;
  }

  console.log("YAFA: Database is empty. Seeding initial data...");

  try {
    await db.transaction(
      "rw",
      [
        db.exercises,
        db.routines,
        db.plans,
        db.measurementTypes,
        db.analyticsCharts,
      ],
      async () => {
        await db.exercises.bulkAdd(exercises);
        await db.routines.bulkAdd(routines);
        await db.plans.bulkAdd(plans);
        await db.measurementTypes.bulkAdd(measurementTypes);
        await db.analyticsCharts.bulkAdd(defaultCharts);
      },
    );
    console.log("YAFA: Seeding completed successfully!");
  } catch (error) {
    console.error("YAFA: Error seeding database", error);
    throw error;
  }
}
