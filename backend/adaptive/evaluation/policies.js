/**
 * policies.js — Policies compared by the offline adaptation evaluation.
 *
 * Each factory returns a per-user policy:
 *   choose({ episode, state, reasoning, plan, allowed }) → InterventionId
 *   learn({ episode, reasoning, arm, outcome })   (only when feedback is given)
 *
 * `current` is the production ranker fed Role 4-shaped outcomes. `previous` is
 * a frozen copy of what it replaced. The two reference learners (`greedy`,
 * `thompson`) are evaluation-only.
 */

import {
  generateEffectivenessSignals,
  toStrategyEffectiveness,
} from "@/adaptive/reflection/reflectionEngine";
import { mapSubjectiveOutcomeToRating } from "@/adaptive/reflection/outcomeRatings";
import { rankAnxietyCandidates } from "@/components/anxiety/planning/anxietyRanker";
import { ANXIETY_MODULE_ID, INTERVENTION_TYPE } from "@/components/anxiety/adaptation/anxietyLearnedFit";
import { createRng, sampleBeta, seedFrom } from "./rng.js";

/** Fixed before any results were seen; see the sensitivity table. */
export const BANDIT_DEFAULTS = Object.freeze({ priorStrength: 4, discount: 0.95 });

const noLearning = () => {};

export function randomPolicy(user) {
  const rng = createRng(seedFrom("random-policy", user.id));
  return { choose: ({ allowed }) => allowed[Math.floor(rng() * allowed.length)], learn: noLearning };
}

export function fixedPolicy() {
  return { choose: ({ plan }) => plan.recommendedIntervention.id, learn: noLearning };
}

export function oraclePolicy() {
  return {
    choose: ({ episode, allowed }) =>
      allowed.reduce((best, arm) => (episode.response[arm] > episode.response[best] ? arm : best)),
    learn: noLearning,
  };
}

/** Role 4-shaped outcome, as AdaptiveAnxietyEngine.jsx records it. */
function toOutcome(user, { episode, reasoning, arm, outcome }) {
  return {
    userId: user.id,
    moduleId: ANXIETY_MODULE_ID,
    interventionType: INTERVENTION_TYPE[arm],
    status: "completed",
    completed: true,
    rating: mapSubjectiveOutcomeToRating(outcome),
    metrics: { patternType: reasoning.pattern },
    createdAt: new Date(episode.now).toISOString(),
  };
}

/** The production ranker, learning from the user's own outcomes. */
export function currentPolicy(user, learning) {
  const outcomes = [];
  return {
    choose: ({ state, reasoning }) =>
      rankAnxietyCandidates({ state, reasoningResult: reasoning, outcomes, learning })
        .recommendedIntervention.id,
    learn: (step) => outcomes.push(toOutcome(user, step)),
  };
}

/**
 * Frozen copy of the learning the app shipped before this evaluation: scores
 * pooled over all situations, one learned signal at a time picked by a fixed
 * order, and fixed score changes that "Monitor Only" could overtake. Kept so
 * the before/after comparison stays runnable; verified to reproduce the
 * original run through decide() exactly.
 */
const PREVIOUS_PREFER_ORDER = ["guided_breathing", "grounding_exercise", "cognitive_reframe", "micro_action"];
const PREVIOUS_DEPRIORITIZE_ORDER = ["cognitive_reframe", "grounding_exercise", "guided_breathing", "micro_action"];

export function previousPolicy(user) {
  const outcomes = [];
  return {
    choose({ episode, plan }) {
      const scores = toStrategyEffectiveness(
        generateEffectivenessSignals({ userId: user.id, outcomes }, { now: episode.now }),
      );
      const scoreOf = (type) => scores[`${ANXIETY_MODULE_ID}:${type}`];
      const preferred = PREVIOUS_PREFER_ORDER.find((type) => scoreOf(type) >= 0.6);
      const deprioritized = preferred
        ? undefined
        : PREVIOUS_DEPRIORITIZE_ORDER.find((type) => scoreOf(type) <= 0.4);
      const adjusted = (c) => {
        const type = INTERVENTION_TYPE[c.id];
        if (type && type === preferred) return Math.min(1, c.fit + 0.25);
        if (type && type === deprioritized) return Math.max(0.01, c.fit - 0.3);
        return c.fit;
      };
      return plan.allCandidates
        .map((c) => ({ id: c.id, score: Number(adjusted(c).toFixed(2)) }))
        .sort((a, b) => b.score - a.score)[0].id;
    },
    learn: (step) => outcomes.push(toOutcome(user, step)),
  };
}

/**
 * Beta–Bernoulli model per (inferred pattern, intervention). The prior mean
 * comes from the app's own situational fit, so day one looks like the rules.
 * Old feedback is discounted so the model can follow changing preferences.
 * "Same" counts as not better.
 */
function contextualModel({ priorStrength, discount }) {
  const evidence = new Map();
  const keyOf = (pattern, arm) => `${pattern}|${arm}`;
  return {
    candidates({ plan, reasoning, allowed }) {
      return plan.allCandidates
        .filter((c) => allowed.includes(c.id))
        .map((c) => {
          const seen = evidence.get(keyOf(reasoning.pattern, c.id)) ?? { better: 0, notBetter: 0 };
          const priorMean = 0.3 + 0.35 * c.rawFit;
          return {
            arm: c.id,
            alpha: priorMean * priorStrength + seen.better,
            beta: (1 - priorMean) * priorStrength + seen.notBetter,
          };
        });
    },
    learn({ reasoning, arm, outcome }) {
      for (const [key, seen] of evidence) {
        if (!key.startsWith(`${reasoning.pattern}|`)) continue;
        seen.better *= discount;
        seen.notBetter *= discount;
      }
      const key = keyOf(reasoning.pattern, arm);
      const seen = evidence.get(key) ?? { better: 0, notBetter: 0 };
      if (outcome === "better") seen.better += 1;
      else seen.notBetter += 1;
      evidence.set(key, seen);
    },
  };
}

function banditPolicy(scoreCandidate, options) {
  const model = contextualModel({ ...BANDIT_DEFAULTS, ...options });
  return {
    choose(input) {
      let best = null;
      for (const candidate of model.candidates(input)) {
        const score = scoreCandidate(candidate);
        if (best === null || score > best.score) best = { arm: candidate.arm, score };
      }
      return best.arm;
    },
    learn: model.learn,
  };
}

/** Same model, always picks the best estimate: learning without exploration. */
export function greedyPolicy(_user, options) {
  return banditPolicy(({ alpha, beta }) => alpha / (alpha + beta), options);
}

/** Thompson sampling: explores in proportion to how uncertain it still is. */
export function thompsonPolicy(user, options) {
  const rng = createRng(seedFrom("thompson-policy", user.id));
  return banditPolicy(({ alpha, beta }) => sampleBeta(alpha, beta, rng), options);
}

export const POLICIES = {
  random: { label: "Random", create: randomPolicy },
  fixed: { label: "Fixed rules (no learning)", create: fixedPolicy },
  previous: { label: "Previous engine", create: previousPolicy },
  current: { label: "Current engine", create: currentPolicy },
  greedy: { label: "Per-pattern learning, no exploration", create: greedyPolicy },
  thompson: { label: "Contextual bandit (Thompson)", create: thompsonPolicy },
  oracle: { label: "Best possible (knows the truth)", create: oraclePolicy },
};
