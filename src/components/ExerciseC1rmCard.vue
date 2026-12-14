<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { bodyweightOffsetKg } from "../engine/bodyweight";
import { applyReset } from "../engine/state";
import { useWeightUnit } from "../composables/useWeightUnit";
import ConfirmDialog from "./ConfirmDialog.vue";
import InfoIcon from "./InfoIcon.vue";

const props = defineProps<{
  exerciseName: string;
  c1rm: number | null;
  bodyweightFactor?: number;
  currentBodyweightKg?: number | null;
}>();

const emit = defineEmits<{
  (e: "set", c1rm: number | null): void;
  (e: "reset"): void;
}>();

const { display, format, toKg, label: unitLabel } = useWeightUnit();

const editing = ref(false);
const draft = ref("");
const inputEl = ref<HTMLInputElement | null>(null);

const showResetConfirm = ref(false);
const showClearConfirm = ref(false);

const bwPct = computed(() =>
  props.bodyweightFactor && props.bodyweightFactor > 0
    ? Math.round(props.bodyweightFactor * 100)
    : 0,
);

const bwOffset = computed(() =>
  bodyweightOffsetKg(
    props.bodyweightFactor,
    props.currentBodyweightKg ?? undefined,
  ),
);

const resetTargetKg = computed(() =>
  props.c1rm != null ? applyReset(props.c1rm) : null,
);

const resetMessage = computed(() => {
  if (props.c1rm == null || resetTargetKg.value == null) return "";
  return `Drop ${props.exerciseName} c1RM from ${format(props.c1rm, 1)} to ${format(resetTargetKg.value, 1)}? Upcoming prescriptions will recalculate from the lower anchor.`;
});

const clearMessage = computed(
  () =>
    `Clear ${props.exerciseName} c1RM back to uncalibrated (cold start)? Your next qualifying session will calibrate it fresh.`,
);

const parsedDraftKg = computed<number | null>(() => {
  const n = parseFloat(draft.value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return toKg(n);
});

const startEditing = async () => {
  draft.value = props.c1rm != null ? String(display(props.c1rm, 1)) : "";
  editing.value = true;
  await nextTick();
  inputEl.value?.focus();
  inputEl.value?.select();
};

const cancelEdit = () => {
  editing.value = false;
  draft.value = "";
};

const saveEdit = () => {
  if (parsedDraftKg.value == null) return;
  emit("set", parsedDraftKg.value);
  editing.value = false;
};

const confirmReset = () => {
  emit("reset");
};

const confirmClear = () => {
  emit("set", null);
  editing.value = false;
};
</script>

<template>
  <div
    class="rounded-xl border border-border-light dark:border-border-dark bg-surface-light dark:bg-surface-dark p-4 shadow-sm flex flex-col gap-3"
  >
    <!-- Header -->
    <div class="flex items-center justify-between gap-2">
      <span class="flex items-center gap-1.5">
        <span
          class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60"
        >
          Training Max (c1RM)
        </span>
        <InfoIcon topic="c1rm" />
      </span>
      <span
        v-if="bwPct > 0"
        class="text-[11px] font-mono text-text-light dark:text-text-dark opacity-55"
      >
        Total load · {{ bwPct }}% BW<template v-if="bwOffset > 0">
          ({{ format(bwOffset, 1) }})</template
        >
      </span>
    </div>

    <!-- Display mode -->
    <div
      v-if="!editing"
      class="flex flex-col gap-3 md:flex-row md:items-center md:justify-between"
    >
      <div class="min-w-0">
        <div
          v-if="c1rm != null"
          class="font-mono text-2xl font-bold tracking-tight text-text-h-light dark:text-text-h-dark"
        >
          {{ format(c1rm, 1) }}
        </div>
        <template v-else>
          <div
            class="text-base font-bold text-text-light dark:text-text-dark opacity-70"
          >
            Not calibrated
          </div>
          <p
            class="mt-0.5 text-xs text-text-light dark:text-text-dark opacity-55"
          >
            Auto-seeds on your first qualifying session, or set manually.
          </p>
        </template>
      </div>

      <div class="flex flex-wrap items-center gap-2 shrink-0">
        <button
          v-if="c1rm != null"
          type="button"
          class="rounded-lg border border-border-light dark:border-border-dark px-3 py-2 text-xs font-bold text-text-light dark:text-text-dark hover:border-amber-500/50 hover:text-amber-600 dark:hover:text-amber-400 cursor-pointer transition-colors duration-150"
          @click="showResetConfirm = true"
        >
          Reset −10%
        </button>
        <button
          type="button"
          class="rounded-lg px-3.5 py-2 text-xs font-bold cursor-pointer transition-colors duration-150"
          :class="
            c1rm != null
              ? 'border border-border-light dark:border-border-dark text-text-h-light dark:text-text-h-dark hover:border-accent/50 hover:text-accent'
              : 'bg-accent text-bg-dark hover:bg-accent-hover'
          "
          @click="startEditing"
        >
          {{ c1rm != null ? "Edit" : "Set c1RM" }}
        </button>
      </div>
    </div>

    <!-- Inline edit mode -->
    <div v-else class="flex flex-col gap-3">
      <div class="flex items-center gap-2">
        <div class="relative flex-1">
          <input
            ref="inputEl"
            v-model="draft"
            v-numpad="'decimal'"
            v-keynav
            type="text"
            inputmode="decimal"
            :placeholder="`Enter c1RM in ${unitLabel}`"
            class="w-full rounded-lg border border-accent/50 bg-bg-light dark:bg-bg-dark pl-3 pr-11 py-2.5 font-mono text-sm text-text-h-light dark:text-text-h-dark focus:outline-none focus:ring-2 focus:ring-accent/40"
            @keydown.enter.prevent.stop="saveEdit"
            @keydown.escape.prevent.stop="cancelEdit"
          />
          <span
            class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-text-light dark:text-text-dark opacity-50"
          >
            {{ unitLabel }}
          </span>
        </div>

        <button
          type="button"
          :disabled="parsedDraftKg == null"
          class="rounded-lg bg-accent px-4 py-2.5 text-xs font-bold text-bg-dark transition-colors duration-150 hover:bg-accent-hover cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
          @click="saveEdit"
        >
          Save
        </button>
        <button
          type="button"
          class="rounded-lg border border-border-light dark:border-border-dark px-3 py-2.5 text-xs font-bold text-text-light dark:text-text-dark transition-colors duration-150 hover:bg-bg-light dark:hover:bg-bg-dark cursor-pointer shrink-0"
          @click="cancelEdit"
        >
          Cancel
        </button>
      </div>

      <div
        v-if="c1rm != null"
        class="flex items-center justify-between gap-2 pt-1 border-t border-border-light/60 dark:border-border-dark/60"
      >
        <span class="text-xs text-text-light dark:text-text-dark opacity-60">
          Return to uncalibrated cold start
        </span>
        <button
          type="button"
          class="rounded-md px-2.5 py-1 text-xs font-bold text-red-500 dark:text-red-400 hover:bg-red-500/10 cursor-pointer transition-colors duration-150"
          @click="showClearConfirm = true"
        >
          Clear c1RM
        </button>
      </div>
    </div>

    <ConfirmDialog
      v-model:open="showResetConfirm"
      title="Reset training max (−10%)?"
      :message="resetMessage"
      confirm-label="Reset −10%"
      :danger="false"
      @confirm="confirmReset"
    />

    <ConfirmDialog
      v-model:open="showClearConfirm"
      title="Clear training max?"
      :message="clearMessage"
      confirm-label="Clear"
      @confirm="confirmClear"
    />
  </div>
</template>
