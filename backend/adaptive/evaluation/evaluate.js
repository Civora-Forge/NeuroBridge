/**
 * evaluate.js — Replays simulated users through each policy and scores it.
 *
 * Scores use the hidden probability of the chosen intervention rather than
 * the sampled outcome, which removes outcome noise from the comparison.
 */

import { deriveAnxietyState } from "@/components/anxiety/domain/anxietyStateEngine";
import { reasonAnxietyPattern } from "@/components/anxiety/domain/anxietyReasoner";
import { CONTRAINDICATED_FIT, rankAnxietyCandidates } from "@/components/anxiety/planning/anxietyRanker";
import { ARMS, BASE_OTHER, createUser, realizeOutcome } from "./simulatedUsers.js";
import { InterventionId } from "@/components/anxiety/domain/anxietyTypes";
import { createRng, seedFrom } from "./rng.js";

export const DEFAULT_CONFIG = Object.freeze({
  users: 500,
  episodes: 60,
  feedbackRate: 0.7,
  worseShare: 0.35,
  seed: 4242,
});

/** A suggestion is "poor" when a clearly better option existed. */
export const POOR_GAP = 0.2;

/** The tolerance keeps an exact gap (0.6 − 0.4) on the "poor" side. */
export const isPoor = (best, chosen) => best - chosen >= POOR_GAP - 1e-9;

/**
 * The previous engine could answer "Monitor Only" during an episode. The app then
 * suggests nothing and collects no feedback. Scored generously, as helpful as
 * an average non-matching intervention (an assumption, like the rest).
 */
export const SILENT_SUCCESS = BASE_OTHER;

/** Same baseline AdaptiveAnxietyEngine.jsx passes to deriveAnxietyState. */
const USER_BASELINE = { taskSwitchFrequency: 0.2, correctionRate: 0.1 };

const mean = (values) => values.reduce((sum, v) => sum + v, 0) / values.length;

/** Run one user through one policy. */
export function runUser(user, createPolicy, config) {
  const policy = createPolicy(user);
  return user.episodes.map((episode) => {
    const state = deriveAnxietyState({
      contextSnapshot: episode.snapshot,
      userBaseline: USER_BASELINE,
      timestamp: episode.snapshot.timestamp,
    });
    const reasoning = reasonAnxietyPattern(state);
    const plan = rankAnxietyCandidates({ state, reasoningResult: reasoning });
    // Contraindicated options are off limits to every policy and never count
    // as a missed better option.
    const allowed = plan.allCandidates
      .filter((c) => ARMS.includes(c.id) && c.rawFit > CONTRAINDICATED_FIT)
      .map((c) => c.id);
    const arm = policy.choose({ episode, state, reasoning, plan, allowed });
    const silent = arm === InterventionId.NO_INTERVENTION;
    if (!silent && !allowed.includes(arm)) {
      throw new Error(`Policy chose "${arm}" for context "${episode.contextId}"`);
    }
    if (!silent && episode.givesFeedback) {
      policy.learn({ episode, reasoning, arm, outcome: realizeOutcome(episode, arm, config.worseShare) });
    }
    const success = silent ? SILENT_SUCCESS : episode.response[arm];
    const best = Math.max(...allowed.map((a) => episode.response[a]));
    return { arm, contextId: episode.contextId, pattern: reasoning.pattern, success, silent, poor: isPoor(best, success) };
  });
}

export function runPolicy(scenario, createPolicy, config) {
  return Array.from({ length: config.users }, (_, index) =>
    runUser(createUser({ ...config, scenario, index }), createPolicy, config),
  );
}

/** Mean success per block of `size` episodes, across users. */
function learningCurve(runs, size = 10) {
  const blocks = Math.floor(runs[0].length / size);
  return Array.from({ length: blocks }, (_, b) =>
    mean(runs.map((run) => mean(run.slice(b * size, (b + 1) * size).map((s) => s.success)))),
  );
}

export function summarize(runs) {
  const steps = runs.flat();
  const share = {};
  for (const arm of ARMS) share[arm] = steps.filter((s) => s.arm === arm).length / steps.length;
  return {
    success: mean(steps.map((s) => s.success)),
    poorRate: mean(steps.map((s) => (s.poor ? 1 : 0))),
    silentRate: mean(steps.map((s) => (s.silent ? 1 : 0))),
    curve: learningCurve(runs),
    share,
  };
}

/** Paired bootstrap over users: 95% CI for mean success(a) − success(b). */
export function pairedDifference(runsA, runsB, seed, resamples = 2000) {
  const diffs = runsA.map(
    (run, i) => mean(run.map((s) => s.success)) - mean(runsB[i].map((s) => s.success)),
  );
  const rng = createRng(seedFrom("bootstrap", seed));
  const means = Array.from({ length: resamples }, () => {
    let sum = 0;
    for (let i = 0; i < diffs.length; i += 1) sum += diffs[Math.floor(rng() * diffs.length)];
    return sum / diffs.length;
  }).sort((a, b) => a - b);
  return {
    mean: mean(diffs),
    low: means[Math.floor(0.025 * resamples)],
    high: means[Math.ceil(0.975 * resamples) - 1],
  };
}
