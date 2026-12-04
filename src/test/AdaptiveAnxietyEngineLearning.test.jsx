import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { configureAdaptiveFlags, resetAdaptiveFlags } from "@backend/adaptive/engine/featureFlags";
import { scenario3_avoidanceSnapshot } from "@/components/anxiety/demo/demoContextSnapshots";
import { AnxietyPatternType } from "@/components/anxiety/domain/anxietyTypes";
import { saveInterventionOutcome } from "@/support/persistence/role4Store";
import { ROLE4_SCHEMA_VERSION } from "@/support/schemas/storageKeys";
import AdaptiveAnxietyEngine from "@/components/anxiety/AdaptiveAnxietyEngine";

const USER_ID = "learning-user";
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ user: { id: "learning-user" } }) }));
vi.mock("@/context/ContextProvider", () => ({
  useContextStateOptional: () => ({ context: scenario3_avoidanceSnapshot }),
}));

function saveBadMicroActions(count) {
  for (let i = 0; i < count; i += 1) {
    const at = new Date(Date.UTC(2026, 0, i + 1)).toISOString();
    saveInterventionOutcome(USER_ID, {
      schemaVersion: ROLE4_SCHEMA_VERSION,
      id: `bad-${i}`,
      userId: USER_ID,
      interventionId: `anxiety-micro-${i}`,
      moduleId: "anxiety.hub",
      interventionType: "micro_action",
      category: "emotional",
      status: "completed",
      source: "user_report",
      privacy: "private",
      completed: true,
      rating: 1,
      metrics: { patternType: AnxietyPatternType.AVOIDANCE_DRIVEN },
      createdAt: at,
      updatedAt: at,
    });
  }
}

describe("AdaptiveAnxietyEngine learns from stored outcomes", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    cleanup();
    resetAdaptiveFlags();
  });

  it("suggests the micro-action with no history", async () => {
    configureAdaptiveFlags({ runtime: true, reflection: true });
    render(<AdaptiveAnxietyEngine />);
    expect(await screen.findByRole("button", { name: /Start Avoidance Micro-Action/ })).toBeTruthy();
  });

  it("offers something else, not silence, after repeated bad ratings", async () => {
    configureAdaptiveFlags({ runtime: true, reflection: true });
    saveBadMicroActions(10);
    render(<AdaptiveAnxietyEngine />);
    expect(await screen.findByRole("button", { name: /Start (Paced|5-4-3-2-1|Cognitive)/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Start Avoidance Micro-Action/ })).toBeNull();
  });

  it("ignores history while reflection is turned off", async () => {
    configureAdaptiveFlags({ runtime: true, reflection: false });
    saveBadMicroActions(10);
    render(<AdaptiveAnxietyEngine />);
    expect(await screen.findByRole("button", { name: /Start Avoidance Micro-Action/ })).toBeTruthy();
  });
});
