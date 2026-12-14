<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type {
  FocusProfile,
  RoutineExerciseConfig,
  SetStructure,
  WeightIncrementUnit,
  WorkingFocus,
} from "../db/types";
import {
  DEFAULT_SLOT_CONFIG,
  DEFAULT_TOPSET_EXTRAS,
  defaultSlotConfig,
  normalizeSlotConfig,
  sanitizeFocusReps,
} from "../config/progression";
import {
  DEFAULT_FOCUS_PROFILES,
  FOCUS_META,
  formatFocusProfile,
  WORKING_FOCUS_ORDER,
} from "../config/periodization";
import { snapRpe } from "../engine/matrix";
import { getProgressionState } from "../db/repository";
import AppBottomSheet from "./AppBottomSheet.vue";
import ConfirmDialog from "./ConfirmDialog.vue";
import InfoIcon from "./InfoIcon.vue";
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
  activeFocusProfile?: FocusProfile | null;
  activeSourceFocus?: WorkingFocus | null;
  /** Plan-defined default reps per working focus (used as placeholders for custom overrides). */
  planFocusDefaults?: Partial<Record<WorkingFocus, number>>;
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
const customFocusRepsEnabled = ref(false);

const SET_STRUCTURES: { value: SetStructure; label: string }[] = [
  { value: "straight", label: "Straight Sets" },
  { value: "topset_backoff", label: "Top Set + Back-Off" },
];

watch(
  open,
  (isOpen) => {
    if (!isOpen) return;
    configNotes.value = props.initialNotes ?? "";
    const loaded = props.initialConfig
      ? normalizeSlotConfig(props.initialConfig)
      : defaultSlotConfig("straight", {
          periodized: props.periodizationEnabled ?? true,
        });
    form.value = {
      ...loaded,
      ...(loaded.focusReps ? { focusReps: { ...loaded.focusReps } } : {}),
    };
    customFocusRepsEnabled.value = Boolean(loaded.focusReps);
  },
  { immediate: true },
);

/** True when plan periodization is active and this slot follows it — plan owns Reps & RPE. */
const isPeriodizedActive = computed(() =>
  Boolean(props.periodizationEnabled && form.value.periodized),
);

const changeStructure = (structure: SetStructure) => {
  const prev = form.value;
  form.value = defaultSlotConfig(structure, {
    targetSets: prev.targetSets,
    targetReps: prev.targetReps,
    targetRpe: prev.targetRpe,
    backOffSets: prev.backOffSets ?? DEFAULT_TOPSET_EXTRAS.backOffSets,
    backOffReps: prev.backOffReps ?? prev.targetReps,
    percentageDrop: prev.percentageDrop ?? DEFAULT_TOPSET_EXTRAS.percentageDrop,
    weightIncrement: prev.weightIncrement,
    incrementUnit: prev.incrementUnit,
    drivesProgression: prev.drivesProgression,
    periodized: prev.periodized,
    ...(prev.focusReps ? { focusReps: { ...prev.focusReps } } : {}),
  });
};

const toggleCustomFocusReps = (enabled: boolean) => {
  customFocusRepsEnabled.value = enabled;
  if (!enabled) {
    form.value = { ...form.value, focusReps: undefined };
  } else if (!form.value.focusReps) {
    form.value = { ...form.value, focusReps: {} };
  }
};

const focusDefaultReps = (focus: WorkingFocus): number =>
  props.planFocusDefaults?.[focus] ??
  DEFAULT_FOCUS_PROFILES[focus].targetReps ??
  8;

const onFocusRepInput = (focus: WorkingFocus, e: Event) => {
  const raw = (e.target as HTMLInputElement).value.trim();
  const next: Partial<Record<WorkingFocus, number>> = {
    ...(form.value.focusReps ?? {}),
  };
  if (raw === "") {
    delete next[focus];
  } else {
    const parsed = parseInt(raw, 10);
    if (Number.isFinite(parsed) && parsed >= 1) {
      next[focus] = parsed;
    }
  }
  form.value = { ...form.value, focusReps: next };
};

// When periodized is active on top-set/back-off, show blank ("= Top") whenever
// backOffReps tracks targetReps so no stale base rep count is surfaced.
const periodizedBackOffRepsDisplay = computed(() => {
  if (
    form.value.backOffReps == null ||
    form.value.backOffReps === form.value.targetReps
  ) {
    return "";
  }
  return String(form.value.backOffReps);
});

const onPeriodizedBackOffRepsInput = (e: Event) => {
  const raw = (e.target as HTMLInputElement).value.trim();
  if (raw === "") {
    form.value.backOffReps = form.value.targetReps;
    return;
  }
  const parsed = parseInt(raw, 10);
  if (Number.isFinite(parsed) && parsed >= 1) {
    form.value.backOffReps = parsed;
  }
};

const incrementValue = computed<number>({
  get: () => form.value.weightIncrement,
  set: (v) => (form.value.weightIncrement = v),
});

const incrementUnit = computed<WeightIncrementUnit>({
  get: () => form.value.incrementUnit,
  set: (v) => (form.value.incrementUnit = v),
});

const sanitizeConfig = (raw: RoutineExerciseConfig): RoutineExerciseConfig => {
  const targetSets = Math.max(
    1,
    Math.round(
      Number.isFinite(raw.targetSets)
        ? raw.targetSets
        : DEFAULT_SLOT_CONFIG.targetSets,
    ),
  );
  const targetReps = Math.max(
    1,
    Math.round(
      Number.isFinite(raw.targetReps)
        ? raw.targetReps
        : DEFAULT_SLOT_CONFIG.targetReps,
    ),
  );
  const targetRpe = snapRpe(
    Number.isFinite(raw.targetRpe)
      ? raw.targetRpe
      : DEFAULT_SLOT_CONFIG.targetRpe,
  );
  const weightIncrement = Math.max(
    0,
    Number.isFinite(raw.weightIncrement)
      ? raw.weightIncrement
      : DEFAULT_SLOT_CONFIG.weightIncrement,
  );

  const focusReps =
    raw.periodized && customFocusRepsEnabled.value
      ? sanitizeFocusReps(raw.focusReps)
      : undefined;

  const base: Partial<RoutineExerciseConfig> = {
    ...raw,
    targetSets,
    targetReps,
    targetRpe,
    weightIncrement,
    focusReps,
  };

  if (raw.setStructure === "topset_backoff") {
    base.backOffSets = Math.max(
      0,
      Math.round(
        Number.isFinite(raw.backOffSets)
          ? raw.backOffSets!
          : DEFAULT_TOPSET_EXTRAS.backOffSets,
      ),
    );
    base.backOffReps = Math.max(
      1,
      Math.round(
        Number.isFinite(raw.backOffReps) ? raw.backOffReps! : targetReps,
      ),
    );
    base.percentageDrop = Math.min(
      50,
      Math.max(
        0,
        Number.isFinite(raw.percentageDrop)
          ? raw.percentageDrop!
          : DEFAULT_TOPSET_EXTRAS.percentageDrop,
      ),
    );
  }

  return normalizeSlotConfig(base);
};

const close = () => {
  open.value = false;
};

const save = () => {
  incrementField.value?.commit();
  const normalized = sanitizeConfig(form.value);
  emit("save-notes", configNotes.value.trim() || undefined);
  emit("save", normalized);
};

const inputClass =
  "w-full rounded-lg border border-border-light dark:border-border-dark bg-surface-light dark:bg-surface-dark px-3 py-2.5 font-mono text-sm text-text-h-light dark:text-text-h-dark focus:border-accent/50 focus:outline-none";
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
        <span class="flex items-center gap-1">
          <label
            class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60"
          >
            Set Structure
          </label>
          <InfoIcon topic="setStructure" />
        </span>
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

      <!-- Follow Plan Periodization toggle (placed above target fields since it owns Reps & RPE) -->
      <div v-if="periodizationEnabled" class="flex flex-col gap-1.5">
        <span class="flex items-center gap-1">
          <label
            class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60"
          >
            Follow Plan Periodization
          </label>
          <InfoIcon topic="periodized" />
        </span>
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
        <div
          v-if="form.periodized && activeFocusProfile"
          class="flex flex-wrap items-center gap-1.5 text-xs text-text-light dark:text-text-dark"
        >
          <span class="opacity-65">Plan controls Reps &amp; RPE · Active:</span>
          <span
            class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-bold"
            :style="{
              color: FOCUS_META[activeFocusProfile.focus].colorVar,
              backgroundColor: `color-mix(in srgb, ${FOCUS_META[activeFocusProfile.focus].colorVar} 14%, transparent)`,
            }"
          >
            {{ FOCUS_META[activeFocusProfile.focus].label }} ·
            <span class="font-mono font-semibold">{{
              formatFocusProfile(activeFocusProfile)
            }}</span>
          </span>
        </div>
        <p
          v-else
          class="text-xs text-text-light dark:text-text-dark opacity-60"
        >
          {{
            form.periodized
              ? "Plan periodization sets Reps, Target RPE, and deload volume."
              : "Keeps this slot's own sets, reps, and RPE across all weeks (including deloads)."
          }}
        </p>
      </div>

      <!-- Straight Sets fields -->
      <div
        v-if="form.setStructure === 'straight'"
        class="grid gap-3"
        :class="isPeriodizedActive ? 'grid-cols-1' : 'grid-cols-3'"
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
            v-keynav
            type="number"
            min="1"
            :class="inputClass"
          />
        </div>
        <div v-if="!isPeriodizedActive" class="flex flex-col gap-1.5">
          <label
            class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60"
          >
            Reps
          </label>
          <input
            v-model.number="form.targetReps"
            v-numpad="'integer'"
            v-keynav
            type="number"
            min="1"
            :class="inputClass"
          />
        </div>
        <div v-if="!isPeriodizedActive" class="flex flex-col gap-1.5">
          <span class="flex items-center gap-1">
            <label
              class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60"
            >
              Target RPE
            </label>
            <InfoIcon topic="targetRpe" />
          </span>
          <input
            v-model.number="form.targetRpe"
            v-numpad="'decimal'"
            v-keynav
            type="number"
            min="6"
            max="10"
            step="0.5"
            :class="inputClass"
          />
        </div>
      </div>

      <!-- Top Set + Back-Off fields -->
      <div v-else class="flex flex-col gap-3">
        <div v-if="!isPeriodizedActive" class="grid grid-cols-2 gap-3">
          <div class="flex flex-col gap-1.5">
            <label
              class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60"
            >
              Top Set Reps
            </label>
            <input
              v-model.number="form.targetReps"
              v-numpad="'integer'"
              v-keynav
              type="number"
              min="1"
              :class="inputClass"
            />
          </div>
          <div class="flex flex-col gap-1.5">
            <span class="flex items-center gap-1">
              <label
                class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60"
              >
                Top Set RPE
              </label>
              <InfoIcon topic="targetRpe" />
            </span>
            <input
              v-model.number="form.targetRpe"
              v-numpad="'decimal'"
              v-keynav
              type="number"
              min="6"
              max="10"
              step="0.5"
              :class="inputClass"
            />
          </div>
        </div>
        <div class="grid grid-cols-3 gap-3">
          <div class="flex flex-col gap-1.5">
            <span class="flex items-center gap-1">
              <label
                class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60 truncate"
              >
                Back-Offs
              </label>
              <InfoIcon topic="backOffSets" />
            </span>
            <input
              v-model.number="form.backOffSets"
              v-numpad="'integer'"
              v-keynav
              type="number"
              min="0"
              :class="inputClass"
            />
          </div>
          <div class="flex flex-col gap-1.5">
            <span class="flex items-center gap-1">
              <label
                class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60 truncate"
              >
                BO Reps
              </label>
              <InfoIcon topic="backOffReps" />
            </span>
            <input
              v-if="isPeriodizedActive"
              v-numpad="'integer'"
              v-keynav
              type="number"
              min="1"
              placeholder="= Top"
              :value="periodizedBackOffRepsDisplay"
              :class="inputClass"
              @input="onPeriodizedBackOffRepsInput"
            />
            <input
              v-else
              v-model.number="form.backOffReps"
              v-numpad="'integer'"
              v-keynav
              type="number"
              min="1"
              :class="inputClass"
            />
          </div>
          <div class="flex flex-col gap-1.5">
            <span class="flex items-center gap-1">
              <label
                class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60 truncate"
              >
                Drop
              </label>
              <InfoIcon topic="percentageDrop" />
            </span>
            <div class="relative">
              <input
                v-model.number="form.percentageDrop"
                v-numpad="'decimal'"
                v-keynav
                type="number"
                min="0"
                max="50"
                :class="[inputClass, 'pr-7']"
              />
              <span
                class="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-text-light dark:text-text-dark opacity-50"
              >
                %
              </span>
            </div>
          </div>
        </div>
      </div>

      <!-- Optional per-focus rep overrides (only when Follow Plan Periodization is On) -->
      <div v-if="isPeriodizedActive" class="flex flex-col gap-2">
        <div class="flex items-center justify-between gap-2">
          <span class="flex items-center gap-1">
            <label
              class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60"
            >
              Reps per Focus
            </label>
            <InfoIcon topic="focusReps" />
          </span>
          <button
            type="button"
            role="switch"
            :aria-checked="customFocusRepsEnabled"
            class="flex cursor-pointer select-none gap-1 rounded-lg border border-border-light bg-surface-light p-0.5 dark:border-border-dark dark:bg-surface-dark"
            @click="toggleCustomFocusReps(!customFocusRepsEnabled)"
          >
            <span
              class="rounded-md px-2.5 py-1 text-[11px] transition-colors duration-150"
              :class="
                !customFocusRepsEnabled
                  ? 'bg-accent text-bg-dark font-bold'
                  : 'text-text-light dark:text-text-dark opacity-60'
              "
            >
              Plan Default
            </span>
            <span
              class="rounded-md px-2.5 py-1 text-[11px] transition-colors duration-150"
              :class="
                customFocusRepsEnabled
                  ? 'bg-accent text-bg-dark font-bold'
                  : 'text-text-light dark:text-text-dark opacity-60'
              "
            >
              Custom
            </span>
          </button>
        </div>

        <div v-if="customFocusRepsEnabled" class="grid grid-cols-3 gap-2.5">
          <div
            v-for="focus in WORKING_FOCUS_ORDER"
            :key="focus"
            class="flex flex-col gap-1"
          >
            <label
              class="text-[11px] font-bold uppercase tracking-wider"
              :style="{ color: FOCUS_META[focus].colorVar }"
            >
              {{ FOCUS_META[focus].short }}
            </label>
            <input
              v-numpad="'integer'"
              v-keynav
              type="number"
              min="1"
              max="30"
              :placeholder="String(focusDefaultReps(focus))"
              :value="form.focusReps?.[focus] ?? ''"
              :class="inputClass"
              @input="onFocusRepInput(focus, $event)"
            />
          </div>
        </div>
        <p
          v-if="customFocusRepsEnabled"
          class="text-xs text-text-light dark:text-text-dark opacity-60"
        >
          Override reps for this lift per focus (leave blank to use the plan's
          default). Target RPE still follows the plan.
        </p>
      </div>

      <!-- Drives progression toggle -->
      <div class="flex flex-col gap-1.5">
        <span class="flex items-center gap-1">
          <label
            class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60"
          >
            Drives Progression
          </label>
          <InfoIcon topic="drivesProgression" />
        </span>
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
        <p class="text-xs text-text-light dark:text-text-dark opacity-60">
          {{
            form.drivesProgression
              ? "Proposes c1RM updates on the workout summary sheet after each session."
              : "Still prescribes weights from c1RM without proposing c1RM updates."
          }}
        </p>
      </div>

      <!-- Weight increment (only when drivesProgression is on) -->
      <WeightIncrementField
        v-if="form.drivesProgression"
        ref="incrementField"
        v-model:value="incrementValue"
        v-model:unit="incrementUnit"
        info-topic="weightIncrement"
      />

      <!-- Progression Preview -->
      <ProgressionPreviewCard
        :config="form"
        :c1rm="effectiveC1rm"
        :active-focus-profile="periodizationEnabled ? activeFocusProfile : null"
        :active-source-focus="periodizationEnabled ? activeSourceFocus : null"
      />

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
      @confirm="emit('remove')"
    />
  </AppBottomSheet>
</template>
