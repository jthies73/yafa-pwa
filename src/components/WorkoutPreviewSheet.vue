<script setup lang="ts">
import { ref, watch, computed } from "vue";
import { useRouter } from "vue-router";
import type { PeriodizationMode, SetStructure } from "../db/types";
import { resetExerciseC1rm, setExerciseC1rm } from "../db/repository";
import { FOCUS_META, formatFocusProfile } from "../config/periodization";
import type { PrescribedSet } from "../engine/prescription";
import {
  previewWorkout,
  type ExercisePreview,
  type WorkoutPreview,
} from "../engine/service";
import AppBottomSheet from "./AppBottomSheet.vue";
import ExerciseC1rmCard from "./ExerciseC1rmCard.vue";
import InfoIcon from "./InfoIcon.vue";
import { useWeightUnit } from "../composables/useWeightUnit";

const router = useRouter();
const { label: weightUnit, format: fmtWeight } = useWeightUnit();

const props = defineProps<{
  routineId: string | null;
}>();

const open = defineModel<boolean>("open", { required: true });

const emit = defineEmits<{
  (e: "start", routineId: string): void;
}>();

const preview = ref<WorkoutPreview | null>(null);
const loading = ref(false);
// Index of the exercise card whose inline c1RM editor is currently expanded.
const editingC1rmIndex = ref<number | null>(null);

async function loadPreview(id: string, showSkeleton: boolean) {
  if (showSkeleton) {
    loading.value = true;
    preview.value = null;
  }
  try {
    preview.value = await previewWorkout(id);
  } finally {
    if (showSkeleton) loading.value = false;
  }
}

watch(
  [open, () => props.routineId],
  ([isOpen, id]) => {
    editingC1rmIndex.value = null;
    if (!isOpen || !id) return;
    void loadPreview(id, true);
  },
  { immediate: true },
);

const start = () => {
  if (props.routineId) emit("start", props.routineId);
};

const openExerciseDetail = (exerciseId: string) => {
  open.value = false;
  router.push({ name: "exercise-details", params: { id: exerciseId } });
};

const toggleC1rmEditor = (index: number) => {
  editingC1rmIndex.value = editingC1rmIndex.value === index ? null : index;
};

const handleSetC1rm = async (exerciseId: string, next: number | null) => {
  await setExerciseC1rm(exerciseId, next);
  if (props.routineId) await loadPreview(props.routineId, false);
};

const handleResetC1rm = async (exerciseId: string) => {
  await resetExerciseC1rm(exerciseId);
  if (props.routineId) await loadPreview(props.routineId, false);
};

// ── Formatting ────────────────────────────────────────────────────────────────

const STRUCTURE_LABELS: Record<SetStructure, string> = {
  straight: "Straight",
  topset_backoff: "Top Set",
};

const MODE_LABELS: Record<PeriodizationMode, string> = {
  none: "None",
  block: "Block",
  dup: "DUP",
};

const ROLE_LABELS: Record<PrescribedSet["role"], string> = {
  straight: "Sets",
  top: "Top set",
  backoff: "Back-off",
};

interface SetGroup {
  count: number;
  set: PrescribedSet;
}

const groupSets = (sets: PrescribedSet[]): SetGroup[] => {
  const groups: SetGroup[] = [];
  for (const set of sets) {
    const last = groups[groups.length - 1];
    if (
      last &&
      last.set.role === set.role &&
      last.set.reps === set.reps &&
      last.set.rpe === set.rpe &&
      last.set.weight === set.weight &&
      last.set.provisional === set.provisional
    ) {
      last.count += 1;
    } else {
      groups.push({ count: 1, set });
    }
  }
  return groups;
};

const isProvisionalGroup = (g: SetGroup): boolean =>
  g.set.role === "backoff" && g.set.provisional === true;

const groupLine = (g: SetGroup): string => {
  const parts = [`${g.count} × ${g.set.reps}`];
  if (g.set.rpe != null) parts.push(`@ RPE ${g.set.rpe}`);
  if (isProvisionalGroup(g)) {
    parts.push(
      g.set.weight != null ? `| ~${fmtWeight(g.set.weight)}` : "| from top set",
    );
  } else {
    parts.push(
      g.set.weight != null
        ? `| ${fmtWeight(g.set.weight)}`
        : `| — ${weightUnit.value}`,
    );
  }
  return parts.join(" ");
};

const hasProvisionalBackoff = (e: ExercisePreview): boolean =>
  e.prescription.sets.some((s) => s.role === "backoff" && s.provisional);

const c1rmLine = (e: ExercisePreview): string =>
  e.c1rm !== null ? fmtWeight(e.c1rm) : "Not calibrated";

const periodizationCycleLabel = computed<string | null>(() => {
  const p = preview.value?.periodization;
  if (!p) return null;
  const parts: string[] = [MODE_LABELS[p.mode]];
  if (
    p.mode === "dup" &&
    !p.isDeload &&
    p.rotationIndex != null &&
    p.rotationCount != null &&
    p.rotationCount > 1
  ) {
    parts.push(`Session ${p.rotationIndex + 1} of ${p.rotationCount}`);
  }
  if (p.weekIndex != null && p.weekCount != null) {
    parts.push(`Week ${p.weekIndex + 1} of ${p.weekCount}`);
  }
  return parts.join(" · ");
});

const focusProfileSummary = computed<string | null>(() => {
  const profile = preview.value?.periodization?.profile;
  return profile ? formatFocusProfile(profile) : null;
});
</script>

<template>
  <AppBottomSheet v-model:open="open">
    <template #title>
      <div class="min-w-0">
        <p
          class="text-xs font-semibold uppercase tracking-wider text-text-light dark:text-text-dark opacity-50 mb-0.5"
        >
          Workout Preview
        </p>
        <h2
          class="text-lg font-bold text-text-h-light dark:text-text-h-dark truncate"
        >
          {{ preview?.routineName ?? "…" }}
        </h2>
      </div>
    </template>

    <div class="px-5 py-5 flex flex-col gap-4">
      <!-- Loading skeleton -->
      <div v-if="loading" class="flex flex-col gap-3">
        <div class="h-20 bg-black/5 dark:bg-white/5 rounded-xl animate-pulse" />
        <div class="h-32 bg-black/5 dark:bg-white/5 rounded-xl animate-pulse" />
      </div>

      <template v-else-if="preview">
        <!-- Active Focus Profile -->
        <div
          v-if="preview.periodization"
          class="rounded-xl border p-4 flex flex-col gap-2.5"
          :style="{
            borderColor: `color-mix(in srgb, ${FOCUS_META[preview.periodization.focus].colorVar} 25%, transparent)`,
            backgroundColor: `color-mix(in srgb, ${FOCUS_META[preview.periodization.focus].colorVar} 5%, transparent)`,
          }"
        >
          <div class="flex items-center justify-between gap-3">
            <span
              class="px-2.5 py-1 rounded-md text-xs font-bold uppercase tracking-wider"
              :style="{
                color: FOCUS_META[preview.periodization.focus].colorVar,
                backgroundColor: `color-mix(in srgb, ${FOCUS_META[preview.periodization.focus].colorVar} 15%, transparent)`,
              }"
            >
              {{ FOCUS_META[preview.periodization.focus].label }}
            </span>
            <span
              v-if="periodizationCycleLabel"
              class="text-xs font-bold text-text-h-light dark:text-text-h-dark"
            >
              {{ periodizationCycleLabel }}
            </span>
          </div>
          <div
            v-if="focusProfileSummary"
            class="flex items-center justify-between gap-3 text-xs"
          >
            <span class="text-text-light dark:text-text-dark opacity-60">
              Focus profile
            </span>
            <span
              class="font-mono font-semibold text-text-h-light dark:text-text-h-dark"
            >
              {{ focusProfileSummary }}
            </span>
          </div>
          <div class="flex items-center justify-between gap-3 text-xs">
            <span class="text-text-light dark:text-text-dark opacity-60">
              Workouts this week
            </span>
            <span
              class="font-mono font-semibold text-text-h-light dark:text-text-h-dark"
            >
              {{ preview.periodization.workoutsThisWeek }}
            </span>
          </div>
          <p
            v-if="preview.periodization.isDeload"
            class="text-[11px] leading-relaxed text-text-light dark:text-text-dark opacity-65 pt-0.5"
          >
            Deload week — reduced intensity &amp; volume on periodized
            exercises; progression increments paused.
          </p>
        </div>
        <p
          v-else
          class="text-xs text-text-light dark:text-text-dark opacity-60 px-1"
        >
          No periodization configured — base exercise targets apply.
        </p>

        <!-- Per-exercise breakdown -->
        <div
          v-for="(e, i) in preview.exercises"
          :key="`${e.exerciseId}-${i}`"
          class="rounded-xl border border-border-light dark:border-border-dark bg-surface-light dark:bg-surface-dark p-4 flex flex-col gap-2.5"
        >
          <div class="flex items-center justify-between gap-2">
            <button
              type="button"
              class="min-w-0 flex-1 inline-flex items-center gap-1 text-left font-bold text-sm text-text-h-light dark:text-text-h-dark hover:text-accent cursor-pointer transition-colors duration-150"
              title="Open exercise details"
              @click="openExerciseDetail(e.exerciseId)"
            >
              <span class="truncate">{{ e.name }}</span>
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2.5"
                stroke-linecap="round"
                stroke-linejoin="round"
                class="shrink-0 opacity-40"
                aria-hidden="true"
              >
                <polyline points="9 18 15 12 9 6" />
              </svg>
            </button>
            <div class="flex items-center gap-1.5 shrink-0">
              <span
                v-if="preview.periodization && !e.effectiveConfig.periodized"
                class="px-2 py-0.5 rounded-md border border-border-light dark:border-border-dark text-[11px] font-semibold text-text-light dark:text-text-dark opacity-65"
                title="Does not follow plan periodization"
              >
                Fixed
              </span>
              <span
                class="px-2 py-0.5 rounded-md bg-black/5 dark:bg-white/5 text-xs font-bold text-text-light dark:text-text-dark"
              >
                {{ STRUCTURE_LABELS[e.effectiveConfig.setStructure] }}
              </span>
            </div>
          </div>

          <!-- Resulting prescription -->
          <div class="flex flex-col gap-1">
            <div
              v-for="(g, gi) in groupSets(e.prescription.sets)"
              :key="gi"
              class="flex items-center justify-between gap-3"
            >
              <span
                class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-45"
              >
                {{ ROLE_LABELS[g.set.role] }}
              </span>
              <span
                class="font-mono text-sm font-semibold"
                :class="
                  isProvisionalGroup(g)
                    ? 'italic text-text-light/70 dark:text-text-dark/70'
                    : 'text-text-h-light dark:text-text-h-dark'
                "
                :title="
                  isProvisionalGroup(g)
                    ? 'Provisional — recalculates from your logged top set'
                    : undefined
                "
              >
                {{ groupLine(g) }}
              </span>
            </div>
          </div>

          <p
            v-if="hasProvisionalBackoff(e)"
            class="text-[11px] text-text-light dark:text-text-dark opacity-50"
          >
            {{
              e.c1rm != null
                ? "Back-off weights (~) recalculate live from your logged top set."
                : "Back-off weights calculate live once you log your top set."
            }}
          </p>

          <!-- Calculation inputs & manual c1RM control -->
          <div
            class="border-t border-border-light dark:border-border-dark pt-2 flex flex-col gap-1.5 text-xs"
          >
            <div class="flex items-center justify-between gap-3">
              <span class="flex items-center gap-1.5">
                <span class="text-text-light dark:text-text-dark opacity-60">
                  c1RM
                </span>
                <InfoIcon topic="c1rm" />
              </span>
              <div class="flex items-center gap-2">
                <span class="font-mono text-text-h-light dark:text-text-h-dark">
                  {{ c1rmLine(e) }}
                </span>
                <button
                  type="button"
                  class="rounded-md border border-border-light dark:border-border-dark px-2 py-0.5 text-[11px] font-bold text-text-light dark:text-text-dark hover:border-accent/50 hover:text-accent cursor-pointer transition-colors duration-150"
                  @click="toggleC1rmEditor(i)"
                >
                  {{
                    editingC1rmIndex === i
                      ? "Done"
                      : e.c1rm != null
                        ? "Edit"
                        : "Set"
                  }}
                </button>
              </div>
            </div>

            <ExerciseC1rmCard
              v-if="editingC1rmIndex === i"
              class="mt-1"
              :exercise-name="e.name"
              :c1rm="e.c1rm"
              :bodyweight-factor="e.bodyweightFactor"
              :current-bodyweight-kg="preview.bodyweightKg"
              @set="handleSetC1rm(e.exerciseId, $event)"
              @reset="handleResetC1rm(e.exerciseId)"
            />

            <div
              v-if="e.bodyweightOffsetKg > 0"
              class="flex items-center justify-between gap-3"
            >
              <span class="text-text-light dark:text-text-dark opacity-60">
                Bodyweight share
              </span>
              <span class="font-mono text-text-h-light dark:text-text-h-dark">
                {{ fmtWeight(e.bodyweightOffsetKg) }}
              </span>
            </div>
          </div>

          <p
            v-if="e.bodyweightMissing"
            class="text-xs text-text-light dark:text-text-dark opacity-50"
          >
            Log your bodyweight in Measurements to include it in this exercise's
            calculations.
          </p>
        </div>
      </template>
      <div class="h-2"></div>
    </div>

    <template #footer>
      <button
        class="flex-1 py-3 text-sm font-bold rounded-lg cursor-pointer transition-colors duration-150 border border-border-light dark:border-border-dark text-text-light dark:text-text-dark hover:bg-surface-light dark:hover:bg-surface-dark"
        @click="open = false"
      >
        Cancel
      </button>
      <button
        class="flex-1 py-3 text-sm font-bold rounded-lg cursor-pointer transition-colors duration-150 bg-accent hover:bg-accent-hover text-bg-dark"
        @click="start"
      >
        Start Workout
      </button>
    </template>
  </AppBottomSheet>
</template>
