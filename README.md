[![Competition](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![Rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/m1651/makefun-rubik-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![Reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/m1651/makefun-rubik-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

# Rubik's Cube solver

An original two-phase (Kociemba-style) solver for the 3x3x3 cube, written
from scratch in a single `main.ts` (plain JavaScript, no dependencies, no
network). It answers all 10 cubes of a set in one run, well inside the
60-second wall (about 17 s on the practice set).

## Method

- **Cubie model** (`cp/co/ep/eo`) with the 54-letter Kociemba facelet string
  parsed into cubies; every emitted solution is replayed on the scrambled
  cube and verified solved before it is written out.
- **Coordinates**: corner twist (3^7), edge flip (2^11), UD-slice edge
  positions (495 combinations), corner permutation (8!), UD-edge permutation
  (8!) and slice-edge permutation (4!).
- **Tables built at startup by BFS from the solved state**: move tables for
  every coordinate, and pruning tables — twist+flip, slice+flip,
  slice+twist (phase 1), corner-perm+slice-perm and edge-perm+slice-perm
  (phase 2).
- **Search**: IDA* phase 1 into the G1 subgroup (exact phase-1 depth,
  iterated from its lower bound upward), then IDA* phase 2 within G1
  (U/D quarter turns, R/L/F/B half turns only). First a solution within
  22 moves is found, then it is shortened one length at a time.
- **Deterministic**: the search is bounded by node counts only — it never
  reads the wall clock or any randomness — so two runs on the same set
  write identical bytes.

## Practice-set result

`grade-local` on the kit's practice set: **score 662,198** (house baseline
two-phase 1.0.0 scores 564,967), all 10 instances answered, per-cube
lengths 16–21 moves (i001: 16, i002: 20, i003: 20, i004: 21, i005: 19,
i006: 20, i007: 20, i008: 19, i009: 20, i010: 20).
