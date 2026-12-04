# Does the adaptation help? An offline evaluation

NeuroBridge's anxiety module learns from 1-tap feedback ("better", "same", "worse"). This evaluation asks whether that learning leads to better suggestions than the same rules with no learning.

**These are simulated users, not people.** The results can show whether an algorithm adapts. They can't show that it helps anyone clinically.

Full tables: [RESULTS.md](RESULTS.md). Reproduce them with `npm run eval:adaptive` (seeded, no network or API keys).

## What we found

The first run showed that the learning barely did anything. We fixed three problems and tested the new version on simulated users it had never seen. Success is the average chance that the suggestion helps, over 60 episodes per user.

| Simulated population | Fixed rules | Previous engine | Current engine | Current vs fixed rules, points (95% interval) |
| --- | --- | --- | --- | --- |
| Rules already right | 60.0% | 59.9% | 59.8% | −0.2 (−0.3 to −0.2) |
| People differ | 60.4% | 60.5% | 60.9% | +0.5 (+0.3 to +0.7) |
| Preferences change halfway | 60.0% | 60.0% | 60.0% | 0.0 (−0.1 to +0.1) |
| Stress check: only grounding helps | 10.0% | 13.0% | 47.1% | +37.1 (+36.3 to +38.0) |

- **The everyday gain is real but small.** When people differ, perfect knowledge would add 8.4 points. The engine gets 0.5 of them.
- **The main benefit is recovery.** When the rules are badly wrong for someone, the engine now finds what works. By the last 10 episodes of the stress check it reaches 73%, against 12% before. That check is extreme on purpose.
- **There is a small cost.** When the rules are already right, learning loses 0.2 points.
- **A contextual bandit is not the answer at this scale.** Thompson sampling did worse than the fixed rules in the three main populations (by 5 to 9 points). A user gives about 14 ratings per situation, too few to pay for exploring four options. We expected it to win, and did not tune it afterwards to change that.

## What changed in the engine

1. **The strongest score wins.** Learned signals used to be picked in a fixed order, so breathing at 60% beat grounding at 100%. The adaptive engine now compares scores when priorities are equal (`conflictResolution.js`).
2. **Feedback stays in its situation.** The anxiety ranker now learns from the user's ratings for the same inferred pattern only (`anxietyLearnedFit.js`). "Same" counts as not helping; it used to be ignored.
3. **Bad ratings no longer cause silence.** "Monitor Only" depends on the situation alone. Ratings only decide which suggestion is shown, and never promote one marked as contraindicated.

The ranker starts from the app's own fit scores, and another option must look at least 15 points better before it takes over.

## How the settings were chosen

We set the pass criteria before changing the engine: a gain when people differ, at most 0.5 points lost when the rules are right or preferences change, a clear gain in the stress check, and no silence caused by feedback. We compared settings on separate development users (seed 7), chose one, and ran it once on an unused seed (4242). All five checks passed. The settings were not changed afterwards.

Less cautious settings gain more when people differ, but lose more when the rules are right. [RESULTS.md](RESULTS.md) lists them.

## Still open

**Mixed signals get no suggestion.** The app doesn't ask for severity, and the ranker treats unknown severity as 0, so "Monitor Only" wins when no clear pattern is found. This was not changed, and those episodes are left out of the evaluation.

## Method

- **Users.** Each has a hidden chance of feeling better for every situation and intervention: 60% for the one the rules are designed to pick, 40% for the others, plus personal variation (standard deviation 20 points) where people differ. The app's own fit scores are not used to create users.
- **Situations.** Physical tension, worry loops and avoidance, using the app's demo snapshots with small random changes.
- **Feedback.** Given on 70% of episodes. When a suggestion doesn't help, the user says "worse" 35% of the time and "same" otherwise.
- **Current engine.** Runs the production ranker on the outcomes the app would record. It skips React and storage, which a component test covers.
- **Previous engine.** A frozen copy of the old learning. It reproduced the original run through `decide()` exactly.
- **Reference learners.** Evaluation only. A Beta–Bernoulli model per situation and intervention. Its starting point comes from the app's fit scores, and older feedback counts for less.
- **Safety.** No policy may use an intervention the app marks as contraindicated for the current state.
- **Comparison.** Every policy sees the same users, episodes and luck. Intervals are 95% paired bootstraps over users.

## Limits

- Every probability above is an assumption. Different ones would change the size of the gaps, and possibly some rankings.
- The intervals cover random variation between simulated users, not whether the assumptions are right.
- Silent episodes are scored as a 40% chance of feeling better, which is generous to the previous engine.
- The stress check was added after a first small run. It is extreme on purpose and isn't a realistic population.
- Users always follow the suggestion. The app's "quick reset" button, dismissals and abandoned sessions are not modelled.
- Only the anxiety module is covered.
