# When evidence could change the decision

Name the choice and the observation that would change it. If a direct lookup settles the question, use it. For an expensive or uncertain decision, compare the current behavior with the cheapest viable alternative.

## Example — smoother video

1. Reproduce the reported workload. Record resolution, motion, hardware and network conditions.
2. Run the previous behavior and candidate under matching conditions. Alternate order and repeat to expose warm-up effects.
3. Measure end-to-end picture delay and watch dropped frames and CPU cost. A higher frame rate can queue more work and make the picture older.
4. Check the sample count. Missing frames or an empty run cannot establish a speedup. Report typical and slow runs, including variability.
5. Prefer the simpler implementation if the difference falls within noise. If latency improves at a cost outside agreed limits, keep the baseline and explain the tradeoff.

Keep a repeatable regression test for a demonstrated failure. Put durable decisions in the project's existing record. A short result in the task response is usually enough for a reversible experiment.
