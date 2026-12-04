/**
 * anxietyLearnedFit.js — What has helped THIS user in THIS situation
 *
 * Turns Role 4 outcomes into a per-situation estimate of how likely each
 * intervention is to help. The estimate starts at the situational fit and
 * moves toward the user's own ratings as they accumulate, so a few ratings
 * shift it a little and many shift it a lot. Deterministic; never explores.
 *
 * Evidence is correlational: it orders suggestions and claims nothing about
 * clinical effect.
 */

import { InterventionId } from "../domain/anxietyTypes";

export const ANXIETY_MODULE_ID = "anxiety.hub";

/** Role 4 `interventionType` ↔ feature-local InterventionId. */
export const INTERVENTION_TYPE = Object.freeze({
  [InterventionId.PHYSIOLOGICAL_BREATHING]: "guided_breathing",
  [InterventionId.PHYSIOLOGICAL_GROUNDING]: "grounding_exercise",
  [InterventionId.COGNITIVE_REFRAME]: "cognitive_reframe",
  [InterventionId.BEHAVIORAL_MICRO_ACTION]: "micro_action",
});

/**
 * priorStrength: how many ratings the situational fit is worth.
 * switchMargin:  how much better another option must look before it replaces
 *                the situational choice.
 * discount:      weight multiplier per newer rating in the same situation.
 * Chosen with the offline evaluation (docs/adaptive-evaluation).
 */
export const LEARNED_FIT_DEFAULTS = Object.freeze({
  priorStrength: 4,
  switchMargin: 0.15,
  discount: 1,
});

/** Situational fit (0..1) → prior chance of helping, and its slope. */
const PRIOR_BASE = 0.3;
export const PRIOR_SLOPE = 0.35;
export const priorFromFit = (fit) => PRIOR_BASE + PRIOR_SLOPE * fit;

/** true = helped, false = did not, null = the record does not say. */
function helped(outcome) {
  if (Number.isFinite(outcome.rating)) return outcome.rating >= 4;
  if (outcome.completed === false || outcome.status === "abandoned") return false;
  return null;
}

/**
 * Summarize this user's ratings for one anxiety pattern.
 *
 * @param {object[]} outcomes Role 4 InterventionOutcome records of one user
 * @param {string} pattern AnxietyPatternType the suggestion is for
 * @param {object} [options] Overrides for LEARNED_FIT_DEFAULTS
 * @returns {Record<string, { helped: number, total: number }>} by InterventionId
 */
export function learnFromOutcomes(outcomes, pattern, options = {}) {
  const { discount } = { ...LEARNED_FIT_DEFAULTS, ...options };
  const relevant = (Array.isArray(outcomes) ? outcomes : [])
    .filter((o) => o?.moduleId === ANXIETY_MODULE_ID && o.metrics?.patternType === pattern)
    .map((o) => ({
      id: Object.keys(INTERVENTION_TYPE).find((id) => INTERVENTION_TYPE[id] === o.interventionType),
      helped: helped(o),
      at: new Date(o.createdAt).getTime() || 0,
    }))
    .filter((o) => o.id && o.helped !== null)
    .sort((a, b) => b.at - a.at);

  const evidence = {};
  relevant.forEach((o, age) => {
    const weight = discount ** age;
    if (!evidence[o.id]) evidence[o.id] = { helped: 0, total: 0 };
    evidence[o.id].total += weight;
    if (o.helped) evidence[o.id].helped += weight;
  });
  return evidence;
}

/** Blend the situational prior with the user's ratings. */
export function estimateHelpfulness(fit, seen, priorStrength) {
  const prior = priorFromFit(fit);
  if (!seen) return prior;
  return (prior * priorStrength + seen.helped) / (priorStrength + seen.total);
}
