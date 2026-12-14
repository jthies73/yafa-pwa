<script setup lang="ts">
import { ref, watch, computed } from "vue";
import type {
  FocusProfile,
  PeriodizationMode,
  Plan,
  Routine,
} from "../db/types";
import type { PlanPeriodizationInput } from "../db/repository";
import {
  defaultFocusProfile,
  DUP_ROTATION_PRESETS,
  FOCUS_META,
  formatFocusProfile,
  MESOCYCLE_PRESETS,
  PERIODIZATION_MODES,
  sanitizeFocusProfile,
} from "../config/periodization";
import { useSortableList } from "../composables/useSortableList";
import { absoluteWeekIndex, weekProgressAt } from "../engine/periodization";
import AppBottomSheet from "./AppBottomSheet.vue";
import FocusProfileEditor from "./FocusProfileEditor.vue";
import MesocycleChart from "./MesocycleChart.vue";

const props = defineProps<{
  isEditing: boolean;
  plan?: Plan | null;
  routines?: Routine[];
  /** Live computed next rotation index per routine (DUP mode). */
  dupNextIndices?: Record<string, number>;
}>();

const open = defineModel<boolean>("open", { required: true });

const emit = defineEmits<{
  (
    e: "save",
    periodization: PlanPeriodizationInput,
    override: Plan["mesocycleWeekOverride"] | undefined,
  ): void;
}>();

const mode = ref<PeriodizationMode>("none");
const weeks = ref<FocusProfile[]>([]);
const routineFocuses = ref<Record<string, FocusProfile[]>>({});
const dupSelectedIdx = ref<Record<string, number>>({});
const dupOverrideDirty = ref<Record<string, boolean>>({});
const deloadEnabled = ref(false);
const deloadEveryNWeeks = ref(4);

// Manual week-position override state (shared by Block and DUP-with-deload).
const weekOverride = ref<{
  weekIndex: number;
  alignToMonday: boolean;
}>({ weekIndex: 0, alignToMonday: false });
const overrideDirty = ref(false);

const ensureRoutineFocuses = () => {
  const next: Record<string, FocusProfile[]> = { ...routineFocuses.value };
  const nextIdx: Record<string, number> = { ...dupSelectedIdx.value };
  for (const r of props.routines ?? []) {
    if (!next[r.id]?.length) {
      next[r.id] = DUP_ROTATION_PRESETS[0].profiles.map((p) => ({ ...p }));
      nextIdx[r.id] = 0;
    } else if (nextIdx[r.id] == null) {
      nextIdx[r.id] = (props.dupNextIndices?.[r.id] ?? 0) % next[r.id].length;
    }
  }
  routineFocuses.value = next;
  dupSelectedIdx.value = nextIdx;
};

// Reset local draft state whenever the sheet opens.
watch(
  open,
  (isOpen) => {
    if (!isOpen) return;
    const p = props.plan;
    mode.value = p?.periodizationMode ?? "none";
    weeks.value = (p?.mesocycle ?? []).map((w) => ({ ...w }));

    const focuses: Record<string, FocusProfile[]> = {};
    const nextIdx: Record<string, number> = {};
    if (p?.routineFocuses) {
      for (const [rid, profs] of Object.entries(p.routineFocuses)) {
        const list = Array.isArray(profs) ? profs : [profs];
        if (list.length > 0) {
          focuses[rid] = list.map((prof) => ({ ...prof }));
          nextIdx[rid] = (props.dupNextIndices?.[rid] ?? 0) % list.length;
        }
      }
    }
    routineFocuses.value = focuses;
    dupSelectedIdx.value = nextIdx;
    dupOverrideDirty.value = {};
    if (mode.value === "dup") {
      ensureRoutineFocuses();
    }

    deloadEnabled.value =
      p?.deloadEveryNWeeks != null && p.deloadEveryNWeeks >= 2;
    deloadEveryNWeeks.value =
      p?.deloadEveryNWeeks != null && p.deloadEveryNWeeks >= 2
        ? p.deloadEveryNWeeks
        : 4;

    const absWeek = p ? absoluteWeekIndex(p, Date.now()) : 0;
    weekOverride.value = {
      weekIndex: absWeek,
      alignToMonday: p?.mesocycleWeekOverride?.alignToMonday ?? false,
    };
    overrideDirty.value = false;
  },
  { immediate: true },
);

const selectMode = (next: PeriodizationMode) => {
  if (mode.value === next) return;
  mode.value = next;
  if (next === "block" && weeks.value.length === 0) {
    // Give a sensible starting template right away so the chart + weeks render immediately.
    weeks.value = MESOCYCLE_PRESETS[1].weeks.map((w) => ({ ...w }));
    weekOverride.value.weekIndex = 0;
    overrideDirty.value = true;
  } else if (next === "dup") {
    ensureRoutineFocuses();
  }
};

// Today's fractional position within the current week, live-recomputed as the
// user toggles the Monday/Rolling switch below — before anything is saved.
const currentWeekProgress = computed(() => {
  if (!props.plan) return undefined;
  const anchor =
    props.plan.mesocycleWeekOverride?.setAt ?? props.plan.created_at;
  return weekProgressAt(anchor, weekOverride.value.alignToMonday, Date.now());
});

const weekListEl = ref<HTMLElement | null>(null);

useSortableList(weekListEl, {
  handle: ".drag-handle",
  draggingClass: "shadow-lg",
  onReorder: (from, to) => {
    const list = weeks.value.slice();
    const [moved] = list.splice(from, 1);
    list.splice(to, 0, moved);
    weeks.value = list;
  },
});

const clampedDeloadInterval = computed(() =>
  Math.max(2, Math.min(16, Math.round(deloadEveryNWeeks.value || 4))),
);

const activeCycleLength = computed(() => {
  if (mode.value === "block") return weeks.value.length;
  if (mode.value === "dup" && deloadEnabled.value) {
    return clampedDeloadInterval.value;
  }
  return 0;
});

const currentWrappedWeekIndex = computed(() => {
  const len = activeCycleLength.value;
  if (len <= 0) return -1;
  return ((weekOverride.value.weekIndex % len) + len) % len;
});

const selectWeek = (idx: number) => {
  const len = activeCycleLength.value;
  if (len <= 0) return;
  const lap = Math.floor(weekOverride.value.weekIndex / len);
  weekOverride.value.weekIndex = lap * len + idx;
  overrideDirty.value = true;
};

const toggleAlignToMonday = () => {
  weekOverride.value.alignToMonday = !weekOverride.value.alignToMonday;
  overrideDirty.value = true;
};

const addWeek = () => {
  const last = weeks.value[weeks.value.length - 1];
  weeks.value.push(defaultFocusProfile(last?.focus ?? "hypertrophy"));
};

const removeWeek = (idx: number) => {
  weeks.value.splice(idx, 1);
};

const updateWeekProfile = (idx: number, next: FocusProfile) => {
  weeks.value[idx] = next;
};

const applyPreset = (preset: (typeof MESOCYCLE_PRESETS)[number]) => {
  weeks.value = preset.weeks.map((w) => ({ ...w }));
};

// --- DUP per-routine rotation helpers ---

const rotationOf = (routineId: string): FocusProfile[] =>
  routineFocuses.value[routineId] ?? [];

const nextFocusIndexOf = (routineId: string): number => {
  const len = rotationOf(routineId).length;
  if (len <= 0) return 0;
  return (dupSelectedIdx.value[routineId] ?? 0) % len;
};

const selectNextSessionFocus = (routineId: string, idx: number) => {
  dupSelectedIdx.value = { ...dupSelectedIdx.value, [routineId]: idx };
  dupOverrideDirty.value = { ...dupOverrideDirty.value, [routineId]: true };
};

const updateRoutineStep = (
  routineId: string,
  stepIdx: number,
  next: FocusProfile,
) => {
  const list = rotationOf(routineId).slice();
  list[stepIdx] = next;
  routineFocuses.value = { ...routineFocuses.value, [routineId]: list };
};

const addRoutineStep = (routineId: string) => {
  const list = rotationOf(routineId).slice();
  const last = list[list.length - 1]?.focus;
  const nextFocus =
    last === "hypertrophy"
      ? "strength"
      : last === "strength"
        ? "peaking"
        : "hypertrophy";
  list.push(defaultFocusProfile(nextFocus));
  routineFocuses.value = { ...routineFocuses.value, [routineId]: list };
};

const removeRoutineStep = (routineId: string, stepIdx: number) => {
  const list = rotationOf(routineId).slice();
  if (list.length <= 1) return;
  list.splice(stepIdx, 1);
  routineFocuses.value = { ...routineFocuses.value, [routineId]: list };
  if (nextFocusIndexOf(routineId) >= list.length) {
    selectNextSessionFocus(routineId, 0);
  }
};

const applyDupPreset = (
  routineId: string,
  preset: (typeof DUP_ROTATION_PRESETS)[number],
) => {
  routineFocuses.value = {
    ...routineFocuses.value,
    [routineId]: preset.profiles.map((p) => ({ ...p })),
  };
  selectNextSessionFocus(routineId, 0);
};

const deloadCaption = computed(() => {
  const working = clampedDeloadInterval.value - 1;
  return `${working} working week${working === 1 ? "" : "s"} + 1 deload week`;
});

const close = () => {
  open.value = false;
};

const save = () => {
  if (mode.value === "none") {
    emit("save", { periodizationMode: "none" }, undefined);
    return;
  }

  if (mode.value === "block") {
    const cleanWeeks = weeks.value.map(sanitizeFocusProfile);
    if (cleanWeeks.length === 0) {
      emit("save", { periodizationMode: "none" }, undefined);
      return;
    }
    const nextOverride = overrideDirty.value
      ? {
          weekIndex: weekOverride.value.weekIndex,
          setAt: Date.now(),
          alignToMonday: weekOverride.value.alignToMonday,
        }
      : props.plan?.mesocycleWeekOverride;
    emit(
      "save",
      {
        periodizationMode: "block",
        mesocycle: cleanWeeks,
      },
      nextOverride,
    );
    return;
  }

  // DUP mode
  const now = Date.now();
  const cleanFocuses: Record<string, FocusProfile[]> = {};
  const cleanRotationOverrides: NonNullable<Plan["dupRotationOverride"]> = {};
  let hasRotationOverride = false;

  for (const r of props.routines ?? []) {
    const rawList = routineFocuses.value[r.id];
    const list =
      rawList && rawList.length > 0
        ? rawList.map(sanitizeFocusProfile)
        : DUP_ROTATION_PRESETS[0].profiles.map((p) => ({ ...p }));
    cleanFocuses[r.id] = list;

    if (dupOverrideDirty.value[r.id]) {
      cleanRotationOverrides[r.id] = {
        focusIndex: (dupSelectedIdx.value[r.id] ?? 0) % list.length,
        setAt: now,
      };
      hasRotationOverride = true;
    } else if (props.plan?.dupRotationOverride?.[r.id]) {
      const existing = props.plan.dupRotationOverride[r.id];
      cleanRotationOverrides[r.id] = {
        focusIndex: existing.focusIndex % list.length,
        setAt: existing.setAt,
      };
      hasRotationOverride = true;
    }
  }

  const interval = deloadEnabled.value ? clampedDeloadInterval.value : null;
  const nextOverride =
    interval != null
      ? overrideDirty.value
        ? {
            weekIndex: weekOverride.value.weekIndex,
            setAt: now,
            alignToMonday: weekOverride.value.alignToMonday,
          }
        : props.plan?.mesocycleWeekOverride
      : undefined;

  emit(
    "save",
    {
      periodizationMode: "dup",
      routineFocuses: cleanFocuses,
      dupRotationOverride: hasRotationOverride
        ? cleanRotationOverrides
        : undefined,
      deloadEveryNWeeks: interval,
    },
    nextOverride,
  );
};
</script>

<template>
  <AppBottomSheet
    v-model:open="open"
    :title="isEditing ? 'Edit Periodization' : 'Set Up Periodization'"
  >
    <div class="flex flex-col gap-6 px-5 py-5 select-none">
      <!-- Periodization mode selector -->
      <div class="flex flex-col gap-1.5">
        <span
          class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60"
        >
          Mode
        </span>
        <div
          class="flex gap-1 rounded-xl border border-border-light dark:border-border-dark bg-surface-light dark:bg-surface-dark p-1"
        >
          <button
            v-for="opt in PERIODIZATION_MODES"
            :key="opt.value"
            type="button"
            class="flex-1 rounded-lg py-2 px-3 text-xs font-bold transition-colors duration-150 cursor-pointer"
            :class="
              mode === opt.value
                ? 'bg-accent text-bg-dark'
                : 'text-text-light dark:text-text-dark hover:bg-black/5 dark:hover:bg-white/5'
            "
            @click="selectMode(opt.value)"
          >
            {{ opt.label }}
          </button>
        </div>
      </div>

      <!-- Mode A: None -->
      <div
        v-if="mode === 'none'"
        class="rounded-xl border border-dashed border-border-light dark:border-border-dark bg-surface-light/60 dark:bg-surface-dark/60 p-5 text-center"
      >
        <p
          class="text-sm font-semibold text-text-h-light dark:text-text-h-dark"
        >
          Unperiodized plan
        </p>
        <p
          class="mt-1 text-xs leading-relaxed text-text-light dark:text-text-dark opacity-70"
        >
          Every exercise slot uses its own configured sets, reps, and target
          RPE. Switch to Block or DUP above to apply Focus Profiles across weeks
          or sessions.
        </p>
      </div>

      <!-- Mode B: Block (Week-level mesocycle) -->
      <template v-else-if="mode === 'block'">
        <!-- Live preview -->
        <div
          v-if="weeks.length"
          class="rounded-xl border border-border-light dark:border-border-dark bg-surface-light dark:bg-surface-dark p-4"
        >
          <MesocycleChart
            :weeks="weeks"
            :current-week-index="
              currentWrappedWeekIndex >= 0 ? currentWrappedWeekIndex : undefined
            "
            :current-week-progress="currentWeekProgress"
          />
        </div>
        <p
          v-else
          class="rounded-xl border border-dashed border-border-light dark:border-border-dark py-6 text-center text-sm text-text-light dark:text-text-dark opacity-60"
        >
          Add weeks or start from a preset below.
        </p>

        <!-- Presets -->
        <div class="flex flex-col gap-1.5">
          <span
            class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60"
          >
            Presets
          </span>
          <div class="flex flex-wrap gap-2">
            <button
              v-for="preset in MESOCYCLE_PRESETS"
              :key="preset.name"
              type="button"
              class="rounded-lg border border-border-light dark:border-border-dark px-3 py-2 text-xs font-semibold text-text-light dark:text-text-dark transition-colors duration-150 hover:border-accent/50 hover:text-accent cursor-pointer"
              @click="applyPreset(preset)"
            >
              {{ preset.name }}
            </button>
          </div>
        </div>

        <!-- Week boundary toggle -->
        <div v-if="weeks.length" class="flex flex-col gap-1.5">
          <span
            class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60"
          >
            Week Boundary
          </span>
          <button
            type="button"
            role="switch"
            :aria-checked="weekOverride.alignToMonday"
            class="flex cursor-pointer gap-1 rounded-xl border border-border-light dark:border-border-dark bg-surface-light dark:bg-surface-dark p-1"
            @click="toggleAlignToMonday"
          >
            <span
              class="flex-1 rounded-lg py-1.5 text-center text-xs transition-colors duration-150"
              :class="
                !weekOverride.alignToMonday
                  ? 'bg-accent text-bg-dark font-bold'
                  : 'text-text-light dark:text-text-dark opacity-60'
              "
            >
              Rolling
            </span>
            <span
              class="flex-1 rounded-lg py-1.5 text-center text-xs transition-colors duration-150"
              :class="
                weekOverride.alignToMonday
                  ? 'bg-accent text-bg-dark font-bold'
                  : 'text-text-light dark:text-text-dark opacity-60'
              "
            >
              Monday
            </span>
          </button>
        </div>

        <!-- Weeks editor -->
        <div class="flex flex-col gap-2">
          <div class="flex items-center justify-between gap-2">
            <span
              class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60"
            >
              Weeks
            </span>
            <span
              class="text-xs text-text-light dark:text-text-dark opacity-50"
            >
              Tap W# to set current week
            </span>
          </div>

          <div ref="weekListEl" class="flex flex-col gap-2.5">
            <div
              v-for="(week, idx) in weeks"
              :key="idx"
              class="flex flex-col gap-2.5 rounded-xl border border-border-light dark:border-border-dark bg-surface-light dark:bg-surface-dark p-3"
            >
              <!-- Top bar: drag handle, week selector, summary, remove -->
              <div class="flex items-center gap-2">
                <span
                  class="drag-handle inline-flex h-5 w-3.5 shrink-0 touch-none cursor-grab items-center justify-center text-text-light dark:text-text-dark opacity-30 transition-opacity duration-150 hover:opacity-60 active:cursor-grabbing"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                  >
                    <circle cx="9" cy="5" r="1.5" />
                    <circle cx="15" cy="5" r="1.5" />
                    <circle cx="9" cy="12" r="1.5" />
                    <circle cx="15" cy="12" r="1.5" />
                    <circle cx="9" cy="19" r="1.5" />
                    <circle cx="15" cy="19" r="1.5" />
                  </svg>
                </span>

                <button
                  type="button"
                  class="w-8 shrink-0 rounded-md py-1 px-1.5 text-center font-mono text-xs font-bold transition-colors duration-150 cursor-pointer"
                  :class="
                    currentWrappedWeekIndex === idx
                      ? 'bg-accent text-bg-dark'
                      : 'border border-border-light dark:border-border-dark text-text-light dark:text-text-dark opacity-60 hover:opacity-100'
                  "
                  title="Set as current week"
                  @click="selectWeek(idx)"
                >
                  W{{ idx + 1 }}
                </button>

                <span
                  class="flex-1 truncate text-xs font-semibold text-text-h-light dark:text-text-h-dark"
                >
                  {{ FOCUS_META[week.focus].label }}
                  <span
                    class="ml-1 font-mono font-normal text-text-light dark:text-text-dark opacity-70"
                  >
                    · {{ formatFocusProfile(week, true) }}
                  </span>
                </span>

                <button
                  type="button"
                  class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-text-light dark:text-text-dark opacity-40 transition-colors duration-150 hover:text-red-500 hover:opacity-100 dark:hover:text-red-400 cursor-pointer"
                  title="Remove week"
                  @click="removeWeek(idx)"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="15"
                    height="15"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  >
                    <polyline points="3 6 5 6 21 6" />
                    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                    <path d="M10 11v6M14 11v6" />
                    <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                  </svg>
                </button>
              </div>

              <!-- Focus picker + editable reps/RPE/volume -->
              <FocusProfileEditor
                :profile="week"
                @update:profile="updateWeekProfile(idx, $event)"
              />
            </div>
          </div>

          <!-- Add week -->
          <button
            type="button"
            class="mt-1 w-full rounded-lg border border-dashed border-border-light dark:border-border-dark py-2.5 text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60 transition-colors duration-150 hover:border-accent/50 hover:text-accent hover:opacity-100 cursor-pointer"
            @click="addWeek"
          >
            + Add week
          </button>
        </div>
      </template>

      <!-- Mode C: DUP (Daily Undulating Periodization — per-routine session rotations) -->
      <template v-else>
        <!-- Per-routine focus rotations -->
        <div class="flex flex-col gap-2">
          <div class="flex items-center justify-between gap-2">
            <span
              class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60"
            >
              Routine Focus Rotations
            </span>
            <span
              class="text-xs text-text-light dark:text-text-dark opacity-50"
            >
              Tap S# to set next session
            </span>
          </div>

          <div
            v-if="!routines?.length"
            class="rounded-xl border border-dashed border-border-light dark:border-border-dark p-5 text-center text-xs text-text-light dark:text-text-dark opacity-65"
          >
            Add routines to this plan to set up each routine's undulating focus
            rotation.
          </div>

          <div v-else class="flex flex-col gap-3">
            <div
              v-for="routine in routines"
              :key="routine.id"
              class="flex flex-col gap-3 rounded-xl border border-border-light dark:border-border-dark bg-surface-light dark:bg-surface-dark p-3.5"
            >
              <!-- Routine header + quick presets -->
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span
                  class="truncate text-sm font-bold text-text-h-light dark:text-text-h-dark"
                >
                  {{ routine.name }}
                </span>
                <div class="flex items-center gap-1.5 shrink-0">
                  <button
                    v-for="preset in DUP_ROTATION_PRESETS"
                    :key="preset.name"
                    type="button"
                    class="rounded-md border border-border-light dark:border-border-dark px-2 py-1 text-[10px] font-semibold text-text-light dark:text-text-dark opacity-75 transition-colors duration-150 hover:border-accent/50 hover:text-accent hover:opacity-100 cursor-pointer"
                    @click="applyDupPreset(routine.id, preset)"
                  >
                    {{ preset.name }}
                  </button>
                </div>
              </div>

              <!-- Ordered session rotation steps -->
              <div class="flex flex-col gap-2">
                <div
                  v-for="(step, sIdx) in rotationOf(routine.id)"
                  :key="sIdx"
                  class="flex flex-col gap-2 rounded-lg border border-border-light dark:border-border-dark bg-bg-light/60 dark:bg-bg-dark/40 p-2.5"
                >
                  <div class="flex items-center gap-2">
                    <button
                      type="button"
                      class="w-8 shrink-0 rounded-md py-1 px-1.5 text-center font-mono text-xs font-bold transition-colors duration-150 cursor-pointer"
                      :class="
                        nextFocusIndexOf(routine.id) === sIdx
                          ? 'bg-accent text-bg-dark'
                          : 'border border-border-light dark:border-border-dark text-text-light dark:text-text-dark opacity-60 hover:opacity-100'
                      "
                      title="Set as next session focus"
                      @click="selectNextSessionFocus(routine.id, sIdx)"
                    >
                      S{{ sIdx + 1 }}
                    </button>

                    <span
                      class="flex-1 truncate text-xs font-semibold text-text-h-light dark:text-text-h-dark"
                    >
                      {{ FOCUS_META[step.focus].label }}
                      <span
                        class="ml-1 font-mono font-normal text-text-light dark:text-text-dark opacity-70"
                      >
                        · {{ formatFocusProfile(step, true) }}
                      </span>
                    </span>

                    <button
                      v-if="rotationOf(routine.id).length > 1"
                      type="button"
                      class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-text-light dark:text-text-dark opacity-40 transition-colors duration-150 hover:text-red-500 hover:opacity-100 dark:hover:text-red-400 cursor-pointer"
                      title="Remove focus step"
                      @click="removeRoutineStep(routine.id, sIdx)"
                    >
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                      >
                        <polyline points="3 6 5 6 21 6" />
                        <path
                          d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"
                        />
                        <path d="M10 11v6M14 11v6" />
                        <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                      </svg>
                    </button>
                  </div>

                  <FocusProfileEditor
                    :profile="step"
                    @update:profile="
                      updateRoutineStep(routine.id, sIdx, $event)
                    "
                  />
                </div>
              </div>

              <button
                type="button"
                class="w-full rounded-lg border border-dashed border-border-light dark:border-border-dark py-2 text-[11px] font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60 transition-colors duration-150 hover:border-accent/50 hover:text-accent hover:opacity-100 cursor-pointer"
                @click="addRoutineStep(routine.id)"
              >
                + Add session focus
              </button>
            </div>
          </div>
        </div>

        <!-- Periodic deload configuration -->
        <div class="flex flex-col gap-3">
          <div class="flex flex-col gap-1.5">
            <span
              class="text-xs font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-60"
            >
              Periodic Deload
            </span>
            <button
              type="button"
              role="switch"
              :aria-checked="deloadEnabled"
              class="flex cursor-pointer gap-1 rounded-xl border border-border-light dark:border-border-dark bg-surface-light dark:bg-surface-dark p-1"
              @click="deloadEnabled = !deloadEnabled"
            >
              <span
                class="flex-1 rounded-lg py-1.5 text-center text-xs transition-colors duration-150"
                :class="
                  !deloadEnabled
                    ? 'bg-accent text-bg-dark font-bold'
                    : 'text-text-light dark:text-text-dark opacity-60'
                "
              >
                Off
              </span>
              <span
                class="flex-1 rounded-lg py-1.5 text-center text-xs transition-colors duration-150"
                :class="
                  deloadEnabled
                    ? 'bg-accent text-bg-dark font-bold'
                    : 'text-text-light dark:text-text-dark opacity-60'
                "
              >
                Every N Weeks
              </span>
            </button>
          </div>

          <div
            v-if="deloadEnabled"
            class="flex flex-col gap-3 rounded-xl border border-border-light dark:border-border-dark bg-surface-light dark:bg-surface-dark p-3.5"
          >
            <div class="flex items-center justify-between gap-3">
              <div class="min-w-0">
                <div
                  class="text-xs font-bold text-text-h-light dark:text-text-h-dark"
                >
                  Deload cycle length
                </div>
                <div
                  class="text-xs text-text-light dark:text-text-dark opacity-65"
                >
                  {{ deloadCaption }}
                </div>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <input
                  v-model.number="deloadEveryNWeeks"
                  v-numpad="'integer'"
                  v-keynav
                  type="number"
                  min="2"
                  max="16"
                  class="w-16 rounded-lg border border-border-light dark:border-border-dark bg-bg-light dark:bg-bg-dark px-2.5 py-1.5 text-center font-mono text-sm text-text-h-light dark:text-text-h-dark focus:border-accent/50 focus:outline-none"
                />
                <span
                  class="text-xs font-semibold text-text-light dark:text-text-dark opacity-60"
                >
                  wks
                </span>
              </div>
            </div>

            <!-- Current week picker in the deload cycle -->
            <div class="flex flex-col gap-1.5">
              <span
                class="text-[10px] font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-55"
              >
                Current Week (tap to set)
              </span>
              <div class="flex flex-wrap gap-1.5">
                <button
                  v-for="idx in clampedDeloadInterval"
                  :key="idx"
                  type="button"
                  class="rounded-md px-2.5 py-1 font-mono text-xs font-bold transition-colors duration-150 cursor-pointer"
                  :class="
                    currentWrappedWeekIndex === idx - 1
                      ? 'bg-accent text-bg-dark'
                      : idx === clampedDeloadInterval
                        ? 'border border-border-light dark:border-border-dark text-text-light dark:text-text-dark opacity-80 hover:opacity-100'
                        : 'border border-border-light dark:border-border-dark text-text-light dark:text-text-dark opacity-60 hover:opacity-100'
                  "
                  @click="selectWeek(idx - 1)"
                >
                  W{{ idx }}{{ idx === clampedDeloadInterval ? " · DL" : "" }}
                </button>
              </div>
            </div>

            <!-- Week boundary toggle -->
            <div class="flex flex-col gap-1.5">
              <span
                class="text-[10px] font-bold uppercase tracking-wider text-text-light dark:text-text-dark opacity-55"
              >
                Week Boundary
              </span>
              <button
                type="button"
                role="switch"
                :aria-checked="weekOverride.alignToMonday"
                class="flex cursor-pointer gap-1 rounded-xl border border-border-light dark:border-border-dark bg-bg-light dark:bg-bg-dark p-1"
                @click="toggleAlignToMonday"
              >
                <span
                  class="flex-1 rounded-lg py-1.5 text-center text-xs transition-colors duration-150"
                  :class="
                    !weekOverride.alignToMonday
                      ? 'bg-accent text-bg-dark font-bold'
                      : 'text-text-light dark:text-text-dark opacity-60'
                  "
                >
                  Rolling
                </span>
                <span
                  class="flex-1 rounded-lg py-1.5 text-center text-xs transition-colors duration-150"
                  :class="
                    weekOverride.alignToMonday
                      ? 'bg-accent text-bg-dark font-bold'
                      : 'text-text-light dark:text-text-dark opacity-60'
                  "
                >
                  Monday
                </span>
              </button>
            </div>
          </div>
        </div>
      </template>

      <div class="h-2"></div>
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
        Save Changes
      </button>
    </template>
  </AppBottomSheet>
</template>
