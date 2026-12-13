<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type {
  RoutineExerciseConfig,
  SetStructure,
  WeightIncrementUnit,
} from "../db/types";
import { defaultSlotConfig, normalizeSlotConfig } from "../config/progression";
import { getProgressionState } from "../db/repository";
import AppBottomSheet from "./AppBottomSheet.vue";
import ConfirmDialog from "./ConfirmDialog.vue";
import WeightIncrementField from "./WeightIncrementField.vue";
import ProgressionPreviewCard from "./ProgressionPreviewCard.vue";

const showConfirm = ref(false);
const incrementField = ref<InstanceType<typeof WeightIncrementField> | null>(
  null,
);
const dbC1rm = ref<number | null>(null);

const props = defineProps<{
  exerciseName: string;
  isEditing: boolean;
  exerciseId?: string;
  initialConfig?: RoutineExerciseConfig;
  initialNotes?: string;
  periodizationEnabled?: boolean;
  initialC1rm?: number | null;
}>();

const open = defineModel<boolean>("open", { required: true });

const emit = defineEmits<{
  (e: "save", config: RoutineExerciseConfig): void;
  (e: "save-notes", notes: string | undefined): void;
  (e: "remove"): void;
  (e: "open-detail"): void;
}>();

watch(
  [open, () => props.exerciseId],
  async ([isOpen, id]) => {
    if (isOpen && id) {
      try {
        const state = await getProgressionState(id);
        dbC1rm.value = state?.c1rm ?? null;
      } catch {
        dbC1rm.value = null;
      }
    } else if (!isOpen) {
      dbC1rm.value = null;
    }
  },
  { immediate: true },
);

const effectiveC1rm = computed(() => props.initialC1rm ?? dbC1rm.value);

const form = ref<RoutineExerciseConfig>(defaultSlotConfig("straight"));
const configNotes = ref("");

const SET_STRUCTURES: { value: SetStructure; label: string }[] = [
  { value: "straight", label: "Straight Sets" },
  { value: "topset_backoff", label: "Top Set + Back-Off" },
];

watch(
  open,
  (isOpen) => {
    if (!isOpen) return;
    configNotes.value = props.initialNotes ?? "";
    form.value = props.initialConfig
      ? normalizeSlotConfig(props.initialConfig)
      : defaultSlotConfig("straight", {
          periodized: props.periodizationEnabled ?? true,
        });
  },
  { immediate: true },
);

const changeStructure = (structure: SetStructure) => {
  const prev = form.value;
  form.value = defaultSlotConfig(structure, {
    targetSets: prev.targetSets,
    targetReps: prev.targetReps,
    targetRpe: prev.targetRpe,
    backOffSets: prev.backOffSets ?? 3,
    backOffReps: prev.backOffReps ?? prev.targetReps,
    percentageDrop: prev.percentageDrop ?? 10,
    weightIncrement: prev.weightIncrement,
    incrementUnit: prev.incrementUnit,
    drivesProgression: prev.drivesProgression,
    periodized: prev.periodized,
  });
};

const incrementValue = computed<number>({
  get: () => form.value.weightIncrement,
  set: (v) => (form.value.weightIncrement = v),
});

const incrementUnit = computed<WeightIncrementUnit>({
  get: () => form.value.incrementUnit,
  set: (v) => (form.value.incrementUnit = v),
});

const close = () => {
  open.value = false;
};

const save = () => {
  incrementField.value?.commit();
  const normalized = normalizeSlotConfig(form.value);
  emit("save-notes", configNotes.value.trim() || undefined);
  emit("save", normalized);
};
</script>

<template>
  <AppBottomSheet v-model:open="open">
    <template #title>
      <div class="flex items-center justify-between gap-4 w-full">
        <div class="min-w-0">
          <p
            class="text-xs font-semibold uppercase tracking-wider text-text-light dark:text-text-dark opacity-50 mb-0.5"
          >
            Configure Exercise
          </p>
          <button
            v-if="exerciseId"
            type="button"
            class="text-lg font-bold text-text-h-light dark:text-text-h-dark truncate hover:text-accent transition-colors duration-150 cursor-pointer text-left max-w-full"
            @click="emit('open-detail')"
          >
            {{ exerciseName }}
          </button>
          <h2
            v-else
            class="text-lg font-bold text-text-h-light dark:text-text-h-dark truncate"
          >
            {{ exerciseName }}
          </h2>
        </div>

        <button
          v-if="isEditing"
          type="button"
          class="px-2.5 py-1 rounded-md text-xs font-bold uppercase tracking-wider bg-red-500/10 text-red-500 hover:bg-red-500/20 dark:bg-red-500/15 dark:text-red-400 dark:hover:bg-red-500/25 transition-colors duration-150 cursor-pointer shrink-0"
          @click="showConfirm = true"
        >
          Remove
        </button>
      </div>
    </template>

    <div class="px-5 py-5 flex flex-col gap-5">
      <!-- Set structure selector -->
      <div class="flex flex-col gap-1.5">
        <label
          class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60"
        >
          Set Structure
        </label>
        <div
          class="flex gap-1 p-1 rounded-xl border border-border-light dark:border-border-dark bg-surface-light dark:bg-surface-dark"
        >
          <button
            v-for="opt in SET_STRUCTURES"
            :key="opt.value"
            type="button"
            class="flex-1 rounded-lg py-2 px-3 text-xs font-bold transition-colors duration-150 cursor-pointer"
            :class="
              form.setStructure === opt.value
                ? 'bg-accent text-bg-dark'
                : 'text-text-light dark:text-text-dark hover:bg-black/5 dark:hover:bg-white/5'
            "
            @click="changeStructure(opt.value)"
          >
            {{ opt.label }}
          </button>
        </div>
      </div>

      <!-- Straight Sets fields -->
      <div
        v-if="form.setStructure === 'straight'"
        class="grid grid-cols-3 gap-3"
      >
        <div class="flex flex-col gap-1.5">
          <label
            class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60"
          >
            Sets
          </label>
          <input
            v-model.number="form.targetSets"
            v-numpad="'integer'"
            type="number"
            min="1"
            class="w-full rounded-lg border border-border-light dark:border-border-dark bg-surface-light dark:bg-surface-dark px-3 py-2.5 font-mono text-sm text-text-h-light dark:text-text-h-dark focus:border-accent/50 focus:outline-none"
          />
        </div>
        <div class="flex flex-col gap-1.5">
          <label
            class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60"
          >
            Reps
          </label>
          <input
            v-model.number="form.targetReps"
            v-numpad="'integer'"
            type="number"
            min="1"
            class="w-full rounded-lg border border-border-light dark:border-border-dark bg-surface-light dark:bg-surface-dark px-3 py-2.5 font-mono text-sm text-text-h-light dark:text-text-h-dark focus:border-accent/50 focus:outline-none"
          />
        </div>
        <div class="flex flex-col gap-1.5">
          <label
            class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60"
          >
            Target RPE
          </label>
          <input
            v-model.number="form.targetRpe"
            v-numpad="'decimal'"
            type="number"
            min="6"
            max="10"
            step="0.5"
            class="w-full rounded-lg border border-border-light dark:border-border-dark bg-surface-light dark:bg-surface-dark px-3 py-2.5 font-mono text-sm text-text-h-light dark:text-text-h-dark focus:border-accent/50 focus:outline-none"
          />
        </div>
      </div>

      <!-- Top Set + Back-Off fields -->
      <div v-else class="flex flex-col gap-3">
        <div class="grid grid-cols-2 gap-3">
          <div class="flex flex-col gap-1.5">
            <label
              class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60"
            >
              Top Set Reps
            </label>
            <input
              v-model.number="form.targetReps"
              v-numpad="'integer'"
              type="number"
              min="1"
              class="w-full rounded-lg border border-border-light dark:border-border-dark bg-surface-light dark:bg-surface-dark px-3 py-2.5 font-mono text-sm text-text-h-light dark:text-text-h-dark focus:border-accent/50 focus:outline-none"
            />
          </div>
          <div class="flex flex-col gap-1.5">
            <label
              class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60"
            >
              Top Set RPE
            </label>
            <input
              v-model.number="form.targetRpe"
              v-numpad="'decimal'"
              type="number"
              min="6"
              max="10"
              step="0.5"
              class="w-full rounded-lg border border-border-light dark:border-border-dark bg-surface-light dark:bg-surface-dark px-3 py-2.5 font-mono text-sm text-text-h-light dark:text-text-h-dark focus:border-accent/50 focus:outline-none"
            />
          </div>
        </div>
        <div class="grid grid-cols-3 gap-3">
          <div class="flex flex-col gap-1.5">
            <label
              class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60"
            >
              Back-Off Sets
            </label>
            <input
              v-model.number="form.backOffSets"
              v-numpad="'integer'"
              type="number"
              min="0"
              class="w-full rounded-lg border border-border-light dark:border-border-dark bg-surface-light dark:bg-surface-dark px-3 py-2.5 font-mono text-sm text-text-h-light dark:text-text-h-dark focus:border-accent/50 focus:outline-none"
            />
          </div>
          <div class="flex flex-col gap-1.5">
            <label
              class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60"
            >
              Back-Off Reps
            </label>
            <input
              v-model.number="form.backOffReps"
              v-numpad="'integer'"
              type="number"
              min="1"
              class="w-full rounded-lg border border-border-light dark:border-border-dark bg-surface-light dark:bg-surface-dark px-3 py-2.5 font-mono text-sm text-text-h-light dark:text-text-h-dark focus:border-accent/50 focus:outline-none"
            />
          </div>
          <div class="flex flex-col gap-1.5">
            <label
              class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60"
            >
              Drop (%)
            </label>
            <input
              v-model.number="form.percentageDrop"
              v-numpad="'decimal'"
              type="number"
              min="0"
              max="50"
              class="w-full rounded-lg border border-border-light dark:border-border-dark bg-surface-light dark:bg-surface-dark px-3 py-2.5 font-mono text-sm text-text-h-light dark:text-text-h-dark focus:border-accent/50 focus:outline-none"
            />
          </div>
        </div>
      </div>

      <!-- Drives progression toggle -->
      <div class="flex flex-col gap-1.5">
        <label
          class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60"
        >
          Drives Progression
        </label>
        <button
          type="button"
          role="switch"
          :aria-checked="form.drivesProgression"
          class="flex cursor-pointer select-none gap-1 rounded-xl border border-border-light bg-surface-light p-1 dark:border-border-dark dark:bg-surface-dark"
          @click="form.drivesProgression = !form.drivesProgression"
        >
          <span
            class="flex-1 rounded-lg px-3 py-1.5 text-center text-xs transition-colors duration-150"
            :class="
              form.drivesProgression
                ? 'bg-accent text-bg-dark font-bold'
                : 'text-text-light dark:text-text-dark'
            "
          >
            On
          </span>
          <span
            class="flex-1 rounded-lg px-3 py-1.5 text-center text-xs transition-colors duration-150"
            :class="
              !form.drivesProgression
                ? 'bg-accent text-bg-dark font-bold'
                : 'text-text-light dark:text-text-dark'
            "
          >
            Off
          </span>
        </button>
      </div>

      <!-- Weight increment (only when drivesProgression is on) -->
      <WeightIncrementField
        v-if="form.drivesProgression"
        ref="incrementField"
        v-model:value="incrementValue"
        v-model:unit="incrementUnit"
      />

      <!-- Periodized toggle (when plan has periodization) -->
      <div v-if="periodizationEnabled" class="flex flex-col gap-1.5">
        <label
          class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60"
        >
          Follow Plan Periodization
        </label>
        <button
          type="button"
          role="switch"
          :aria-checked="form.periodized"
          class="flex cursor-pointer select-none gap-1 rounded-xl border border-border-light bg-surface-light p-1 dark:border-border-dark dark:bg-surface-dark"
          @click="form.periodized = !form.periodized"
        >
          <span
            class="flex-1 rounded-lg px-3 py-1.5 text-center text-xs transition-colors duration-150"
            :class="
              form.periodized
                ? 'bg-accent text-bg-dark font-bold'
                : 'text-text-light dark:text-text-dark'
            "
          >
            On
          </span>
          <span
            class="flex-1 rounded-lg px-3 py-1.5 text-center text-xs transition-colors duration-150"
            :class="
              !form.periodized
                ? 'bg-accent text-bg-dark font-bold'
                : 'text-text-light dark:text-text-dark'
            "
          >
            Off
          </span>
        </button>
      </div>

      <!-- Progression Preview -->
      <ProgressionPreviewCard :config="form" :c1rm="effectiveC1rm" />

      <!-- Global exercise notes -->
      <div class="flex flex-col gap-1.5">
        <label
          class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60"
        >
          Exercise Notes
        </label>
        <textarea
          v-model="configNotes"
          rows="2"
          placeholder="Form cues, seat height, grip width..."
          class="w-full rounded-lg border border-border-light dark:border-border-dark bg-surface-light dark:bg-surface-dark px-3 py-2 text-sm text-text-h-light dark:text-text-h-dark placeholder-text-light/40 dark:placeholder-text-dark/40 focus:border-accent/50 focus:outline-none resize-none"
        />
      </div>
    </div>

    <template #footer>
      <button
        type="button"
        class="flex-1 rounded-lg border border-border-light dark:border-border-dark py-3 text-sm font-bold text-text-light dark:text-text-dark transition-colors duration-150 hover:bg-surface-light dark:hover:bg-surface-dark cursor-pointer"
        @click="close"
      >
        Cancel
      </button>
      <button
        type="button"
        class="flex-1 rounded-lg bg-accent py-3 text-sm font-bold text-bg-dark transition-colors duration-150 hover:bg-accent-hover cursor-pointer"
        @click="save"
      >
        Save
      </button>
    </template>

    <ConfirmDialog
      v-model:open="showConfirm"
      title="Remove exercise?"
      :message="`Remove ${exerciseName} from this routine?`"
      confirm-label="Remove"
      destructive
      @confirm="emit('remove')"
    />
  </AppBottomSheet>
</template>
