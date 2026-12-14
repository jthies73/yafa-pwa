<script setup lang="ts">
import { computed } from "vue";
import type { FocusProfile, PeriodizationFocus } from "../db/types";
import {
  defaultFocusProfile,
  FOCUS_META,
  FOCUS_ORDER,
} from "../config/periodization";

const props = defineProps<{
  profile: FocusProfile;
}>();

const emit = defineEmits<{
  (e: "update:profile", next: FocusProfile): void;
}>();

const isDeload = computed(() => props.profile.focus === "deload");

const setMultiplierPct = computed(() =>
  Math.round(
    (props.profile.setMultiplier ?? (isDeload.value ? 0.5 : 1.0)) * 100,
  ),
);

const selectFocus = (focus: PeriodizationFocus) => {
  if (props.profile.focus === focus) return;
  emit("update:profile", defaultFocusProfile(focus));
};

const onRepsInput = (e: Event) => {
  const raw = (e.target as HTMLInputElement).value;
  const parsed = parseInt(raw, 10);
  emit("update:profile", {
    ...props.profile,
    targetReps: Number.isFinite(parsed) ? parsed : props.profile.targetReps,
  });
};

const onRpeInput = (e: Event) => {
  const raw = (e.target as HTMLInputElement).value;
  const parsed = parseFloat(raw);
  emit("update:profile", {
    ...props.profile,
    targetRpe: Number.isFinite(parsed) ? parsed : props.profile.targetRpe,
  });
};

const onVolumePctInput = (e: Event) => {
  const raw = (e.target as HTMLInputElement).value;
  const parsed = parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return;
  emit("update:profile", {
    ...props.profile,
    setMultiplier: Math.round(Math.min(200, Math.max(10, parsed))) / 100,
  });
};

const inputClass =
  "w-full rounded-md border border-border-light dark:border-border-dark bg-bg-light dark:bg-bg-dark px-2.5 py-1.5 font-mono text-xs text-text-h-light dark:text-text-h-dark focus:border-accent/50 focus:outline-none";
</script>

<template>
  <div class="flex flex-col gap-2">
    <!-- Focus selector pills -->
    <div class="grid grid-cols-4 gap-1">
      <button
        v-for="focus in FOCUS_ORDER"
        :key="focus"
        type="button"
        class="rounded-md py-1.5 text-[11px] font-bold transition-colors duration-150 cursor-pointer"
        :class="
          profile.focus === focus
            ? 'text-white'
            : 'border border-border-light dark:border-border-dark text-text-light dark:text-text-dark opacity-70 hover:opacity-100'
        "
        :style="
          profile.focus === focus
            ? { backgroundColor: FOCUS_META[focus].colorVar }
            : {}
        "
        :title="FOCUS_META[focus].label"
        @click="selectFocus(focus)"
      >
        {{ FOCUS_META[focus].short }}
      </button>
    </div>

    <!-- Inline Focus Profile targets -->
    <div v-if="!isDeload" class="grid grid-cols-2 gap-2">
      <label class="flex items-center gap-2">
        <span
          class="text-[10px] font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-55 shrink-0"
        >
          Reps
        </span>
        <input
          v-numpad="'integer'"
          v-keynav
          type="number"
          min="1"
          max="30"
          :value="profile.targetReps ?? ''"
          :class="inputClass"
          @input="onRepsInput"
        />
      </label>
      <label class="flex items-center gap-2">
        <span
          class="text-[10px] font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-55 shrink-0"
        >
          RPE
        </span>
        <input
          v-numpad="'decimal'"
          v-keynav
          type="number"
          min="6"
          max="10"
          step="0.5"
          :value="profile.targetRpe"
          :class="inputClass"
          @input="onRpeInput"
        />
      </label>
    </div>

    <div v-else class="grid grid-cols-2 gap-2">
      <label class="flex items-center gap-2">
        <span
          class="text-[10px] font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-55 shrink-0"
        >
          RPE
        </span>
        <input
          v-numpad="'decimal'"
          v-keynav
          type="number"
          min="6"
          max="10"
          step="0.5"
          :value="profile.targetRpe"
          :class="inputClass"
          @input="onRpeInput"
        />
      </label>
      <label class="flex items-center gap-2">
        <span
          class="text-[10px] font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-55 shrink-0"
        >
          Sets
        </span>
        <div class="relative flex-1">
          <input
            v-numpad="'integer'"
            v-keynav
            type="number"
            min="10"
            max="100"
            step="10"
            :value="setMultiplierPct"
            :class="[inputClass, 'pr-6']"
            @input="onVolumePctInput"
          />
          <span
            class="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-semibold text-text-light dark:text-text-dark opacity-50"
          >
            %
          </span>
        </div>
      </label>
    </div>
  </div>
</template>
