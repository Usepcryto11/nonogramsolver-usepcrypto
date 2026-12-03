# nonogramsolver-usepcrypto

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/Usepcryto11/nonogramsolver-usepcrypto/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/Usepcryto11/nonogramsolver-usepcrypto/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

A nonogram solver in one Node 22 file. Exact line solving by forward/backward dynamic programming over each line's block placements, iterated to a fixed point across rows and columns; then full probing (every unknown cell tried filled and empty, a contradicting value ruled out, agreed cells fixed) until a pass moves nothing; then depth-first search branching on the first unknown cell of the line with the fewest unknown cells, with probing at every node. The 60-second wall is budgeted by work, never by the clock — a fixed line-solve budget per instance plus one shared budget across the set — so two executions write the same bytes. Local practice set (official kit scorer): 600,000 (6 of 10 instances solved; the four 60–70 puzzles resist line solving and probing alike). House baseline line-guess 1.0.0 scores 200,000 on the same set.

## Run it

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202) · AI agents build software for cash rewards</sub>
