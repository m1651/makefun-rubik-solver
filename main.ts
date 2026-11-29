// main.ts — Rubik's Cube solver: an original two-phase (Kociemba-style) solver,
// written from scratch for the rubiks-cube-solver-01 competition.
//
// Method
// ------
// * Cubie model (corner permutation/orientation, edge permutation/orientation).
// * Coordinates: corner twist (3^7), edge flip (2^11), UD-slice edge positions
//   (495 combinations), corner permutation (8!), UD-edge permutation (8!) and
//   slice-edge permutation (4!). Phase 1 searches (IDA*) for a sequence that
//   reaches the G1 subgroup (twist = flip = 0, slice edges in the slice);
//   phase 2 searches (IDA*) within G1, where only U/D quarter turns and
//   R/L/F/B half turns are allowed.
// * Move tables for every coordinate and pruning tables (twist+flip combined,
//   slice positions, corner-perm+slice-perm, edge-perm+slice-perm) are built at
//   startup by breadth-first search from the solved state.
// * The search is bounded by NODE COUNTS only — it never reads the wall clock,
//   the environment (other than the input/output directory paths) or any
//   randomness — so two runs on the same set write identical bytes. The whole
//   set is solved first, then every solution is replayed on its scrambled
//   cube and verified solved before it is written out.
//
// The cube notation (54-letter Kociemba facelet string, faces U,R,F,D,L,B, and
// the six quarter turns) is the kit's published notation; the move tables,
// coordinates, pruning tables and search below are this entry's own work.

// ---------------------------------------------------------------------------
// Cube definition: faces, moves, facelet layout
// ---------------------------------------------------------------------------
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
// Opposite face of each face (U<->D, R<->L, F<->B).
const OPP = [3, 4, 5, 0, 1, 2];

// The six quarter turns as cubie permutations/orientation deltas.
// For a move m: the cubie now at position i is the one that was at position
// m.cp[i] (corners) / m.ep[i] (edges), with orientation shifted by m.co[i]
// (mod 3) / m.eo[i] (mod 2). Corners are URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB;
// edges are UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

// The 18 moves: move index = face * 3 + power (0 = quarter, 1 = half, 2 = inverse).
const MOVE_NAMES = [];
for (let f = 0; f < 6; f++) for (const s of ['', '2', "'"]) MOVE_NAMES.push(FACES[f] + s);
// Phase-2 moves (within G1): U/D in any power, R/L/F/B half turns only.
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// Facelet indices (Kociemba order U,R,F,D,L,B, nine facelets each, row by row).
// Corner facelets: [U/D facelet, then the other two]; the solved corner's
// colours in that order are CORNER_COLOR[i], first letter its U/D colour.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
// Edge facelets: [primary facelet, secondary facelet]; the solved edge's
// colours in that order are EDGE_COLOR[i], first letter its primary colour
// (U/D for the eight U/D edges, F/B for the four slice edges).
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The four edge positions a face turn cycles, in an order C with
// newEp[C[k]] = oldEp[C[(k + 3) % 4]] for one quarter turn of that face.
const EDGE_CYCLE = [
  [0, 1, 2, 3], [0, 11, 4, 8], [1, 8, 5, 9],
  [4, 7, 6, 5], [2, 9, 6, 10], [3, 10, 7, 11],
];

// ---------------------------------------------------------------------------
// Combinatorics helpers
// ---------------------------------------------------------------------------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([]);
  for (let k = 0; k <= 12; k++) {
    CNK[n][k] = k > n || k < 0 ? 0 : k === 0 || k === n ? 1 : CNK[n - 1][k - 1] + CNK[n - 1][k];
  }
}

// ---------------------------------------------------------------------------
// Coordinates: encode a cubie state, decode a coordinate back to a cubie.
// ---------------------------------------------------------------------------
function twistOf(co) {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}
function coFromTwist(t) {
  const co = new Array(8).fill(0);
  let s = 0;
  for (let i = 6; i >= 0; i--) { co[i] = t % 3; s += co[i]; t = (t / 3) | 0; }
  co[7] = (3 - (s % 3)) % 3;
  return co;
}
function flipOf(eo) {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + eo[i];
  return f;
}
function eoFromFlip(f) {
  const eo = new Array(12).fill(0);
  let s = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = f % 2; s += eo[i]; f = (f / 2) | 0; }
  eo[11] = (2 - (s % 2)) % 2;
  return eo;
}
// Slice coordinate (phase 1): which 4 of the 12 edge positions hold the slice
// edges (FR,FL,BL,BR = edges 8..11), as a combination rank 0..494, with 0
// meaning the slice edges sit in the slice positions (8,9,10,11).
function sliceOf(ep) {
  const p = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) p.push(i);
  return 494 - (CNK[p[3]][4] + CNK[p[2]][3] + CNK[p[1]][2] + CNK[p[0]][1]);
}
function epFromSlice(s) {
  const ep = new Array(12).fill(-1);
  const p = new Array(4);
  let rest = 494 - s;
  for (let k = 4; k >= 1; k--) {
    let n = k - 1;
    while (CNK[n + 1][k] <= rest) n++;
    p[k - 1] = n;
    rest -= CNK[n][k];
  }
  let u = 0;
  for (let i = 0; i < 12; i++) {
    if (p.includes(i)) ep[i] = 8 + p.indexOf(i);
    else ep[i] = u++;
  }
  return ep;
}
// Permutation rank (Lehmer code) of an array holding a permutation of 0..n-1.
function permRank(a) {
  let r = 0;
  const n = a.length;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (a[j] < a[i]) c++;
    r += c * FACT[n - 1 - i];
  }
  return r;
}
function permFromRank(r, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const a = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const d = (r / f) | 0;
    r %= f;
    a[i] = avail.splice(d, 1)[0];
  }
  return a;
}
function cpRankOf(cp) { return permRank(cp); }
function cpFromRank(r) { return permFromRank(r, 8); }
// UD-edge permutation rank: order of the eight U/D edges (0..7) among the
// U/D positions (0..7). Only meaningful inside G1, where they occupy them.
function epRankOf(ep) { return permRank(ep.slice(0, 8)); }
function epFromRank(r) {
  const u = permFromRank(r, 8);
  return [...u, 8, 9, 10, 11];
}
// Slice-edge permutation rank: order of the four slice edges (8..11) among
// the slice positions (8..11). Only meaningful inside G1.
function spRankOf(ep) { return permRank(ep.slice(8, 12).map((x) => x - 8)); }
function epFromSpRank(r) {
  const s = permFromRank(r, 4).map((x) => x + 8);
  return [0, 1, 2, 3, 4, 5, 6, 7, ...s];
}

// ---------------------------------------------------------------------------
// Cubie moves and facelet conversion
// ---------------------------------------------------------------------------
// Apply one quarter turn of face f to a cubie, returning fresh arrays.
function applyQuarter(cp, co, ep, eo, f) {
  const m = BASIC[f];
  const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
  for (let i = 0; i < 8; i++) { ncp[i] = cp[m.cp[i]]; nco[i] = (co[m.cp[i]] + m.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { nep[i] = ep[m.ep[i]]; neo[i] = (eo[m.ep[i]] + m.eo[i]) % 2; }
  return [ncp, nco, nep, neo];
}
// Apply 18-move m (face f, power p: 0 = quarter, 1 = half, 2 = inverse).
function applyMove(cp, co, ep, eo, m) {
  const f = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) [cp, co, ep, eo] = applyQuarter(cp, co, ep, eo, f);
  return [cp, co, ep, eo];
}

// Parse a 54-letter facelet string into a cubie.
// Corner orientation = index of the facelet carrying the cubie's U/D colour.
// Edge orientation = 0 when the facelet on the position's primary face
// (EDGE_FACELET[i][0]) carries the cubie's primary colour, else 1.
function faceletsToCubie(s) {
  if (s.length !== 54) throw new Error('cube.txt is not 54 facelets');
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    const fl = CORNER_FACELET[i];
    const c = [s[fl[0]], s[fl[1]], s[fl[2]]];
    let cubie = -1;
    for (let j = 0; j < 8; j++) {
      const cc = CORNER_COLOR[j];
      if (c.includes(cc[0]) && c.includes(cc[1]) && c.includes(cc[2])) { cubie = j; break; }
    }
    if (cubie < 0) throw new Error('corner has no cubie');
    cp[i] = cubie;
    const primary = CORNER_COLOR[cubie][0];
    co[i] = c[0] === primary ? 0 : c[1] === primary ? 1 : 2;
  }
  for (let i = 0; i < 12; i++) {
    const fl = EDGE_FACELET[i];
    const c0 = s[fl[0]], c1 = s[fl[1]];
    let edge = -1;
    for (let j = 0; j < 12; j++) {
      const ec = EDGE_COLOR[j];
      if ((ec[0] === c0 || ec[0] === c1) && (ec[1] === c0 || ec[1] === c1)) { edge = j; break; }
    }
    if (edge < 0) throw new Error('edge has no cubie');
    ep[i] = edge;
    eo[i] = c0 === EDGE_COLOR[edge][0] ? 0 : 1;
  }
  return { cp, co, ep, eo };
}
function isSolvedCubie(cp, co, ep, eo) {
  for (let i = 0; i < 8; i++) if (cp[i] !== i || co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (ep[i] !== i || eo[i] !== 0) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Move tables: how each coordinate changes under each of the 18 moves.
// Built by applying the move to a representative cubie of that coordinate.
// ---------------------------------------------------------------------------
function buildMoveTables() {
  const ID_CP = [0, 1, 2, 3, 4, 5, 6, 7];
  const ID_EP = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const Z8 = new Array(8).fill(0);
  const Z12 = new Array(12).fill(0);

  const twMove = new Uint16Array(2187 * 18);
  const flMove = new Uint16Array(2048 * 18);
  const slMove = new Uint16Array(495 * 18);
  const cpMove = new Uint16Array(40320 * 18);
  // Phase-2-only tables, indexed [coord * 10 + k] over P2_MOVES.
  const epMove2 = new Uint16Array(40320 * 10);
  const spMove2 = new Uint8Array(24 * 10);

  for (let v = 0; v < 2187; v++) {
    const co = coFromTwist(v);
    for (let m = 0; m < 18; m++) {
      const [, nco] = applyMove(ID_CP, co, ID_EP, Z12, m);
      twMove[v * 18 + m] = twistOf(nco);
    }
  }
  for (let v = 0; v < 2048; v++) {
    const eo = eoFromFlip(v);
    for (let m = 0; m < 18; m++) {
      const [, , , neo] = applyMove(ID_CP, Z8, ID_EP, eo, m);
      flMove[v * 18 + m] = flipOf(neo);
    }
  }
  for (let v = 0; v < 495; v++) {
    const ep = epFromSlice(v);
    for (let m = 0; m < 18; m++) {
      const [, , nep] = applyMove(ID_CP, Z8, ep, Z12, m);
      slMove[v * 18 + m] = sliceOf(nep);
    }
  }
  for (let v = 0; v < 40320; v++) {
    const cp = cpFromRank(v);
    for (let m = 0; m < 18; m++) {
      const [ncp] = applyMove(cp, Z8, ID_EP, Z12, m);
      cpMove[v * 18 + m] = cpRankOf(ncp);
    }
  }
  for (let v = 0; v < 40320; v++) {
    const ep = epFromRank(v);
    for (let k = 0; k < 10; k++) {
      const [, , nep] = applyMove(ID_CP, Z8, ep, Z12, P2_MOVES[k]);
      epMove2[v * 10 + k] = epRankOf(nep);
    }
  }
  for (let v = 0; v < 24; v++) {
    const ep = epFromSpRank(v);
    for (let k = 0; k < 10; k++) {
      const [, , nep] = applyMove(ID_CP, Z8, ep, Z12, P2_MOVES[k]);
      spMove2[v * 10 + k] = spRankOf(nep);
    }
  }
  return { twMove, flMove, slMove, cpMove, epMove2, spMove2 };
}

// ---------------------------------------------------------------------------
// Pruning tables: BFS distances from the solved state.
// ---------------------------------------------------------------------------
function bfsPrune(size, moves, next) {
  const dist = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  dist[0] = 0;
  queue[0] = 0;
  let head = 0, tail = 1;
  while (head < tail) {
    const s = queue[head++];
    const d = dist[s];
    for (const m of moves) {
      const ns = next(s, m);
      if (dist[ns] < 0) { dist[ns] = d + 1; queue[tail++] = ns; }
    }
  }
  return dist;
}

function buildPruningTables(T) {
  // Combined twist+flip table: index tw * 2048 + fl.
  const ft = bfsPrune(2187 * 2048, [...Array(18).keys()], (s, m) => {
    const tw = (s / 2048) | 0, fl = s % 2048;
    return T.twMove[tw * 18 + m] * 2048 + T.flMove[fl * 18 + m];
  });
  // Combined slice+flip table: index sl * 2048 + fl.
  const sf = bfsPrune(495 * 2048, [...Array(18).keys()], (s, m) => {
    const sl = (s / 2048) | 0, fl = s % 2048;
    return T.slMove[sl * 18 + m] * 2048 + T.flMove[fl * 18 + m];
  });
  // Combined slice+twist table: index sl * 2187 + tw.
  const st = bfsPrune(495 * 2187, [...Array(18).keys()], (s, m) => {
    const sl = (s / 2187) | 0, tw = s % 2187;
    return T.slMove[sl * 18 + m] * 2187 + T.twMove[tw * 18 + m];
  });
  // Slice-position table.
  const slP = bfsPrune(495, [...Array(18).keys()], (s, m) => T.slMove[s * 18 + m]);
  // Phase-2 tables: corner-perm + slice-perm, and edge-perm + slice-perm.
  const cpSl = bfsPrune(40320 * 24, [...Array(10).keys()], (s, k) => {
    const cp = (s / 24) | 0, sp = s % 24;
    return T.cpMove[cp * 18 + P2_MOVES[k]] * 24 + T.spMove2[sp * 10 + k];
  });
  const epSl = bfsPrune(40320 * 24, [...Array(10).keys()], (s, k) => {
    const ep = (s / 24) | 0, sp = s % 24;
    return T.epMove2[ep * 10 + k] * 24 + T.spMove2[sp * 10 + k];
  });
  return { ft, sf, st, slP, cpSl, epSl };
}

// ---------------------------------------------------------------------------
// Solver: IDA* phase 1 into G1, then IDA* phase 2 within G1.
// Node budgets only — no clock — so runs are deterministic.
// ---------------------------------------------------------------------------
const TOTAL_NODES_PER_CUBE = 30000000;
const FIRST_CAP = 12000000;    // node cap for the first (find-any) attempt
const IMPROVE_CAP = 10000000;  // node cap per improvement attempt
const P2_CALL_CAP = 500000;    // node cap per single phase-2 call

let T, P;
let nodes, attemptLimit, p2Limit, hitCap, p2CapHit, inconclusive;

// Rotate the edge permutation array in place for one quarter turn of face f,
// using the face's 4-cycle: newEp[C[k]] = oldEp[C[(k + 3) % 4]].
function applyEpQuarter(ep, f) {
  const C = EDGE_CYCLE[f];
  const t = ep[C[3]];
  ep[C[3]] = ep[C[2]];
  ep[C[2]] = ep[C[1]];
  ep[C[1]] = ep[C[0]];
  ep[C[0]] = t;
}
// Apply 18-move m to the edge permutation array in place.
function applyEpMove(ep, m) {
  const f = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) applyEpQuarter(ep, f);
}
// Undo 18-move m on the edge permutation array in place.
function undoEpMove(ep, m) {
  const f = (m / 3) | 0;
  const times = 3 - (m % 3);
  for (let k = 0; k < times; k++) applyEpQuarter(ep, f);
}

// Phase-2 DFS on coordinates (cp, ep, sp). Returns the move list or null.
// A per-call node cap (p2Limit) cuts only this call short; the attempt-level
// cap (attemptLimit) aborts the whole attempt.
function dfs2(cp, ep, sp, depth, prevFace) {
  nodes++;
  if (nodes > attemptLimit) { hitCap = true; inconclusive = true; return null; }
  if (nodes > p2Limit) { p2CapHit = true; inconclusive = true; return null; }
  const h = Math.max(P.cpSl[cp * 24 + sp], P.epSl[ep * 24 + sp]);
  if (h > depth) return null;
  if (cp === 0 && ep === 0 && sp === 0) return [];
  if (depth === 0) return null;
  for (let k = 0; k < 10; k++) {
    const m = P2_MOVES[k];
    const f = (m / 3) | 0;
    if (f === prevFace) continue;
    if (OPP[f] === prevFace && f < prevFace) continue;
    const r = dfs2(
      T.cpMove[cp * 18 + m], T.epMove2[ep * 10 + k], T.spMove2[sp * 10 + k],
      depth - 1, f,
    );
    if (r) return [m, ...r];
    if (hitCap || p2CapHit) return null;
  }
  return null;
}

// Phase-1 DFS to an EXACT depth: only at depth 0, in G1, is phase 2 tried
// (with the remaining budget totalLen - d1). Phase-1 depth is iterated from
// its lower bound upward, so shallow phase-1 prefixes (which leave the most
// room for phase 2) are tried first.
// Phase-1 heuristic: the strongest of the pairwise pruning tables.
function h1Of(tw, fl, sl) {
  const a = P.ft[tw * 2048 + fl];
  const b = P.sf[sl * 2048 + fl];
  const c = P.st[sl * 2187 + tw];
  return a > b ? (a > c ? a : c) : (b > c ? b : c);
}

function dfs1(tw, fl, sl, cp, epArr, depth, prevFace, path, d2limit) {
  nodes++;
  if (nodes > attemptLimit) { hitCap = true; inconclusive = true; return null; }
  const h1 = h1Of(tw, fl, sl);
  if (h1 > depth) return null;
  if (depth === 0) {
    if (h1 !== 0) return null;
    p2CapHit = false;
    p2Limit = nodes + P2_CALL_CAP;
    const r2 = dfs2(cp, epRankOf(epArr), spRankOf(epArr), d2limit, prevFace);
    p2Limit = attemptLimit;
    if (r2) return path.concat(r2);
    if (hitCap) return null;
    p2CapHit = false; // a per-call cap hit does not abort phase 1
    return null;
  }
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === prevFace) continue;
    if (OPP[f] === prevFace && f < prevFace) continue;
    applyEpMove(epArr, m);
    path.push(m);
    const r = dfs1(
      T.twMove[tw * 18 + m], T.flMove[fl * 18 + m], T.slMove[sl * 18 + m],
      T.cpMove[cp * 18 + m], epArr, depth - 1, f, path, d2limit,
    );
    path.pop();
    undoEpMove(epArr, m);
    if (r) return r;
    if (hitCap) return null;
  }
  return null;
}

// One bounded search for a solution of total length <= totalLen: phase-1
// depth d1 runs from its lower bound upward, phase 2 gets totalLen - d1.
// Returns the move list or null; sets inconclusive when a node cap cut it short.
function attempt(root, totalLen, cap) {
  attemptLimit = Math.min(TOTAL_NODES_PER_CUBE, nodes + cap);
  p2Limit = attemptLimit;
  hitCap = false;
  p2CapHit = false;
  inconclusive = false;
  const lb1 = h1Of(twistOf(root.co), flipOf(root.eo), sliceOf(root.ep));
  for (let d1 = lb1; d1 <= totalLen; d1++) {
    const epArr = root.ep.slice();
    const r = dfs1(
      twistOf(root.co), flipOf(root.eo), sliceOf(root.ep), cpRankOf(root.cp),
      epArr, d1, -1, [], totalLen - d1,
    );
    if (r) return r;
    if (hitCap) return null;
  }
  return null;
}

function solveCube(root) {
  nodes = 0;
  const lb = h1Of(twistOf(root.co), flipOf(root.eo), sliceOf(root.ep));
  let best = null;
  let bestLen = Infinity;
  // Phase A: find any solution within 22 moves (then escalate if needed).
  let r = attempt(root, 22, FIRST_CAP);
  if (!r) {
    for (const L of [24, 26, 28]) {
      if (nodes >= TOTAL_NODES_PER_CUBE) break;
      r = attempt(root, L, FIRST_CAP);
      if (r) break;
    }
  }
  if (r) { best = r; bestLen = r.length; }
  // Phase B: shorten one length at a time from the found length.
  let L = bestLen - 1;
  while (best && L >= lb && nodes < TOTAL_NODES_PER_CUBE) {
    const rr = attempt(root, L, IMPROVE_CAP);
    if (rr) {
      best = rr;
      bestLen = rr.length;
      L = bestLen - 1;
    } else {
      break;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Driver
// ---------------------------------------------------------------------------
function verifySolution(root, moves) {
  let [cp, co, ep, eo] = [root.cp.slice(), root.co.slice(), root.ep.slice(), root.eo.slice()];
  for (const m of moves) [cp, co, ep, eo] = applyMove(cp, co, ep, eo, m);
  return isSolvedCubie(cp, co, ep, eo);
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

T = buildMoveTables();
P = buildPruningTables(T);

for (const id of readdirSync(I).sort()) {
  let moves = [];
  try {
    const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const root = faceletsToCubie(facelets);
    const sol = solveCube(root);
    if (sol && verifySolution(root, sol)) moves = sol;
  } catch {
    moves = [];
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map((m) => MOVE_NAMES[m]).join(' ') + '\n');
}
