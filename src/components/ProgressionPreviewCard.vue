<script setup lang="ts">
import { computed, ref } from "vue";
import {
  Chart as ChartJS,
  LineController,
  LineElement,
  PointElement,
  CategoryScale,
  LinearScale,
  Filler,
  Tooltip,
  Legend,
  type ChartData,
  type ChartOptions,
} from "chart.js";
import { Line } from "vue-chartjs";
import type {
  FocusProfile,
  RoutineExerciseConfig,
  WorkingFocus,
} from "../db/types";
import { FOCUS_META } from "../config/periodization";
import { applyFocusProfile } from "../engine/periodization";
import {
  resolveRpeMatrix,
  roundToLoadable,
  weightFromE1rm,
} from "../engine/matrix";
import { deriveBackoffWeight } from "../engine/prescription";
import { applyIncrement } from "../engine/state";
import { useWeightUnit } from "../composables/useWeightUnit";

ChartJS.register(
  LineController,
  LineElement,
  PointElement,
  CategoryScale,
  LinearScale,
  Filler,
  Tooltip,
  Legend,
);

const props = defineProps<{
  config: RoutineExerciseConfig;
  c1rm?: number | null;
  activeFocusProfile?: FocusProfile | null;
  activeSourceFocus?: WorkingFocus | null;
}>();

const { display, format, label: unitLabel } = useWeightUnit();

const isOpen = ref(false);

const previewC1rm = computed(() => props.c1rm ?? 100);
const isBenchmark = computed(() => props.c1rm == null);

const effective = computed(() =>
  applyFocusProfile(
    props.config,
    props.activeFocusProfile ?? null,
    props.activeSourceFocus,
  ),
);

const focusApplied = computed(
  () => props.config.periodized && props.activeFocusProfile != null,
);

export interface SimulatedSession {
  sessionNum: number;
  setsDescription: string;
  loadValue: number;
  repsValue: number;
  loadText: string;
  triggerText: string;
}

const forecast = computed<SimulatedSession[]>(() => {
  const p = effective.value;
  const matrix = resolveRpeMatrix();
  let anchor = previewC1rm.value;
  const sessions: SimulatedSession[] = [];

  const incLabel =
    p.incrementUnit === "percent"
      ? `+${p.weightIncrement}%`
      : `+${format(p.weightIncrement, 1)}`;

  for (let i = 1; i <= 5; i++) {
    const loadKg = roundToLoadable(
      weightFromE1rm(matrix, anchor, p.targetReps, p.targetRpe),
    );
    const loadDisplay = display(loadKg, 1);

    const triggerText = p.isDeload
      ? "Deload week — reduced intensity/volume; no increment proposed"
      : !p.drivesProgression
        ? "Static slot — load tracks c1RM without proposing increments"
        : p.setStructure === "topset_backoff"
          ? `Hit Top Set @ RPE ≤ ${p.targetRpe} → propose ${incLabel} to c1RM`
          : `Hit all sets @ RPE ≤ ${p.targetRpe} → propose ${incLabel} to c1RM`;

    if (p.setStructure === "topset_backoff") {
      const backLoadKg = deriveBackoffWeight(loadKg, p.percentageDrop);

      sessions.push({
        sessionNum: i,
        setsDescription: `Top: 1 × ${p.targetReps} @ ${format(loadKg, 1)} (RPE ${p.targetRpe}) | Backoff: ${p.backOffSets} × ${p.backOffReps} @ ${format(backLoadKg, 1)}`,
        loadValue: loadDisplay,
        repsValue: p.targetReps,
        loadText: `${format(loadKg, 1)} top`,
        triggerText,
      });
    } else {
      sessions.push({
        sessionNum: i,
        setsDescription: `${p.targetSets} sets × ${p.targetReps} reps @ RPE ${p.targetRpe}`,
        loadValue: loadDisplay,
        repsValue: p.targetReps,
        loadText: format(loadKg, 1),
        triggerText,
      });
    }

    if (p.drivesProgression && !p.isDeload) {
      anchor = applyIncrement(anchor, p.weightIncrement, p.incrementUnit);
    }
  }

  return sessions;
});

const chartData = computed<ChartData<"line">>(() => ({
  labels: forecast.value.map((s) => `S${s.sessionNum}`),
  datasets: [
    {
      label: `Load (${unitLabel.value})`,
      data: forecast.value.map((s) => s.loadValue),
      borderColor: "#1fc7b9",
      backgroundColor: "rgba(31, 199, 185, 0.12)",
      fill: true,
      tension: 0.15,
      pointRadius: 4,
      pointHoverRadius: 6,
      yAxisID: "y",
    },
    {
      label: "Target Reps",
      data: forecast.value.map((s) => s.repsValue),
      borderColor: "#a855f7",
      backgroundColor: "transparent",
      borderDash: [4, 4],
      pointRadius: 3,
      pointStyle: "rectRot",
      yAxisID: "y1",
    },
  ],
}));

const chartOptions = computed<ChartOptions<"line">>(() => ({
  responsive: true,
  maintainAspectRatio: false,
  plugins: {
    legend: {
      display: true,
      position: "top",
      labels: {
        color: "#94a3b8",
        font: { size: 10, weight: "bold" },
        boxWidth: 12,
      },
    },
    tooltip: {
      mode: "index",
      intersect: false,
      callbacks: {
        label(ctx) {
          if (ctx.datasetIndex === 0) {
            return `Load: ${ctx.parsed.y} ${unitLabel.value}`;
          }
          return `Target Reps: ${ctx.parsed.y}`;
        },
      },
    },
  },
  scales: {
    x: {
      grid: { color: "rgba(148, 163, 184, 0.1)" },
      ticks: { color: "#94a3b8", font: { size: 10 } },
    },
    y: {
      type: "linear",
      position: "left",
      grid: { color: "rgba(148, 163, 184, 0.1)" },
      ticks: { color: "#1fc7b9", font: { size: 10 } },
      title: {
        display: true,
        text: unitLabel.value,
        color: "#1fc7b9",
        font: { size: 10 },
      },
    },
    y1: {
      type: "linear",
      position: "right",
      grid: { display: false },
      ticks: { color: "#a855f7", font: { size: 10 }, stepSize: 1 },
      title: {
        display: true,
        text: "reps",
        color: "#a855f7",
        font: { size: 10 },
      },
    },
  },
}));
</script>

<template>
  <div
    class="flex flex-col border border-border-light dark:border-border-dark rounded-xl bg-surface-light/50 dark:bg-surface-dark/50 overflow-hidden"
  >
    <button
      type="button"
      class="flex items-center justify-between gap-3 px-4 py-3 cursor-pointer hover:bg-surface-light dark:hover:bg-surface-dark transition-colors duration-150 text-left w-full"
      @click="isOpen = !isOpen"
    >
      <div class="flex items-center gap-2 min-w-0">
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
          class="text-accent shrink-0"
        >
          <polyline points="22 12 18 12 15 21 9 3 6 12 2 12"></polyline>
        </svg>
        <span
          class="text-xs font-bold uppercase tracking-wider text-text-h-light dark:text-text-h-dark truncate"
        >
          Progression Preview
        </span>
      </div>

      <div class="flex items-center gap-2 shrink-0">
        <span
          v-if="focusApplied && activeFocusProfile"
          class="px-2 py-0.5 rounded text-[10px] font-bold tracking-wide whitespace-nowrap"
          :style="{
            color: FOCUS_META[activeFocusProfile.focus].colorVar,
            backgroundColor: `color-mix(in srgb, ${FOCUS_META[activeFocusProfile.focus].colorVar} 14%, transparent)`,
          }"
        >
          {{ FOCUS_META[activeFocusProfile.focus].short }}
        </span>
        <span
          class="px-2 py-0.5 rounded text-[10px] font-semibold tracking-wide whitespace-nowrap"
          :class="
            isBenchmark
              ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20'
              : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
          "
        >
          {{
            isBenchmark
              ? `Sample (${format(100, 0)})`
              : `c1RM: ${format(previewC1rm, 1)}`
          }}
        </span>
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
          class="text-text-light dark:text-text-dark opacity-60 transition-transform duration-150 shrink-0"
          :class="isOpen ? 'rotate-180' : ''"
        >
          <polyline points="6 9 12 15 18 9"></polyline>
        </svg>
      </div>
    </button>

    <div
      v-if="isOpen"
      class="px-4 pb-4 pt-2 flex flex-col gap-4 border-t border-border-light/60 dark:border-border-dark/60"
    >
      <div
        class="h-44 w-full bg-surface-light dark:bg-surface-dark p-2 rounded-lg border border-border-light/40 dark:border-border-dark/40"
      >
        <Line :data="chartData" :options="chartOptions" />
      </div>

      <div class="flex flex-col gap-2">
        <div
          v-for="s in forecast"
          :key="s.sessionNum"
          class="flex flex-col gap-1 p-2.5 rounded-lg bg-surface-light dark:bg-surface-dark border border-border-light/40 dark:border-border-dark/40"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-bold text-accent">
              Session {{ s.sessionNum }}
            </span>
            <span
              class="text-xs font-mono font-semibold text-text-h-light dark:text-text-h-dark"
            >
              {{ s.loadText }}
            </span>
          </div>
          <p class="text-xs font-mono text-text-h-light dark:text-text-h-dark">
            {{ s.setsDescription }}
          </p>
          <p
            class="text-[11px] text-text-light dark:text-text-dark opacity-70 italic"
          >
            {{ s.triggerText }}
          </p>
        </div>
      </div>
    </div>
  </div>
</template>
