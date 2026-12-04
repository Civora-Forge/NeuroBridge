/**
 * anxietyRanker.js — Engine-driven candidate ranking for the Adaptive Anxiety Engine
 *
 * Replaces the retired feature-local planner (`planInterventions`). Ranking is
 * deterministic and explainable:
 *
 *   1. Situational fit: each candidate scores against the current AnxietyState
 *      and inferred Pattern via its own `evaluateFit(...)`.
 *   2. Learned fit: the user's own Role 4 outcomes for the SAME pattern move
 *      each candidate's estimate up or down (see anxietyLearnedFit.js).
 *
 * Boundaries on learning:
 *   - Monitor Only is decided by the situation alone. Poor ratings reorder the
 *     interventions; they can never silence the app, because silence would
 *     also stop the feedback needed to recover.
 *   - Contraindicated candidates are never promoted by good ratings.
 *   - Without ratings for this pattern, ranking is purely situational.
 *
 * Ownership: Support & Learning Engineer
 */

import { ANXIETY_CANDIDATES } from "./anxietyCandidates";
import { InterventionId, AnxietyPatternType } from "../domain/anxietyTypes";
import {
  LEARNED_FIT_DEFAULTS,
  PRIOR_SLOPE,
  estimateHelpfulness,
  learnFromOutcomes,
  priorFromFit,
} from "../adaptation/anxietyLearnedFit";

/**
 * `evaluateFit` pushes contraindicated candidates (e.g. reframing at extreme
 * arousal) to a 0.05 floor; anything this low is off limits to learning.
 */
export const CONTRAINDICATED_FIT = 0.1;

const NOTE_HELPED =
  "Adapted from your history: this strategy has helped you before in similar moments, so it is prioritized now.";
const NOTE_LESS_EFFECTIVE =
  "Adapted from your history: this strategy has been less effective for you in similar moments, so it is de-emphasized.";
const NOTE_ALTERNATIVE =
  "Adapted from your history: the usual suggestion has helped less in similar moments, so here is another option.";

const clamp01 = (value) => Math.min(1, Math.max(0, value));

function fitExplanation(interventionId, pattern) {
  switch (interventionId) {
    case InterventionId.NO_INTERVENTION:
      return pattern === AnxietyPatternType.STABLE_BASELINE
        ? "Distress is at baseline and stable. Continued monitoring is recommended without active intervention."
        : "Distress is manageable without active intervention.";
    case InterventionId.PHYSIOLOGICAL_BREATHING:
      return pattern === AnxietyPatternType.PHYSIOLOGICAL_ESCALATION
        ? "Rhythmic respiration directly targets elevated autonomic nervous system arousal."
        : "Paced breathing offers gentle nervous system regulation.";
    case InterventionId.PHYSIOLOGICAL_GROUNDING:
      return pattern === AnxietyPatternType.SENSORY_OVERWHELM
        ? "Sensory checklist re-anchors attention to immediate physical surroundings away from sensory overwhelm."
        : "Multi-sensory orienting helps interrupt rising distress.";
    case InterventionId.COGNITIVE_REFRAME:
      return pattern === AnxietyPatternType.COGNITIVE_WORRY_LOOP
        ? "Cognitive restructuring addresses repetitive worry loops and catastrophic assumptions."
        : "Reframing supports balanced reflection when distress is primarily cognitive.";
    case InterventionId.BEHAVIORAL_MICRO_ACTION:
      return pattern === AnxietyPatternType.AVOIDANCE_DRIVEN
        ? "Deconstructing the immediate task into a 2-minute micro-action overcomes procrastination paralysis."
        : "Structured micro-action builds momentum for task engagement.";
    default:
      return "";
  }
}

/**
 * Reorder situationally ranked candidates by what has helped this user in this
 * pattern. Returns the input unchanged when there is nothing to learn from.
 */
function applyLearnedFit(situational, pattern, outcomes, options) {
  const { priorStrength, switchMargin } = options;
  const evidence = learnFromOutcomes(outcomes, pattern, options);
  const usual = situational[0];
  if (usual.id === InterventionId.NO_INTERVENTION || Object.keys(evidence).length === 0) {
    return situational;
  }

  const learnable = (c) =>
    c.id !== InterventionId.NO_INTERVENTION && c.rawFit > CONTRAINDICATED_FIT;
  const estimated = situational.filter(learnable).map((c) => {
    const estimate = estimateHelpfulness(c.fit, evidence[c.id], priorStrength);
    const shift = estimate - priorFromFit(c.fit);
    return {
      ...c,
      estimate,
      score: Number(Math.max(0.01, clamp01(c.fit + shift / PRIOR_SLOPE)).toFixed(2)),
      personalizationNote: shift > 0 ? NOTE_HELPED : shift < 0 ? NOTE_LESS_EFFECTIVE : null,
    };
  });
  const rankValue = (c) => c.estimate + (c.id === usual.id ? switchMargin : 0);
  estimated.sort((a, b) => rankValue(b) - rankValue(a));

  const [top, ...others] = estimated;
  const first =
    top.id !== usual.id && top.personalizationNote !== NOTE_HELPED
      ? { ...top, personalizationNote: NOTE_ALTERNATIVE }
      : top;
  return [first, ...others, ...situational.filter((c) => !learnable(c))];
}

/**
 * Rank anxiety intervention candidates for the current state/pattern.
 *
 * @param {object} options
 * @param {object} [options.state] Current AnxietyState from deriveAnxietyState.
 * @param {object} [options.reasoningResult] Output from reasonAnxietyPattern.
 * @param {object[]} [options.outcomes] The user's Role 4 InterventionOutcome
 *   records. Only those recorded for the current pattern are used.
 * @param {object} [options.learning] Overrides for LEARNED_FIT_DEFAULTS
 *   (offline evaluation only).
 * @returns {object} PlanResult with recommendedIntervention / allCandidates /
 *   isMonitorOnly / fitReason / personalizationNote / pattern / urgency /
 *   rationale.
 */
export function rankAnxietyCandidates({
  state = {},
  reasoningResult = {},
  outcomes = [],
  learning = {},
} = {}) {
  const pattern = reasoningResult?.pattern || AnxietyPatternType.GENERAL_ANXIETY;

  const situational = ANXIETY_CANDIDATES.map((candidate) => {
    const fit = candidate.evaluateFit(state, pattern);
    return {
      ...candidate,
      fit,
      score: Number(fit.toFixed(2)),
      rawFit: Number(clamp01(fit).toFixed(2)),
      personalizationNote: null,
      fitExplanation: fitExplanation(candidate.id, pattern),
    };
  }).sort((a, b) => b.score - a.score);

  const ranked = applyLearnedFit(situational, pattern, outcomes, {
    ...LEARNED_FIT_DEFAULTS,
    ...learning,
  });
  const topCandidate = ranked[0];

  return {
    recommendedIntervention: topCandidate,
    allCandidates: ranked,
    isMonitorOnly: topCandidate.id === InterventionId.NO_INTERVENTION,
    fitReason: topCandidate.fitExplanation,
    personalizationNote: topCandidate.personalizationNote,
    pattern,
    urgency: reasoningResult?.urgency || "low",
    rationale: reasoningResult?.rationale || "",
  };
}
