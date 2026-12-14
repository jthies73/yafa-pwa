<script setup lang="ts">
import type { RpeMatrix } from "../db/types";

const props = defineProps<{
  modelValue: RpeMatrix;
}>();

const RPE_COLS = [10, 9.5, 9, 8.5, 8, 7.5, 7, 6.5, 6];
const REP_ROWS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];

const pct = (v: number | undefined) =>
  v == null ? "" : String(Math.round(v * 1000) / 10);

const tint = (reps: number, rpe: number) => {
  const v = props.modelValue[reps]?.[rpe];
  if (v == null) return "";

  // Gradient: 100% (1.0) -> Red (239, 68, 68), 78% (0.78) -> Yellow (245, 158, 11), 50% (0.50) -> Yafa Green (31, 199, 185)
  let r = 31,
    g = 199,
    b = 185;
  const clamped = Math.max(0.5, Math.min(1.0, v));

  if (clamped >= 0.78) {
    const t = (clamped - 0.78) / (1.0 - 0.78);
    r = Math.round(245 + t * (239 - 245));
    g = Math.round(158 + t * (68 - 158));
    b = Math.round(11 + t * (68 - 11));
  } else {
    const t = (clamped - 0.5) / (0.78 - 0.5);
    r = Math.round(31 + t * (245 - 31));
    g = Math.round(199 + t * (158 - 199));
    b = Math.round(185 + t * (11 - 185));
  }

  return `background-color: rgba(${r}, ${g}, ${b}, 0.25)`;
};
</script>

<template>
  <div
    class="overflow-hidden rounded-lg border border-border-light dark:border-border-dark"
  >
    <div class="overflow-x-auto">
      <table
        class="w-full border-separate border-spacing-0 text-xs font-mono tabular-nums"
      >
        <thead>
          <tr
            class="divide-x divide-border-light dark:divide-border-dark bg-black/[0.04] dark:bg-white/[0.04]"
          >
            <!-- Corner cell: opaque so scrolling row labels don't bleed through -->
            <th
              class="sticky left-0 z-10 h-8 px-3 text-left font-semibold lowercase tracking-wide text-text-h-light dark:text-text-h-dark bg-surface-light dark:bg-surface-dark"
            >
              rep
            </th>
            <th
              v-for="rpe in RPE_COLS"
              :key="rpe"
              class="h-8 min-w-[2.75rem] px-1 text-center font-bold text-accent border-b border-border-light dark:border-border-dark"
            >
              {{ rpe }}
            </th>
          </tr>
        </thead>
        <tbody class="divide-y divide-border-light dark:divide-border-dark">
          <tr
            v-for="reps in REP_ROWS"
            :key="reps"
            class="divide-x divide-border-light dark:divide-border-dark"
          >
            <!-- Row label: opaque so data cells don't bleed through when scrolling -->
            <th
              class="sticky left-0 z-10 h-8 px-3 text-left font-bold text-text-light dark:text-text-dark bg-surface-light dark:bg-surface-dark"
            >
              {{ reps }}
            </th>
            <td
              v-for="rpe in RPE_COLS"
              :key="rpe"
              class="h-8 p-0"
              :style="tint(reps, rpe)"
            >
              <span
                class="flex h-full w-full items-center justify-center text-text-light dark:text-text-dark"
              >
                {{ pct(modelValue[reps]?.[rpe]) || "—" }}
              </span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
