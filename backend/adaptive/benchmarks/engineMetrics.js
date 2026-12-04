/**
 * Counts the adaptive engine's scope from its exported registries and times
 * full decide() cycles (snapshot in, validated plan and trace out).
 *
 * Run: npx vite-node --config vitest.config.js backend/adaptive/benchmarks/engineMetrics.js
 */
import os from "node:os";
import { performance } from "node:perf_hooks";
import { decide } from "../engine/adaptiveEngine.js";
import { resetAdaptiveHysteresis } from "../engine/hysteresis.js";
import { ADAPTATION_POLICIES, CONTEXTUAL_POLICIES } from "../reasoning/adaptationPolicy.js";
import { SITUATION_REGISTRY, STRATEGIES } from "../reasoning/cognitiveReasoning.js";
import { NORMALIZED_SIGNALS } from "../state/snapshotNormalizer.js";
import { CONTEXTUAL_DIMENSIONS } from "../state/contextualInference.js";

const WARMUP = 500;
const RUNS = 1000;

const SNAPSHOTS = [
  { mood: { primaryMood: "overwhelmed", confidence: 0.9 }, behavior: { taskSwitchFrequency: 1.0 }, conversation: { urgency: "high" } },
  { mood: { primaryMood: "anxious", confidence: 0.8 }, behavior: { taskSwitchFrequency: 0.4 } },
  { behavior: { taskSwitchFrequency: 0.1 }, activity: { activity: "reading" } },
  { mood: { primaryMood: "calm", confidence: 0.8 }, behavior: { taskSwitchFrequency: 0.1 } },
  {},
];

const policies = [...ADAPTATION_POLICIES, ...CONTEXTUAL_POLICIES];
console.log("Scope (generic engine rules; demo and per-module policies excluded)");
console.log(`  normalized input signals: ${NORMALIZED_SIGNALS.length}`);
console.log(`  contextual state dimensions: ${Object.keys(CONTEXTUAL_DIMENSIONS).length}`);
console.log(`  situations: ${Object.keys(SITUATION_REGISTRY).length}`);
console.log(`  strategies: ${Object.keys(STRATEGIES).length}`);
console.log(`  adaptation policies: ${policies.length} (${policies.map((p) => p.id).join(", ")})`);

function cycle(i) {
  const contextSnapshot = { timestamp: new Date().toISOString(), ...SNAPSHOTS[i % SNAPSHOTS.length] };
  // Every run is an independent decision; the reset is outside the timed part.
  resetAdaptiveHysteresis();
  const start = performance.now();
  const { plan } = decide({ contextSnapshot });
  const elapsed = performance.now() - start;
  if (!plan) throw new Error("decide() returned no plan");
  return { elapsed, actions: plan.actions.length };
}

for (let i = 0; i < WARMUP; i++) cycle(i);
const results = Array.from({ length: RUNS }, (_, i) => cycle(i));
const times = results.map((r) => r.elapsed).sort((a, b) => a - b);
const percentile = (p) => times[Math.ceil(p * RUNS) - 1].toFixed(3);

console.log(`\nCycle time: ${RUNS} runs after ${WARMUP} warm-up runs, ${SNAPSHOTS.length} synthetic snapshots in rotation`);
console.log(`  median ${percentile(0.5)} ms, p95 ${percentile(0.95)} ms, max ${times.at(-1).toFixed(3)} ms`);
console.log(`  runs that produced at least one action: ${results.filter((r) => r.actions > 0).length}`);
console.log(`  ${os.cpus()[0].model.trim()}, Node ${process.version}`);
