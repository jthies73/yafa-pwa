<script setup lang="ts">
import { computed } from "vue";
import { useWeightUnit } from "../../composables/useWeightUnit";
import InfoIcon from "../InfoIcon.vue";
import type { ProgressionProposal } from "../../engine/evaluation";

const props = defineProps<{
  proposals: ProgressionProposal[];
  accepted: Record<string, boolean>;
}>();

const emit = defineEmits<{
  toggle: [exerciseId: string];
}>();

const { format: fmtWeight, display: displayWeight } = useWeightUnit();

const isAccepted = (exerciseId: string): boolean =>
  Boolean(props.accepted[exerciseId]);

const acceptedCount = computed(
  () => props.proposals.filter((p) => isAccepted(p.exerciseId)).length,
);

const reasonLabel = (p: ProgressionProposal): string => {
  if (p.reason === "seed") return "Calibrated";
  if (p.reason === "progress") return "Progressed";
  if (p.reason === "recalibrate") return "Recalibrated";
  return "Missed Target — Reset?";
};

const isPositive = (p: ProgressionProposal): boolean => {
  if (p.reason === "progress" || p.reason === "seed") return true;
  if (p.reason === "recalibrate" && p.delta != null) return p.delta >= 0;
  return false;
};

const formatDelta = (delta: number): string => {
  const sign = delta >= 0 ? "+" : "−";
  return `${sign}${fmtWeight(Math.abs(delta))}`;
};
</script>

<template>
  <div
    v-if="proposals.length"
    class="flex flex-col gap-3 rounded-xl border border-border-light dark:border-border-dark bg-surface-light dark:bg-surface-dark p-3.5"
  >
    <!-- Header -->
    <div class="flex flex-col gap-0.5">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-1.5">
          <span
            class="text-[0.65rem] font-semibold uppercase tracking-wider text-text-light dark:text-text-dark opacity-50"
          >
            c1RM Updates
          </span>
          <InfoIcon topic="c1rm" />
        </div>
        <span
          class="text-[0.7rem] font-mono font-semibold text-text-light dark:text-text-dark opacity-60"
        >
          {{ acceptedCount }} of {{ proposals.length }} selected
        </span>
      </div>
      <p class="text-xs text-text-light dark:text-text-dark opacity-60">
        Choose which training max updates to apply.
      </p>
    </div>

    <!-- Per-exercise proposals -->
    <div class="flex flex-col">
      <div
        v-for="p in proposals"
        :key="p.exerciseId"
        class="flex flex-col gap-2 py-2.5 border-t border-border-light dark:border-border-dark first:border-t-0"
      >
        <!-- Top row: exercise name + Accept/Skip toggle -->
        <div class="flex items-center justify-between gap-3">
          <p
            class="min-w-0 flex-1 text-sm font-semibold text-text-h-light dark:text-text-h-dark truncate transition-opacity duration-150"
            :class="{ 'opacity-60': !isAccepted(p.exerciseId) }"
          >
            {{ p.exerciseName }}
          </p>

          <button
            type="button"
            role="switch"
            :aria-checked="isAccepted(p.exerciseId)"
            :aria-label="`Apply c1RM update for ${p.exerciseName}`"
            class="flex gap-1 p-0.5 rounded-lg border border-border-light dark:border-border-dark bg-bg-light dark:bg-bg-dark cursor-pointer select-none shrink-0"
            @click="emit('toggle', p.exerciseId)"
          >
            <span
              class="flex-1 rounded-md px-2.5 py-1 text-center text-xs transition-colors duration-150"
              :class="
                isAccepted(p.exerciseId)
                  ? 'bg-accent text-bg-dark font-bold'
                  : 'text-text-light dark:text-text-dark opacity-60 hover:opacity-100'
              "
            >
              Accept
            </span>
            <span
              class="flex-1 rounded-md px-2.5 py-1 text-center text-xs transition-colors duration-150"
              :class="
                !isAccepted(p.exerciseId)
                  ? 'bg-black/10 dark:bg-white/15 text-text-h-light dark:text-text-h-dark font-bold'
                  : 'text-text-light dark:text-text-dark opacity-60 hover:opacity-100'
              "
            >
              Skip
            </span>
          </button>
        </div>

        <!-- Bottom row: reason badge + old → new c1RM and delta -->
        <div
          class="flex flex-wrap items-center justify-between gap-2 transition-opacity duration-150"
          :class="{ 'opacity-50': !isAccepted(p.exerciseId) }"
        >
          <span
            class="inline-flex items-center rounded-md px-2 py-0.5 text-[0.7rem] font-semibold"
            :class="
              isPositive(p)
                ? 'bg-green-500/10 text-green-600 dark:text-green-400'
                : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
            "
          >
            {{ reasonLabel(p) }}
          </span>

          <div
            class="flex items-baseline gap-1.5 font-mono text-sm font-bold shrink-0"
          >
            <template v-if="p.currentC1rm == null">
              <span class="text-green-600 dark:text-green-400">
                {{ fmtWeight(p.proposedC1rm) }}
              </span>
            </template>
            <template v-else>
              <span
                class="text-text-light dark:text-text-dark opacity-50 line-through"
              >
                {{ displayWeight(p.currentC1rm) }}
              </span>
              <span class="opacity-40 text-xs">→</span>
              <span
                :class="
                  isPositive(p)
                    ? 'text-green-600 dark:text-green-400'
                    : 'text-amber-500'
                "
              >
                {{ fmtWeight(p.proposedC1rm) }}
              </span>
              <span
                v-if="p.delta != null"
                class="text-xs font-semibold"
                :class="
                  isPositive(p)
                    ? 'text-green-600/80 dark:text-green-400/80'
                    : 'text-amber-500/85'
                "
              >
                ({{ formatDelta(p.delta) }})
              </span>
            </template>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
