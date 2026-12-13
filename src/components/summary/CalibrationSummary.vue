<script setup lang="ts">
import { useWeightUnit } from "../../composables/useWeightUnit";
import InfoIcon from "../InfoIcon.vue";
import type { ProgressionProposal } from "../../engine/evaluation";

// Placeholder read-only view of ProgressionProposal[] until Phase 5 adds the
// interactive Accept/Skip confirmation list.
defineProps<{ proposals: ProgressionProposal[] }>();

const { format: fmtWeight } = useWeightUnit();

const label = (p: ProgressionProposal): string => {
  if (p.reason === "seed") return "Calibrated";
  if (p.reason === "progress") return "Progressed";
  if (p.reason === "recalibrate") return "Recalibrated";
  return "Missed Target — Reset?";
};

const isUp = (p: ProgressionProposal): boolean => {
  if (p.reason === "progress" || p.reason === "seed") return true;
  if (p.reason === "recalibrate" && p.delta != null) return p.delta >= 0;
  return false;
};
</script>

<template>
  <div
    v-if="proposals.length"
    class="flex flex-col gap-3 rounded-xl border border-border-light dark:border-border-dark bg-surface-light dark:bg-surface-dark p-3.5"
  >
    <!-- Header -->
    <div class="flex flex-col gap-0.5">
      <div class="flex items-center gap-1.5">
        <span
          class="text-[0.65rem] font-semibold uppercase tracking-wider text-text-light dark:text-text-dark opacity-50"
        >
          c1RM Proposals
        </span>
        <InfoIcon topic="c1rm" />
      </div>
      <p class="text-xs text-text-light dark:text-text-dark opacity-60">
        Suggested training anchor updates based on this session.
      </p>
    </div>

    <!-- Per-exercise proposal -->
    <div class="flex flex-col">
      <div
        v-for="p in proposals"
        :key="p.exerciseId"
        class="flex items-center justify-between gap-3 py-2 border-t border-border-light dark:border-border-dark first:border-t-0"
      >
        <div class="min-w-0 flex-1">
          <p
            class="text-sm font-semibold text-text-h-light dark:text-text-h-dark truncate"
          >
            {{ p.exerciseName }}
          </p>
          <p class="text-xs text-text-light dark:text-text-dark opacity-50">
            {{ label(p) }}
          </p>
        </div>

        <div
          class="flex items-center gap-1.5 shrink-0 font-mono text-base font-bold"
        >
          <template v-if="p.reason === 'seed'">
            <span class="text-green-600 dark:text-green-400">
              {{ fmtWeight(p.proposedC1rm) }}
            </span>
          </template>
          <template v-else-if="p.currentC1rm != null">
            <span
              class="text-text-light dark:text-text-dark opacity-50 line-through"
            >
              {{ fmtWeight(p.currentC1rm) }}
            </span>
            <span class="opacity-40 text-sm">→</span>
            <span
              :class="
                isUp(p)
                  ? 'text-green-600 dark:text-green-400'
                  : 'text-amber-500'
              "
            >
              {{ fmtWeight(p.proposedC1rm) }}
            </span>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>
