import { describe, it, expect, beforeEach, vi } from "vitest";
import { ref, nextTick } from "vue";
import { mount } from "@vue/test-utils";
import type { WorkoutSummary } from "../../../analytics/summary";
import type { ProgressionProposal } from "../../../engine/evaluation";

// Node 22+ exposes a global `localStorage` without storage methods unless
// `--localstorage-file` is passed; stub it before component imports evaluate
// `useWeightUnit`'s module-level `readStored()`.
vi.hoisted(() => {
  let store: Record<string, string> = {};
  vi.stubGlobal("localStorage", {
    getItem: (key: string): string | null => store[key] ?? null,
    setItem: (key: string, value: string) => {
      store[key] = value;
    },
    removeItem: (key: string) => {
      delete store[key];
    },
    clear: () => {
      store = {};
    },
  });
});

import SummaryHero from "../SummaryHero.vue";
import WorkoutSummarySheet from "../WorkoutSummarySheet.vue";

const mockSummary = ref<WorkoutSummary | null>(null);
const mockProposals = ref<ProgressionProposal[]>([]);
const mockShowSummary = ref(false);
const mockConfirmProposals = vi.fn(async (_accepted: ProgressionProposal[]) => {
  mockSummary.value = null;
  mockProposals.value = [];
  mockShowSummary.value = false;
});
const mockCloseSummary = vi.fn(() => {
  mockSummary.value = null;
  mockProposals.value = [];
  mockShowSummary.value = false;
});

vi.mock("../../../composables/useActiveWorkout", () => ({
  useActiveWorkout: () => ({
    summary: mockSummary,
    proposals: mockProposals,
    showSummary: mockShowSummary,
    confirmProposals: mockConfirmProposals,
    closeSummary: mockCloseSummary,
  }),
}));

const sampleSummary = (
  overrides: Partial<WorkoutSummary> = {},
): WorkoutSummary => ({
  durationMs: 45 * 60 * 1000,
  sets: { completed: 8, planned: 10 },
  volumeLoad: 6400,
  adherence: {
    score: 80,
    completedPrescribedSets: 8,
    totalPrescribedSets: 10,
  },
  prs: [],
  ...overrides,
});

const allProposals: ProgressionProposal[] = [
  {
    exerciseId: "squat",
    exerciseName: "Squat",
    reason: "seed",
    currentC1rm: null,
    proposedC1rm: 120,
    delta: null,
    defaultAccepted: true,
  },
  {
    exerciseId: "bench",
    exerciseName: "Bench Press",
    reason: "progress",
    currentC1rm: 100,
    proposedC1rm: 102.5,
    delta: 2.5,
    defaultAccepted: true,
  },
  {
    exerciseId: "deadlift",
    exerciseName: "Deadlift",
    reason: "recalibrate",
    currentC1rm: 140,
    proposedC1rm: 154,
    delta: 14,
    defaultAccepted: true,
  },
  {
    exerciseId: "ohp",
    exerciseName: "Overhead Press",
    reason: "reset_recommended",
    currentC1rm: 60,
    proposedC1rm: 54,
    delta: -6,
    defaultAccepted: false,
  },
];

// Lightweight stub that renders AppBottomSheet's slots inline (no Teleport/rAF).
const AppBottomSheetStub = {
  props: ["open"],
  emits: ["update:open"],
  template: `
    <div data-testid="sheet">
      <slot name="title" />
      <slot />
      <slot name="footer" />
    </div>
  `,
};

describe("SummaryHero", () => {
  it("renders adherence gauge without any 'Why not 100%?' breakdown", () => {
    const wrapper = mount(SummaryHero, {
      props: { summary: sampleSummary() },
      global: { stubs: { InfoIcon: true } },
    });

    expect(wrapper.text()).toContain("80%");
    expect(wrapper.text()).toContain("8 / 10");
    expect(wrapper.text()).not.toContain("Why not 100%?");
  });

  it("omits the adherence gauge and planned denominator on ad-hoc workouts", () => {
    const wrapper = mount(SummaryHero, {
      props: {
        summary: sampleSummary({
          sets: { completed: 6, planned: 0 },
          adherence: null,
        }),
      },
      global: { stubs: { InfoIcon: true } },
    });

    expect(wrapper.text()).not.toContain("Adherence");
    expect(wrapper.text()).toContain("6");
    expect(wrapper.text()).not.toContain("6 / 0");
  });

  it("uses green at 90%, amber at 75–89%, and red below 75%", () => {
    const colorAt = (score: number) =>
      mount(SummaryHero, {
        props: {
          summary: sampleSummary({
            adherence: {
              score,
              completedPrescribedSets: score,
              totalPrescribedSets: 100,
            },
          }),
        },
        global: { stubs: { InfoIcon: true } },
      })
        .findComponent({ name: "CircularGauge" })
        .props("color");

    expect(colorAt(90)).toBe("#22c55e");
    expect(colorAt(89)).toBe("#f59e0b");
    expect(colorAt(75)).toBe("#f59e0b");
    expect(colorAt(74)).toBe("#ef4444");
  });
});

describe("WorkoutSummarySheet — c1RM proposal confirmation", () => {
  beforeEach(() => {
    localStorage.clear();
    mockSummary.value = sampleSummary();
    mockProposals.value = [...allProposals];
    mockShowSummary.value = true;
    mockConfirmProposals.mockClear();
    mockCloseSummary.mockClear();
  });

  const mountSheet = () =>
    mount(WorkoutSummarySheet, {
      global: {
        stubs: {
          AppBottomSheet: AppBottomSheetStub,
          InfoIcon: true,
        },
      },
    });

  it("defaults seed/progress/recalibrate ON and reset_recommended OFF with badges and deltas", () => {
    const wrapper = mountSheet();

    const switches = wrapper.findAll('[role="switch"]');
    expect(switches).toHaveLength(4);
    expect(switches[0].attributes("aria-checked")).toBe("true"); // seed
    expect(switches[1].attributes("aria-checked")).toBe("true"); // progress
    expect(switches[2].attributes("aria-checked")).toBe("true"); // recalibrate
    expect(switches[3].attributes("aria-checked")).toBe("false"); // reset_recommended

    const text = wrapper.text();
    expect(text).toContain("3 of 4 selected");
    expect(text).toContain("Calibrated");
    expect(text).toContain("Progressed");
    expect(text).toContain("Recalibrated");
    expect(text).toContain("Missed Target — Reset?");
    expect(text).toContain("+2.5 kg");
    expect(text).toContain("−6 kg");
    expect(wrapper.find("button.bg-accent").text()).toBe("Save & Done");
  });

  it("commits only the accepted proposals via confirmProposals on Save & Done", async () => {
    const wrapper = mountSheet();
    const switches = wrapper.findAll('[role="switch"]');

    // Skip Bench Press (progress) and opt IN to Overhead Press (reset_recommended)
    await switches[1].trigger("click");
    await switches[3].trigger("click");

    expect(switches[1].attributes("aria-checked")).toBe("false");
    expect(switches[3].attributes("aria-checked")).toBe("true");

    await wrapper.find("button.bg-accent").trigger("click");

    expect(mockConfirmProposals).toHaveBeenCalledTimes(1);
    const committed = mockConfirmProposals.mock.calls[0][0];
    expect(committed.map((p) => p.exerciseId)).toEqual([
      "squat",
      "deadlift",
      "ohp",
    ]);
  });

  it("commits an empty list (c1RM untouched) when all proposals are skipped", async () => {
    const wrapper = mountSheet();
    const switches = wrapper.findAll('[role="switch"]');

    // Turn off the 3 default-ON proposals
    await switches[0].trigger("click");
    await switches[1].trigger("click");
    await switches[2].trigger("click");

    expect(wrapper.text()).toContain("0 of 4 selected");
    expect(wrapper.find("button.bg-accent").text()).toBe("Done");

    await wrapper.find("button.bg-accent").trigger("click");

    expect(mockConfirmProposals).toHaveBeenCalledTimes(1);
    expect(mockConfirmProposals).toHaveBeenCalledWith([]);
  });

  it("leaves c1RM untouched when dismissed without confirming", async () => {
    mountSheet();

    // Simulate backdrop click / drag-down / ESC closing the sheet
    mockShowSummary.value = false;
    await nextTick();

    expect(mockConfirmProposals).not.toHaveBeenCalled();
    expect(mockCloseSummary).toHaveBeenCalledTimes(1);
  });
});
