import { describe, expect, it } from "vitest";
import { InterventionId } from "@/components/anxiety/domain/anxietyTypes";
import { createRng, sampleBeta } from "../rng.js";
import { ARMS, CONTEXTS, createUser, realizeOutcome } from "../simulatedUsers.js";
import { POLICIES, currentPolicy, previousPolicy } from "../policies.js";
import { DEFAULT_CONFIG, isPoor, pairedDifference, runPolicy, runUser, summarize } from "../evaluate.js";

const config = { ...DEFAULT_CONFIG, users: 12, episodes: 30 };
const success = (scenario, id, cfg = config) =>
  summarize(runPolicy(scenario, POLICIES[id].create, cfg)).success;

describe("sampling", () => {
  it("draws Beta samples with the right mean", () => {
    const rng = createRng(1);
    for (const [a, b] of [[2, 6], [0.5, 0.5], [12, 4]]) {
      let sum = 0;
      for (let i = 0; i < 20000; i += 1) sum += sampleBeta(a, b, rng);
      expect(sum / 20000).toBeCloseTo(a / (a + b), 1);
    }
  });
});

describe("simulated users", () => {
  it("replays identical users for the same seed and different ones otherwise", () => {
    const args = { ...config, scenario: "individual", index: 3 };
    expect(createUser(args)).toEqual(createUser(args));
    expect(createUser(args)).not.toEqual(createUser({ ...args, seed: 1 }));
  });

  it("changes preferences halfway only in the drift scenario", () => {
    const tableAt = (scenario, half) => {
      const { episodes } = createUser({ ...config, episodes: 60, scenario, index: 0 });
      const part = half === 0 ? episodes.slice(0, 30) : episodes.slice(30);
      return part.find((e) => e.contextId === "worry").response;
    };
    expect(tableAt("individual", 0)).toEqual(tableAt("individual", 1));
    expect(tableAt("drift", 0)).not.toEqual(tableAt("drift", 1));
  });

  it("maps draws to the app's better / same / worse outcomes", () => {
    const episode = { response: { x: 0.5 }, outcomeDraw: 0.4, worseDraw: 0.2 };
    expect(realizeOutcome(episode, "x", 0.35)).toBe("better");
    expect(realizeOutcome({ ...episode, outcomeDraw: 0.6 }, "x", 0.35)).toBe("worse");
    expect(realizeOutcome({ ...episode, outcomeDraw: 0.6, worseDraw: 0.9 }, "x", 0.35)).toBe("same");
  });
});

describe("policies", () => {
  it("is reproducible for every policy", () => {
    for (const policy of Object.values(POLICIES)) {
      const small = { ...config, users: 2 };
      expect(runPolicy("individual", policy.create, small)).toEqual(
        runPolicy("individual", policy.create, small),
      );
    }
  });

  it("fixed rules pick the designed intervention in every context", () => {
    for (const step of runPolicy("individual", POLICIES.fixed.create, config).flat()) {
      expect(step.arm).toBe(CONTEXTS.find((c) => c.id === step.contextId).designed);
    }
  });

  it("no policy beats the best possible choice", () => {
    const best = success("individual", "oracle");
    for (const id of Object.keys(POLICIES)) {
      expect(success("individual", id)).toBeLessThanOrEqual(best + 1e-9);
    }
  });

  it("both learners find an option the rules never pick", () => {
    const longer = { ...config, episodes: 60 };
    const fixed = success("hidden_best", "fixed", longer);
    expect(success("hidden_best", "greedy", longer)).toBeGreaterThan(fixed + 0.2);
    expect(success("hidden_best", "thompson", longer)).toBeGreaterThan(fixed + 0.2);
  });
});

describe("previous and current engine", () => {
  const userWith = (response) => {
    const user = createUser({ ...config, scenario: "rules_fit", index: 0 });
    return { ...user, episodes: user.episodes.map((e) => ({ ...e, response, givesFeedback: true })) };
  };
  const worst = { ...config, worseShare: 1 };
  const grounding = InterventionId.PHYSIOLOGICAL_GROUNDING;

  it("current usually finds grounding when only grounding works; previous rarely did", () => {
    const lateGroundingShare = (create) => {
      const late = runPolicy("hidden_best", create, { ...config, users: 40, episodes: 60 })
        .flatMap((run) => run.slice(-20));
      return late.filter((s) => s.arm === grounding).length / late.length;
    };
    expect(lateGroundingShare(previousPolicy)).toBeLessThan(0.15);
    expect(lateGroundingShare(currentPolicy)).toBeGreaterThan(0.5);
  });

  it("current keeps suggesting when nothing helps; previous went silent", () => {
    const user = userWith(Object.fromEntries(ARMS.map((arm) => [arm, 0])));
    const episodes = user.episodes.filter((e) => e.contextId === "avoidance");
    const run = (create) => runUser({ ...user, episodes }, create, worst);
    expect(run(previousPolicy).slice(3).every((s) => s.silent)).toBe(true);
    expect(run(currentPolicy).some((s) => s.silent)).toBe(false);
  });
});

describe("isPoor", () => {
  it("counts a gap of exactly 20 points despite floating point", () => {
    expect(isPoor(0.6, 0.4)).toBe(true);
    expect(isPoor(0.6, 0.41)).toBe(false);
  });
});

describe("pairedDifference", () => {
  it("is zero for identical runs and brackets the mean otherwise", () => {
    const a = runPolicy("individual", POLICIES.oracle.create, config);
    const b = runPolicy("individual", POLICIES.random.create, config);
    expect(pairedDifference(a, a, 1)).toEqual({ mean: 0, low: 0, high: 0 });
    const diff = pairedDifference(a, b, 1);
    expect(diff.low).toBeLessThanOrEqual(diff.mean);
    expect(diff.high).toBeGreaterThanOrEqual(diff.mean);
    expect(diff.low).toBeGreaterThan(0);
  });
});
