<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from "vue";
import { useRouter } from "vue-router";
import { liveQuery } from "dexie";
import { db } from "../db/db";
import type {
  Plan,
  Routine,
  Exercise,
  RoutineExerciseConfig,
  FocusProfile,
} from "../db/types";
import {
  setPlanActive,
  updatePlan,
  deletePlan,
  createRoutine,
  getExercisesByIds,
  getRoutinesByIds,
  getRoutineWorkoutStartTimes,
  setPlanPeriodization,
  setPlanWeekOverride,
  type PlanInput,
  type PlanPeriodizationInput,
  type RoutineInput,
} from "../db/repository";
import {
  FOCUS_META,
  FOCUS_ORDER,
  formatFocusProfile,
} from "../config/periodization";
import { getConfigSetCount } from "../utils/progression";
import {
  applyFocusProfile,
  resolveFocusProfile,
  weekBoundary,
  weekProgressFrom,
  type ResolvedPeriodization,
} from "../engine/periodization";
import AppFab from "./AppFab.vue";
import PlanFormSheet from "./PlanFormSheet.vue";
import RoutineFormSheet from "./RoutineFormSheet.vue";
import MesocycleChart from "./MesocycleChart.vue";
import MesocycleSheet from "./MesocycleSheet.vue";
import InfoIcon from "./InfoIcon.vue";
import ConfirmDialog from "./ConfirmDialog.vue";

const props = defineProps<{
  id: string;
}>();

const router = useRouter();

const plan = ref<Plan | null>(null);
const routines = ref<Routine[]>([]);
const exercisesMap = ref<Record<string, Exercise>>({});
const routineResolutions = ref<Record<string, ResolvedPeriodization>>({});
const loading = ref(true);

let subscription: { unsubscribe(): void } | undefined;

onMounted(() => {
  subscription = liveQuery(async () => {
    const p = await db.plans.get(props.id);
    if (!p) return null;

    const validRoutines = await getRoutinesByIds(p.routineIds);
    const eMap: Record<string, Exercise> = Object.fromEntries(
      await getExercisesByIds(
        validRoutines.flatMap((r) => r.exercises.map((e) => e.exerciseId)),
      ),
    );

    const now = Date.now();
    const resolutions: Record<string, ResolvedPeriodization> = {};
    if (p.periodizationMode !== "none") {
      await Promise.all(
        validRoutines.map(async (r) => {
          const prior =
            p.periodizationMode === "dup"
              ? await getRoutineWorkoutStartTimes(r.id, now)
              : [];
          resolutions[r.id] = resolveFocusProfile(p, r.id, now, prior);
        }),
      );
    }

    return {
      plan: p,
      routines: validRoutines,
      exercisesMap: eMap,
      routineResolutions: resolutions,
    };
  }).subscribe({
    next: (result) => {
      loading.value = false;
      if (result) {
        plan.value = result.plan;
        routines.value = result.routines;
        exercisesMap.value = result.exercisesMap;
        routineResolutions.value = result.routineResolutions;
      }
    },
    error: (err) => {
      loading.value = false;
      console.error("Error loading plan details:", err);
    },
  });
});

onUnmounted(() => {
  if (subscription) subscription.unsubscribe();
});

const goBack = () => {
  router.push({ name: "plans" });
};

const setActiveState = async () => {
  if (!plan.value) return;
  await setPlanActive(props.id, true);
};

const getProgressionType = (config?: RoutineExerciseConfig) => {
  if (!config) return "—";
  if (config.setStructure === "topset_backoff") return "Top Set + Back-Off";
  return config.drivesProgression ? "Straight Sets" : "Straight Sets (Static)";
};

const getSetsAndReps = (
  config: RoutineExerciseConfig | undefined,
  routineId: string,
) => {
  if (!config) return "—";
  const resolved = routineResolutions.value[routineId];
  const eff =
    resolved?.profile && config.periodized
      ? applyFocusProfile(config, resolved.profile, resolved.sourceFocus)
      : null;
  if (config.setStructure === "topset_backoff") {
    const reps = eff ? eff.targetReps : config.targetReps;
    const backOffs = eff ? eff.backOffSets : (config.backOffSets ?? 3);
    return `1 × ${reps} + ${backOffs} back-offs`;
  }
  const sets = eff ? eff.targetSets : config.targetSets;
  const reps = eff ? eff.targetReps : config.targetReps;
  return `${sets} × ${reps}`;
};

const handleRoutineClick = (routine: Routine) => {
  router.push({ name: "routine-details", params: { id: routine.id } });
};

// --- Plan edit / delete ---
const showPlanForm = ref(false);

const planFormInitial = computed(() =>
  plan.value
    ? { name: plan.value.name, description: plan.value.description }
    : undefined,
);

const openEditPlan = () => {
  showPlanForm.value = true;
};

const handleSavePlan = async (input: PlanInput) => {
  await updatePlan(props.id, input);
  showPlanForm.value = false;
};

// --- Periodization (None / Block / DUP) ---
const showMesocycleSheet = ref(false);

const currentCycleWeekIndex = ref<number | null>(null);
const currentCycleWeekProgress = ref<number | undefined>(undefined);

let refreshInterval: ReturnType<typeof setInterval> | undefined;

const refreshCyclePosition = () => {
  const p = plan.value;
  if (!p) {
    currentCycleWeekIndex.value = null;
    currentCycleWeekProgress.value = undefined;
    return;
  }

  const cycleLen =
    p.periodizationMode === "block" && p.mesocycle?.length
      ? p.mesocycle.length
      : p.periodizationMode === "dup" &&
          p.deloadEveryNWeeks != null &&
          p.deloadEveryNWeeks >= 1
        ? p.deloadEveryNWeeks
        : 0;

  if (cycleLen > 0) {
    const now = Date.now();
    const { absWeek, weekStartTs } = weekBoundary(p, now);
    currentCycleWeekIndex.value = ((absWeek % cycleLen) + cycleLen) % cycleLen;
    currentCycleWeekProgress.value = weekProgressFrom(weekStartTs, now);
  } else {
    currentCycleWeekIndex.value = null;
    currentCycleWeekProgress.value = undefined;
  }
};

watch(
  () =>
    [
      plan.value?.id,
      plan.value?.periodizationMode,
      plan.value?.mesocycle,
      plan.value?.deloadEveryNWeeks,
      plan.value?.mesocycleWeekOverride,
    ] as const,
  () => {
    if (refreshInterval) clearInterval(refreshInterval);
    refreshCyclePosition();
    refreshInterval = setInterval(refreshCyclePosition, 60_000);
  },
);

onUnmounted(() => {
  if (refreshInterval) clearInterval(refreshInterval);
});

const openEditMesocycle = () => {
  showMesocycleSheet.value = true;
};

const handleSavePeriodization = async (
  periodization: PlanPeriodizationInput,
  override: Plan["mesocycleWeekOverride"] | undefined,
) => {
  await setPlanPeriodization(props.id, periodization);
  await setPlanWeekOverride(props.id, override);
  showMesocycleSheet.value = false;
};

const isBlockMode = computed(
  () =>
    plan.value?.periodizationMode === "block" && !!plan.value.mesocycle?.length,
);

const isDupMode = computed(() => plan.value?.periodizationMode === "dup");

const activeBlockWeekProfile = computed<FocusProfile | null>(() => {
  if (!isBlockMode.value || currentCycleWeekIndex.value == null) return null;
  return plan.value?.mesocycle?.[currentCycleWeekIndex.value] ?? null;
});

const isDupDeloadWeek = computed(
  () =>
    isDupMode.value &&
    plan.value?.deloadEveryNWeeks != null &&
    currentCycleWeekIndex.value === plan.value.deloadEveryNWeeks - 1,
);

const routineRotationOf = (routineId: string): FocusProfile[] =>
  isDupMode.value ? (plan.value?.routineFocuses?.[routineId] ?? []) : [];

const dupNextIndices = computed<Record<string, number>>(() => {
  const out: Record<string, number> = {};
  for (const [rid, res] of Object.entries(routineResolutions.value)) {
    if (res.rotationIndex != null) out[rid] = res.rotationIndex;
  }
  return out;
});

const nextRoutineFocusOf = (
  routineId: string,
): {
  profile: FocusProfile;
  rotationIndex: number | null;
  rotationCount: number | null;
} | null => {
  if (!isDupMode.value) return null;
  const res = routineResolutions.value[routineId];
  if (res?.profile) {
    return {
      profile: res.profile,
      rotationIndex: res.rotationIndex,
      rotationCount: res.rotationCount,
    };
  }
  const list = routineRotationOf(routineId);
  if (!list.length) return null;
  return {
    profile: list[0],
    rotationIndex: 0,
    rotationCount: list.length,
  };
};

// "2 Hypertrophy · 2 Strength · 1 Peaking · 1 Deload" in canonical focus order.
const mesocycleBreakdown = computed(() => {
  const weeks = plan.value?.mesocycle ?? [];
  return FOCUS_ORDER.map((focus) => ({
    focus,
    count: weeks.filter((w) => w.focus === focus).length,
  }))
    .filter((g) => g.count > 0)
    .map((g) => `${g.count} ${FOCUS_META[g.focus].label}`)
    .join(" · ");
});

// --- Routine create ---
const showRoutineForm = ref(false);

const handleAddRoutine = () => {
  showRoutineForm.value = true;
};

const handleSaveRoutine = async (input: RoutineInput) => {
  const id = await createRoutine(input, props.id);
  showRoutineForm.value = false;
  // Open the new routine so the user can configure its exercises.
  router.push({ name: "routine-details", params: { id } });
};

// --- Shared delete confirmation (plan + routines) ---
const confirmOpen = ref(false);
const confirmTitle = ref("");
const confirmMessage = ref("");
let confirmAction: (() => void | Promise<void>) | null = null;

const requestConfirm = (
  title: string,
  message: string,
  action: () => void | Promise<void>,
) => {
  confirmTitle.value = title;
  confirmMessage.value = message;
  confirmAction = action;
  confirmOpen.value = true;
};

const onConfirm = () => {
  const action = confirmAction;
  confirmAction = null;
  action?.();
};

const routineStats = (routine: Routine) => {
  const exercises = routine.exercises.length;
  const sets = routine.exercises.reduce(
    (sum, ex) => (ex.config ? sum + getConfigSetCount(ex.config) : sum),
    0,
  );
  return { exercises, sets };
};

const requestDeletePlan = () => {
  if (!plan.value) return;
  requestConfirm(
    "Delete plan?",
    `Delete "${plan.value.name}"? Routines used only by this plan will also be removed. This cannot be undone.`,
    async () => {
      await deletePlan(props.id);
      router.push({ name: "plans" });
    },
  );
};
</script>

<template>
  <div class="p-6 relative min-h-full flex flex-col gap-6 pb-24">
    <!-- Back Button & Page Header -->
    <div class="flex flex-col gap-4">
      <button
        class="inline-flex items-center gap-2 text-sm font-semibold text-text-light dark:text-text-dark hover:text-accent cursor-pointer transition-colors duration-150 self-start"
        @click="goBack"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.5"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <line x1="19" y1="12" x2="5" y2="12"></line>
          <polyline points="12 19 5 12 12 5"></polyline>
        </svg>
        Back
      </button>

      <!-- Plan Header with Title and Action Buttons -->
      <div
        v-if="plan"
        class="flex flex-col gap-3 md:flex-row md:items-start md:justify-between"
      >
        <div class="min-w-0 flex flex-col gap-3 mb-3">
          <div class="flex flex-wrap items-center gap-3">
            <h1
              class="text-3xl font-bold tracking-tight text-text-h-light dark:text-text-h-dark"
            >
              {{ plan.name }}
            </h1>
            <span
              v-if="plan.active"
              class="px-2.5 py-1.5 text-xs font-bold bg-accent/20 text-accent rounded-md uppercase tracking-wider shrink-0"
            >
              Active Plan
            </span>
          </div>
          <p
            v-if="plan.description"
            class="text-sm text-text-light dark:text-text-dark opacity-85"
          >
            {{ plan.description }}
          </p>
          <button
            v-if="!plan.active"
            class="px-4 py-2 text-xs font-bold rounded-lg cursor-pointer transition-colors duration-150 tracking-wider uppercase border bg-accent hover:bg-accent-hover text-bg-dark border-transparent self-start"
            @click="setActiveState"
          >
            Set as Active Plan
          </button>
        </div>

        <!-- Action Buttons (Edit & Delete) -->
        <div class="flex items-center gap-2 self-start md:shrink-0">
          <button
            class="p-2.5 rounded-lg border border-border-light dark:border-border-dark text-text-light dark:text-text-dark hover:text-accent hover:bg-surface-light-hover dark:hover:bg-surface-dark-hover cursor-pointer transition-colors duration-150"
            title="Edit plan"
            @click="openEditPlan"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M12 20h9"></path>
              <path
                d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"
              ></path>
            </svg>
          </button>
          <button
            class="p-2.5 rounded-lg border border-border-light dark:border-border-dark text-text-light dark:text-text-dark hover:text-red-500 hover:bg-surface-light-hover dark:hover:bg-surface-dark-hover cursor-pointer transition-colors duration-150"
            title="Delete plan"
            @click="requestDeletePlan"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <polyline points="3 6 5 6 21 6"></polyline>
              <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
              <path d="M10 11v6M14 11v6"></path>
              <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path>
            </svg>
          </button>
        </div>
      </div>

      <div
        v-else-if="loading"
        class="h-10 w-48 bg-black/5 dark:bg-white/5 animate-pulse rounded-lg"
      ></div>
    </div>

    <div
      v-if="loading"
      class="flex-grow flex flex-col items-center justify-center p-12"
    >
      <div
        class="w-8 h-8 rounded-full border-2 border-accent border-t-transparent animate-spin"
      ></div>
    </div>

    <!-- Details View -->
    <div v-else-if="plan" class="flex flex-col gap-6">
      <!-- Periodization -->
      <div class="border-t border-border-light dark:border-border-dark pt-6">
        <h2
          class="text-xl font-bold text-text-h-light dark:text-text-h-dark mb-4 flex items-center gap-1.5"
        >
          Periodization
          <InfoIcon topic="mesocycle" />
        </h2>

        <!-- Block periodization — the whole card opens the editor -->
        <div
          v-if="isBlockMode && plan.mesocycle"
          class="group bg-surface-light dark:bg-surface-dark border border-border-light dark:border-border-dark rounded-xl shadow-sm p-5 flex flex-col gap-4 cursor-pointer transition-colors duration-150 hover:bg-surface-light-hover dark:hover:bg-surface-dark-hover"
          @click="openEditMesocycle"
        >
          <MesocycleChart
            :weeks="plan.mesocycle"
            :current-week-index="currentCycleWeekIndex ?? undefined"
            :current-week-progress="currentCycleWeekProgress"
          />
          <div
            class="border-t border-border-light dark:border-border-dark pt-3 flex flex-wrap items-center justify-between gap-3"
          >
            <div class="min-w-0">
              <div
                class="text-sm font-bold text-text-h-light dark:text-text-h-dark"
              >
                {{ plan.mesocycle.length }}-week Block
              </div>
              <div
                class="text-xs text-text-light dark:text-text-dark opacity-60 truncate"
              >
                {{ mesocycleBreakdown }}
              </div>
            </div>
            <span
              v-if="activeBlockWeekProfile && currentCycleWeekIndex != null"
              class="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-bold shrink-0"
              :style="{
                color: FOCUS_META[activeBlockWeekProfile.focus].colorVar,
                backgroundColor: `color-mix(in srgb, ${FOCUS_META[activeBlockWeekProfile.focus].colorVar} 14%, transparent)`,
              }"
            >
              <span>W{{ currentCycleWeekIndex + 1 }}</span>
              <span>·</span>
              <span>{{ FOCUS_META[activeBlockWeekProfile.focus].short }}</span>
              <span class="font-mono font-semibold">
                {{ formatFocusProfile(activeBlockWeekProfile, true) }}
              </span>
            </span>
          </div>
        </div>

        <!-- DUP periodization — the whole card opens the editor -->
        <div
          v-else-if="isDupMode"
          class="group bg-surface-light dark:bg-surface-dark border border-border-light dark:border-border-dark rounded-xl shadow-sm p-5 flex flex-col gap-4 cursor-pointer transition-colors duration-150 hover:bg-surface-light-hover dark:hover:bg-surface-dark-hover"
          @click="openEditMesocycle"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div
              class="text-sm font-bold text-text-h-light dark:text-text-h-dark"
            >
              Daily Undulating (DUP)
            </div>
            <span
              v-if="plan.deloadEveryNWeeks && currentCycleWeekIndex != null"
              class="rounded-md px-2 py-0.5 font-mono text-xs font-bold"
              :class="
                isDupDeloadWeek
                  ? 'bg-slate-500/20 text-slate-600 dark:text-slate-300'
                  : 'bg-accent/15 text-accent'
              "
            >
              Week {{ currentCycleWeekIndex + 1 }} of {{ plan.deloadEveryNWeeks
              }}{{ isDupDeloadWeek ? " · Deload" : "" }}
            </span>
          </div>

          <div v-if="routines.length" class="flex flex-col gap-2">
            <div
              v-for="r in routines"
              :key="r.id"
              class="flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <span
                class="font-semibold text-text-h-light dark:text-text-h-dark truncate"
              >
                {{ r.name }}
              </span>
              <div
                v-if="routineRotationOf(r.id).length"
                class="flex flex-wrap items-center gap-1"
              >
                <template
                  v-for="(prof, pIdx) in routineRotationOf(r.id)"
                  :key="pIdx"
                >
                  <span
                    v-if="pIdx > 0"
                    class="text-[10px] text-text-light dark:text-text-dark opacity-35"
                  >
                    →
                  </span>
                  <span
                    class="inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-bold shrink-0"
                    :class="
                      dupNextIndices[r.id] === pIdx && !isDupDeloadWeek
                        ? 'ring-1 ring-accent'
                        : 'opacity-70'
                    "
                    :style="{
                      color: FOCUS_META[prof.focus].colorVar,
                      backgroundColor: `color-mix(in srgb, ${FOCUS_META[prof.focus].colorVar} 14%, transparent)`,
                    }"
                  >
                    <span>{{ FOCUS_META[prof.focus].short }}</span>
                    <span class="font-mono font-semibold">
                      {{ formatFocusProfile(prof, true) }}
                    </span>
                  </span>
                </template>
              </div>
              <span
                v-else
                class="text-text-light dark:text-text-dark opacity-50 italic shrink-0"
              >
                Unassigned
              </span>
            </div>
          </div>
          <p
            v-else
            class="text-xs italic text-text-light dark:text-text-dark opacity-60"
          >
            Add routines below to assign each day's Focus Profile.
          </p>

          <div
            class="border-t border-border-light dark:border-border-dark pt-3 text-xs text-text-light dark:text-text-dark opacity-60"
          >
            {{
              plan.deloadEveryNWeeks
                ? `Periodic deload every ${plan.deloadEveryNWeeks} weeks (${plan.deloadEveryNWeeks - 1} working + 1 deload)`
                : "No periodic deload scheduled"
            }}
          </div>
        </div>

        <!-- Empty — the whole card opens the editor -->
        <div
          v-else
          class="group bg-surface-light dark:bg-surface-dark border border-dashed border-border-light dark:border-border-dark rounded-xl p-6 flex flex-col items-center gap-3 text-center cursor-pointer transition-colors duration-150 hover:border-accent/50 hover:bg-surface-light-hover dark:hover:bg-surface-dark-hover"
          @click="openEditMesocycle"
        >
          <p class="text-sm text-text-light dark:text-text-dark opacity-60">
            Configure Block or DUP periodization to shape target reps, RPE, and
            deloads across weeks or sessions.
          </p>
          <span
            class="px-4 py-2 text-xs font-bold rounded-lg transition-colors duration-150 tracking-wider uppercase bg-accent text-bg-dark group-hover:bg-accent-hover"
          >
            Set up periodization
          </span>
        </div>
      </div>

      <div class="border-t border-border-light dark:border-border-dark pt-6">
        <h2
          class="text-xl font-bold text-text-h-light dark:text-text-h-dark mb-4"
        >
          Routines Configuration
        </h2>

        <div
          v-if="routines.length === 0"
          class="text-sm italic text-text-light dark:text-text-dark opacity-60"
        >
          No routines configured for this plan.
        </div>

        <div
          v-else
          class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6"
        >
          <!-- Loop through routines -->
          <div
            v-for="routine in routines"
            :key="routine.id"
            class="bg-surface-light dark:bg-surface-dark border border-border-light dark:border-border-dark rounded-xl shadow-sm overflow-hidden cursor-pointer transition-colors duration-150 hover:bg-surface-light-hover dark:hover:bg-surface-dark-hover flex flex-col"
            @click="handleRoutineClick(routine)"
          >
            <!-- Routine Title -->
            <div
              class="bg-black/5 dark:bg-white/5 px-5 py-4 border-b border-border-light dark:border-border-dark flex items-center justify-between gap-3"
            >
              <div class="min-w-0 flex flex-col gap-1">
                <h3
                  class="text-lg font-bold text-text-h-light dark:text-text-h-dark truncate"
                >
                  {{ routine.name }}
                </h3>
                <span
                  v-if="nextRoutineFocusOf(routine.id)"
                  class="self-start inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold"
                  :style="{
                    color:
                      FOCUS_META[nextRoutineFocusOf(routine.id)!.profile.focus]
                        .colorVar,
                    backgroundColor: `color-mix(in srgb, ${FOCUS_META[nextRoutineFocusOf(routine.id)!.profile.focus].colorVar} 14%, transparent)`,
                  }"
                >
                  <span
                    v-if="
                      !isDupDeloadWeek &&
                      (nextRoutineFocusOf(routine.id)!.rotationCount ?? 0) > 1
                    "
                    class="font-mono opacity-80"
                  >
                    S{{
                      (nextRoutineFocusOf(routine.id)!.rotationIndex ?? 0) + 1
                    }}/{{ nextRoutineFocusOf(routine.id)!.rotationCount }} ·
                  </span>
                  {{
                    FOCUS_META[nextRoutineFocusOf(routine.id)!.profile.focus]
                      .short
                  }}
                  ·
                  <span class="font-mono font-semibold">{{
                    formatFocusProfile(
                      nextRoutineFocusOf(routine.id)!.profile,
                      true,
                    )
                  }}</span>
                </span>
              </div>
              <span
                class="text-xs font-mono text-text-light dark:text-text-dark opacity-50 shrink-0"
              >
                {{ routineStats(routine).exercises }}ex ·
                {{ routineStats(routine).sets }}sets
              </span>
            </div>

            <!-- Exercises List -->
            <div class="p-5">
              <div
                v-if="routine.exercises.length === 0"
                class="text-sm italic opacity-50"
              >
                No exercises configured for this routine.
              </div>

              <div v-else class="flex flex-col gap-4">
                <div
                  v-for="(rEx, idx) in routine.exercises"
                  :key="rEx.exerciseId + '-' + idx"
                  class="flex items-start justify-between border-b border-border-light dark:border-border-dark pb-3.5 last:border-0 last:pb-0 gap-4"
                >
                  <div class="flex flex-col min-w-0 flex-grow">
                    <div class="flex items-start gap-2">
                      <span
                        class="text-sm font-semibold text-text-light dark:text-text-dark opacity-50 shrink-0 mt-0.5"
                      >
                        {{ idx + 1 }}.
                      </span>
                      <h4
                        class="font-bold text-text-h-light dark:text-text-h-dark text-sm md:text-base break-words"
                      >
                        {{
                          exercisesMap[rEx.exerciseId]?.name ||
                          "Loading Exercise..."
                        }}
                      </h4>
                    </div>
                    <span
                      class="text-xs text-text-light dark:text-text-dark opacity-60 pl-5 mt-0.5 break-words"
                    >
                      {{ getProgressionType(rEx.config) }}
                    </span>
                  </div>
                  <div class="text-right shrink-0 max-w-[45%] flex justify-end">
                    <span
                      class="text-xs md:text-sm text-text-h-light dark:text-text-h-dark font-mono font-semibold break-words text-right"
                    >
                      {{ getSetsAndReps(rEx.config, routine.id) }}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Error/Not Found state -->
    <div
      v-else
      class="flex-grow flex flex-col items-center justify-center p-12 text-center"
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="48"
        height="48"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
        class="text-red-500 mb-3"
      >
        <circle cx="12" cy="12" r="10"></circle>
        <line x1="12" y1="8" x2="12" y2="12"></line>
        <line x1="12" y1="16" x2="12.01" y2="16"></line>
      </svg>
      <h2
        class="text-xl font-bold text-text-h-light dark:text-text-h-dark mb-1"
      >
        Plan not found
      </h2>
      <p class="text-sm text-text-light dark:text-text-dark opacity-70 mb-4">
        The requested training plan could not be located in the database.
      </p>
      <button
        class="px-4 py-2 bg-accent hover:bg-accent-hover text-bg-dark text-xs font-bold rounded-lg cursor-pointer transition-colors duration-150 tracking-wider uppercase"
        @click="goBack"
      >
        Go to Plans
      </button>
    </div>

    <!-- FAB Button -->
    <AppFab v-if="plan" label="New Routine" @click="handleAddRoutine" />

    <PlanFormSheet
      v-model:open="showPlanForm"
      :is-editing="true"
      :initial="planFormInitial"
      @save="handleSavePlan"
    />

    <RoutineFormSheet
      v-model:open="showRoutineForm"
      :is-editing="false"
      @save="handleSaveRoutine"
    />

    <MesocycleSheet
      v-model:open="showMesocycleSheet"
      :is-editing="plan?.periodizationMode !== 'none'"
      :plan="plan"
      :routines="routines"
      :dup-next-indices="dupNextIndices"
      @save="handleSavePeriodization"
    />

    <ConfirmDialog
      v-model:open="confirmOpen"
      :title="confirmTitle"
      :message="confirmMessage"
      @confirm="onConfirm"
    />
  </div>
</template>
