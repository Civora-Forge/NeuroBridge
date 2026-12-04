/**
 * simulatedUsers.js — Synthetic users for the offline adaptation evaluation.
 *
 * Every number here is an ASSUMPTION, not clinical data. A user is a hidden
 * table P(feels better | context, intervention) = population base + personal
 * deviation. The table deliberately does not reuse the ranker's `evaluateFit`
 * scores, so no policy is graded against its own formula.
 */

import {
  scenario1_physiologicalSnapshot,
  scenario2_cognitiveSnapshot,
  scenario3_avoidanceSnapshot,
} from "@/components/anxiety/demo/demoContextSnapshots";
import { InterventionId } from "@/components/anxiety/domain/anxietyTypes";
import { createRng, sampleNormal, seedFrom } from "./rng.js";

export const ARMS = [
  InterventionId.PHYSIOLOGICAL_BREATHING,
  InterventionId.PHYSIOLOGICAL_GROUNDING,
  InterventionId.COGNITIVE_REFRAME,
  InterventionId.BEHAVIORAL_MICRO_ACTION,
];

/**
 * `designed` is the intervention the app's rules are designed to pick.
 *
 * Mixed signals (GENERAL_ANXIETY) are left out on purpose: without a
 * self-reported severity the live ranker answers "Monitor Only" there, so no
 * intervention is suggested and there is nothing to score.
 */
export const CONTEXTS = [
  { id: "physical", snapshot: scenario1_physiologicalSnapshot, designed: ARMS[0] },
  { id: "worry", snapshot: scenario2_cognitiveSnapshot, designed: ARMS[2] },
  { id: "avoidance", snapshot: scenario3_avoidanceSnapshot, designed: ARMS[3] },
];

export const BASE_DESIGNED = 0.6;
export const BASE_OTHER = 0.4;

/**
 * spread: standard deviation of personal deviations from the population base.
 * drift:  redraw all personal deviations halfway through.
 */
export const SCENARIOS = {
  rules_fit: {
    label: "Rules already right",
    description: "Everyone responds best to the intervention the rules pick (control case).",
    spread: 0,
    drift: false,
  },
  individual: {
    label: "Individual differences",
    description: "People differ in what helps them; preferences are stable.",
    spread: 0.2,
    drift: false,
  },
  drift: {
    label: "Preferences change",
    description: "People differ, and what helps them is redrawn halfway through.",
    spread: 0.2,
    drift: true,
  },
  hidden_best: {
    label: "Stress check: only grounding helps",
    description:
      "Grounding helps 90% of the time and everything else 10%. Extreme on purpose; added after the first probe run to test whether a policy can ever find an option the rules never pick.",
    table: { best: ARMS[1], bestP: 0.9, otherP: 0.1 },
  },
};

const clampP = (p) => Math.min(0.95, Math.max(0.05, p));

function drawResponseTable({ spread, table: forced }, rng) {
  const table = {};
  if (forced) {
    for (const context of CONTEXTS) {
      table[context.id] = Object.fromEntries(
        ARMS.map((arm) => [arm, arm === forced.best ? forced.bestP : forced.otherP]),
      );
    }
    return table;
  }
  for (const context of CONTEXTS) {
    table[context.id] = {};
    for (const arm of ARMS) {
      const base = arm === context.designed ? BASE_DESIGNED : BASE_OTHER;
      table[context.id][arm] = clampP(base + spread * sampleNormal(rng));
    }
  }
  return table;
}

function jitterSnapshot(snapshot, rng, timestamp) {
  const behavior = { ...snapshot.behavior };
  for (const key of ["taskSwitchFrequency", "typingPauseDuration", "correctionRate", "idleDuration"]) {
    behavior[key] *= 0.95 + 0.1 * rng();
  }
  return { ...snapshot, behavior, timestamp: new Date(timestamp).toISOString() };
}

export const START_TIME = Date.UTC(2026, 0, 1);
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Build one user's full episode list up front. All policies replay the same
 * episodes and the same outcome noise (common random numbers).
 */
export function createUser({ scenario, seed, index, episodes, feedbackRate }) {
  const cfg = SCENARIOS[scenario];
  const rng = createRng(seedFrom("user", scenario, seed, index));
  const before = drawResponseTable(cfg, rng);
  const after = cfg.drift ? drawResponseTable(cfg, rng) : before;
  const changeAt = Math.floor(episodes / 2);

  return {
    id: `sim-${scenario}-${seed}-${index}`,
    episodes: Array.from({ length: episodes }, (_, t) => {
      const context = CONTEXTS[Math.floor(rng() * CONTEXTS.length)];
      const now = START_TIME + t * DAY_MS;
      return {
        t,
        now,
        contextId: context.id,
        snapshot: jitterSnapshot(context.snapshot, rng, now),
        response: (t < changeAt ? before : after)[context.id],
        outcomeDraw: rng(),
        worseDraw: rng(),
        givesFeedback: rng() < feedbackRate,
      };
    }),
  };
}

/** Realize the 1-tap outcome the app would collect. */
export function realizeOutcome(episode, arm, worseShare) {
  if (episode.outcomeDraw < episode.response[arm]) return "better";
  return episode.worseDraw < worseShare ? "worse" : "same";
}
