<script setup lang="ts">
import { computed, ref, watch } from "vue";
import AppBottomSheet from "../AppBottomSheet.vue";
import SummaryHero from "./SummaryHero.vue";
import PrHighlights from "./PrHighlights.vue";
import CalibrationSummary from "./CalibrationSummary.vue";
import { useActiveWorkout } from "../../composables/useActiveWorkout";

const { summary, proposals, showSummary, confirmProposals, closeSummary } =
  useActiveWorkout();

// Per-exercise acceptance state, reset from each proposal's defaultAccepted
// whenever a new finished session populates proposals.
const acceptedMap = ref<Record<string, boolean>>({});
const isSaving = ref(false);

watch(
  proposals,
  (list) => {
    const next: Record<string, boolean> = {};
    for (const p of list) {
      next[p.exerciseId] = p.defaultAccepted;
    }
    acceptedMap.value = next;
  },
  { immediate: true },
);

const toggleProposal = (exerciseId: string) => {
  acceptedMap.value = {
    ...acceptedMap.value,
    [exerciseId]: !acceptedMap.value[exerciseId],
  };
};

const acceptedProposals = computed(() =>
  proposals.value.filter((p) => acceptedMap.value[p.exerciseId]),
);

const confirmLabel = computed(() => {
  if (isSaving.value) return "Saving…";
  return acceptedProposals.value.length > 0 ? "Save & Done" : "Done";
});

const handleConfirm = async () => {
  if (isSaving.value) return;
  isSaving.value = true;
  try {
    await confirmProposals(acceptedProposals.value);
  } finally {
    isSaving.value = false;
  }
};

// Dragging/backdrop/ESC closes the sheet (open → false) without committing
// proposals, leaving persisted c1RMs untouched.
watch(showSummary, (open) => {
  if (!open && summary.value) closeSummary();
});
</script>

<template>
  <AppBottomSheet v-if="summary" v-model:open="showSummary">
    <template #title>
      <div class="min-w-0">
        <p
          class="text-xs font-semibold uppercase tracking-wider text-text-light dark:text-text-dark opacity-50 mb-0.5"
        >
          Session Complete
        </p>
        <h2
          class="text-lg font-bold text-text-h-light dark:text-text-h-dark truncate"
        >
          Workout Summary
        </h2>
      </div>
    </template>

    <div class="px-5 py-6 flex flex-col gap-6">
      <SummaryHero :summary="summary" />
      <PrHighlights :prs="summary.prs" />
      <CalibrationSummary
        :proposals="proposals"
        :accepted="acceptedMap"
        @toggle="toggleProposal"
      />
    </div>

    <template #footer>
      <button
        type="button"
        :disabled="isSaving"
        class="w-full py-3.5 bg-accent hover:bg-accent-hover disabled:opacity-60 text-bg-dark font-bold rounded-xl cursor-pointer transition-colors duration-150 text-sm tracking-wide uppercase"
        @click="handleConfirm"
      >
        {{ confirmLabel }}
      </button>
    </template>
  </AppBottomSheet>
</template>
