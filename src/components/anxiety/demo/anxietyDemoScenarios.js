/**
 * anxietyDemoScenarios.js — Isolated deterministic test scenarios driving the production adaptive pipeline
 *
 * Responsibilities:
 *   - Feeds realistic demo ContextSnapshots through the production context adapter & reasoning pipeline.
 *   - Demonstrates the closed loop: Role 4 outcome evidence → per-situation
 *     learned fit → candidate ranking.
 *   - No hardcoded pattern/intervention assignments; every recommendation is
 *     derived deterministically from `rankAnxietyCandidates`.
 */

import {
  scenario1_physiologicalSnapshot,
  scenario2_cognitiveSnapshot,
  scenario3_avoidanceSnapshot,
  scenario4_stableBaselineSnapshot,
} from "./demoContextSnapshots";
import { deriveAnxietyState } from "../domain/anxietyStateEngine";
import { reasonAnxietyPattern } from "../domain/anxietyReasoner";
import { createEpisode } from "../domain/anxietyEpisodeEngine";
import { rankAnxietyCandidates } from "../planning/anxietyRanker";
import { ANXIETY_MODULE_ID } from "../adaptation/anxietyLearnedFit";
import { generateEffectivenessSignals, toStrategyEffectiveness } from "@/adaptive/reflection/reflectionEngine";
import { AnxietyPatternType, InterventionId } from "../domain/anxietyTypes";
import {
  InterventionStatus,
  ModuleCategory,
  OutcomeSource,
  PrivacyLevel,
} from "@/support/schemas/supportSchemas";
import { ROLE4_SCHEMA_VERSION } from "@/support/schemas/storageKeys";

/** Role 4-shaped simulated outcome used by the personalization proof. */
function makeAnxietyOutcome(userId, interventionType, rating, patternType, completed = true) {
  return {
    schemaVersion: ROLE4_SCHEMA_VERSION,
    id: `demo-${interventionType}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    userId,
    interventionId: `anxiety-${interventionType}-demo`,
    moduleId: ANXIETY_MODULE_ID,
    interventionType,
    category: ModuleCategory.EMOTIONAL,
    status: completed ? InterventionStatus.COMPLETED : InterventionStatus.PARTIALLY_COMPLETED,
    source: OutcomeSource.USER_REPORT,
    privacy: PrivacyLevel.PRIVATE,
    completed,
    rating,
    metrics: { patternType },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

function runPipeline(snapshot) {
  const userBaseline = { taskSwitchFrequency: 0.2, correctionRate: 0.1 };
  const state = deriveAnxietyState({ contextSnapshot: snapshot, userBaseline });
  const reasoning = reasonAnxietyPattern(state);
  const episode = createEpisode(state, "Passive adaptive pipeline demo");
  const plan = rankAnxietyCandidates({
    state,
    reasoningResult: reasoning,
  });
  return { state, reasoning, episode, plan };
}

/**
 * Scenario 1: Acute Physiological Escalation from Passive Context
 */
export function runScenario1_PhysiologicalEscalation(userId = "demo_evaluator") {
  const { state, reasoning, episode, plan } = runPipeline(scenario1_physiologicalSnapshot);

  return {
    scenarioId: "scenario_1_physiological",
    title: "Scenario 1: Physiological Escalation (Passive Churn)",
    rawSnapshot: scenario1_physiologicalSnapshot,
    state,
    reasoning,
    episode,
    plan,
    expectedPattern: AnxietyPatternType.PHYSIOLOGICAL_ESCALATION,
    expectedRecommendation: InterventionId.PHYSIOLOGICAL_BREATHING,
  };
}

/**
 * Scenario 2: Cognitive Worry Loop from Passive Context
 */
export function runScenario2_CognitiveWorryLoop(userId = "demo_evaluator") {
  const { state, reasoning, episode, plan } = runPipeline(scenario2_cognitiveSnapshot);

  return {
    scenarioId: "scenario_2_cognitive",
    title: "Scenario 2: Cognitive Worry Loop (Hesitation Bursts)",
    rawSnapshot: scenario2_cognitiveSnapshot,
    state,
    reasoning,
    episode,
    plan,
    expectedPattern: AnxietyPatternType.COGNITIVE_WORRY_LOOP,
    expectedRecommendation: InterventionId.COGNITIVE_REFRAME,
  };
}

/**
 * Scenario 3: Avoidance & Task Initiation Freeze from Passive Context
 */
export function runScenario3_AvoidanceDriven(userId = "demo_evaluator") {
  const { state, reasoning, episode, plan } = runPipeline(scenario3_avoidanceSnapshot);

  return {
    scenarioId: "scenario_3_avoidance",
    title: "Scenario 3: Avoidance / Task Freeze (Inactivity)",
    rawSnapshot: scenario3_avoidanceSnapshot,
    state,
    reasoning,
    episode,
    plan,
    expectedPattern: AnxietyPatternType.AVOIDANCE_DRIVEN,
    expectedRecommendation: InterventionId.BEHAVIORAL_MICRO_ACTION,
  };
}

/**
 * Scenario 4: Stable Baseline (Level 0: Quiet / Do Nothing)
 */
export function runScenario4_MonitorOnly(userId = "demo_evaluator") {
  const { state, reasoning, episode, plan } = runPipeline(scenario4_stableBaselineSnapshot);

  return {
    scenarioId: "scenario_4_monitor",
    title: "Scenario 4: Stable Baseline (Monitor Only / Level 0)",
    rawSnapshot: scenario4_stableBaselineSnapshot,
    state,
    reasoning,
    episode,
    plan,
    expectedPattern: AnxietyPatternType.STABLE_BASELINE,
    expectedRecommendation: InterventionId.NO_INTERVENTION,
    isMonitorOnly: plan.isMonitorOnly,
  };
}

/**
 * Scenario 5: Learned Personalization Proof.
 *
 * Favorable guided-breathing outcomes recorded during PHYSICAL escalation
 * raise breathing there and leave the worry-loop ranking untouched: what helps
 * in one situation is not evidence about another.
 */
export function runScenario5_PersonalizedAdaptation(userId = "demo_evaluator") {
  const pattern = AnxietyPatternType.PHYSIOLOGICAL_ESCALATION;
  const simulatedOutcomes = [5, 5, 4].map((rating) =>
    makeAnxietyOutcome(userId, "guided_breathing", rating, pattern)
  );
  const strategyEffectiveness = toStrategyEffectiveness(
    generateEffectivenessSignals({ userId, outcomes: simulatedOutcomes })
  );

  const episodeView = (scenario) => {
    const learnedPlan = rankAnxietyCandidates({
      state: scenario.state,
      reasoningResult: scenario.reasoning,
      outcomes: simulatedOutcomes,
    });
    const breathingIn = (plan) =>
      plan.allCandidates.find((c) => c.id === InterventionId.PHYSIOLOGICAL_BREATHING);
    return {
      pattern: scenario.reasoning.pattern,
      breathingEstimate: breathingIn(learnedPlan).estimate ?? null,
      breathingScore: breathingIn(learnedPlan).score,
      breathingScoreBaseline: breathingIn(scenario.plan).score,
      personalizationNote: breathingIn(learnedPlan).personalizationNote,
      topRecommendation: learnedPlan.recommendedIntervention.id,
    };
  };

  const physical = runScenario1_PhysiologicalEscalation(userId);
  const physiologicalEpisode = episodeView(physical);
  const cognitiveEpisode = episodeView(runScenario2_CognitiveWorryLoop(userId));

  return {
    scenarioId: "scenario_5_adaptation",
    title: "Scenario 5: Learned Personalization Proof",
    rawSnapshot: physical.rawSnapshot,
    simulatedOutcomes,
    strategyEffectiveness,
    physiologicalEpisode,
    cognitiveEpisode,
    learningConfirmed: physiologicalEpisode.personalizationNote !== null,
    stateSpecificTopRecommendation:
      physiologicalEpisode.topRecommendation !== cognitiveEpisode.topRecommendation,
  };
}

export const DEMO_SCENARIO_RUNNERS = [
  { id: "scenario_1", title: "Scenario 1: Physiological Escalation", run: runScenario1_PhysiologicalEscalation },
  { id: "scenario_2", title: "Scenario 2: Cognitive Worry Loop", run: runScenario2_CognitiveWorryLoop },
  { id: "scenario_3", title: "Scenario 3: Avoidance & Task Freeze", run: runScenario3_AvoidanceDriven },
  { id: "scenario_4", title: "Scenario 4: Stable Baseline (Level 0)", run: runScenario4_MonitorOnly },
  { id: "scenario_5", title: "Scenario 5: Learned Personalization", run: runScenario5_PersonalizedAdaptation },
];