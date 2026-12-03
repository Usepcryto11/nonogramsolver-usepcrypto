// Nonogram solver for make.fun's nonogram-solver-01-run-20261202.
//
// One program answers every instance of a set in a single run: each instance
// is one nonogram under /input/<id>/puzzle.txt and the answer is written as
// /output/<id>/solution.txt (one line a row of '#' and '.', a newline after
// each row). Every puzzle has at least one solution; line solving alone
// cannot finish them, so this solver searches.
//
// Method (all my own code): exact line solving by forward/backward dynamic
// programming over each line's block placements (every arrangement weighed,
// cells every arrangement agrees on are fixed), iterated to a fixed point
// across rows and columns; then full probing (each unknown cell tried filled
// and empty with line solving; a value that contradicts is ruled out, cells
// both trials agree on are fixed) repeated until a pass moves nothing; then
// depth-first search branching on the first unknown cell of the line with
// the fewest unknown cells, filled first, with probing at every node.
//
// The wall is budgeted by WORK, never by the clock: the search counts line
// solves, and both a per-instance cap and one shared cap across the whole
// set cut it off deterministically, so two executions write the same bytes.
// No clock is read, no randomness is used, nothing outside /bot, /input,
// /output and /tmp is read. An instance the search cannot finish in budget
// is still answered in format (its best partial grid, unknowns empty), so
// every instance is always answered.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const U = 0;
const F = 1;
const E = 2;

// One shared work pool for the whole set (line solves spent), plus a cap for
// a single instance. Both are counts, never wall time, so the run is
// deterministic: the same puzzles always spend the same work.
const GLOBAL_WORK_LIMIT = 320000;
const PER_INSTANCE_WORK_LIMIT = 150000;

const pool = { used: 0 };

function readPuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(' ').map(Number));
  return {
    width,
    height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

class Solver {
  constructor(p) {
    this.p = p;
    this.W = p.width;
    this.H = p.height;
    const maxL = Math.max(this.W, this.H);
    let maxK = 0;
    for (const c of [...p.rows, ...p.cols]) if (c.length > maxK) maxK = c.length;
    // Scratch buffers, reused by every line solve so the hot loop allocates
    // nothing. fwd/bwd are zeroed over the used region on every call: the
    // entries fwd[j][0] (j >= 1) and bwd[j][L] (j < k) are never written by
    // the recurrences but are read, and must be 0, not stale.
    this.fwd = new Uint8Array((maxK + 1) * (maxL + 1));
    this.bwd = new Uint8Array((maxK + 1) * (maxL + 2));
    this.eb = new Int32Array(maxL + 1);
    this.fb = new Int32Array(maxL + 1);
    this.lineBuf = new Int8Array(maxL);
    this.outBuf = new Int8Array(maxL);
    this.canEmpty = new Uint8Array(maxL);
    this.fillMark = new Int32Array(maxL + 1);
    this.rd = new Uint8Array(this.H);
    this.cd = new Uint8Array(this.W);
    this.work = 0;
    this.over = false;
    // The partial grid left by the last completed probe, kept so an
    // instance that runs out of budget still answers with its best grid.
    this.best = null;
  }

  // One line solved exactly: `line` against `clue`. Writes the cells every
  // consistent arrangement agrees on into `out`, or returns false when no
  // arrangement fits. fwd[j][i]: blocks 0..j-1 fit in [0, i); bwd[j][i]:
  // blocks j..k-1 fit in [i, L). A cell can be empty when some split puts
  // it between blocks; it can be filled when some block covers it.
  solveLine(line, clue, out) {
    const L = line.length;
    const k = clue.length;
    const eb = this.eb;
    const fb = this.fb;
    for (let i = 0; i < L; i++) {
      eb[i + 1] = eb[i] + (line[i] === E ? 1 : 0);
      fb[i + 1] = fb[i] + (line[i] === F ? 1 : 0);
    }
    const noEmpty = (a, b) => eb[b] - eb[a] === 0;
    const noFilled = (a, b) => fb[b] - fb[a] === 0;
    const fwd = this.fwd;
    const W1 = L + 1;
    fwd.fill(0, 0, (k + 1) * W1);
    for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      const len = clue[j - 1];
      const base = j * W1;
      const prev = (j - 1) * W1;
      for (let i = 1; i <= L; i++) {
        let ok = fwd[base + i - 1] === 1 && line[i - 1] !== F;
        const s = i - len;
        if (!ok && s >= 0 && noEmpty(s, i)) {
          if (j === 1) ok = fwd[s] === 1;
          else ok = s >= 1 && line[s - 1] !== F && fwd[prev + s - 1] === 1;
        }
        fwd[base + i] = ok ? 1 : 0;
      }
    }
    if (fwd[k * W1 + L] !== 1) return false;
    const bwd = this.bwd;
    const W2 = L + 2;
    bwd.fill(0, 0, (k + 1) * W2);
    for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
    for (let j = k - 1; j >= 0; j--) {
      const len = clue[j];
      const base = j * W2;
      const next = (j + 1) * W2;
      for (let i = L - 1; i >= 0; i--) {
        let ok = line[i] !== F && bwd[base + i + 1] === 1;
        const e = i + len;
        if (!ok && e <= L && noEmpty(i, e)) {
          if (j === k - 1) ok = bwd[k * W2 + e] === 1;
          else ok = e < L && line[e] !== F && bwd[next + e + 1] === 1;
        }
        bwd[base + i] = ok ? 1 : 0;
      }
    }
    const canEmpty = this.canEmpty;
    canEmpty.fill(0, 0, L);
    for (let c = 0; c < L; c++) {
      if (line[c] === F) continue;
      for (let j = 0; j <= k; j++) {
        if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) {
          canEmpty[c] = 1;
          break;
        }
      }
    }
    const fillMark = this.fillMark;
    fillMark.fill(0, 0, L + 1);
    for (let j = 0; j < k; j++) {
      const len = clue[j];
      for (let s = 0; s + len <= L; s++) {
        if (!noEmpty(s, s + len)) continue;
        const left =
          j === 0
            ? fwd[s] === 1
            : s >= 1 && line[s - 1] !== F && fwd[j * W1 + s - 1] === 1;
        if (!left) continue;
        const e = s + len;
        const right =
          j === k - 1
            ? bwd[k * W2 + e] === 1
            : e < L && line[e] !== F && bwd[(j + 1) * W2 + e + 1] === 1;
        if (!right) continue;
        fillMark[s]++;
        fillMark[e]--;
      }
    }
    let run = 0;
    for (let c = 0; c < L; c++) {
      run += fillMark[c];
      const f = run > 0;
      const e = canEmpty[c] === 1;
      if (!f && !e) return false;
      out[c] = f && e ? U : f ? F : E;
    }
    return true;
  }

  // Line solving to a fixed point on `grid` (changed in place). `seed` is
  // 'all' or the one row/column a trial changed, so a trial only re-solves
  // the lines it can affect. Returns 'solved', 'stuck' or 'contradiction'.
  // A count of work is kept in both the instance and the shared pool; going
  // over either limit stops the search deterministically.
  propagate(grid, seed) {
    const { W, H, p } = this;
    const rd = this.rd;
    const cd = this.cd;
    rd.fill(0);
    cd.fill(0);
    if (seed === 'all') {
      rd.fill(1);
      cd.fill(1);
    } else {
      rd[seed.row] = 1;
      cd[seed.col] = 1;
    }
    const out = this.outBuf;
    for (let more = true; more; ) {
      more = false;
      for (let y = 0; y < H; y++) {
        if (!rd[y]) continue;
        rd[y] = 0;
        const base = y * W;
        let unk = 0;
        for (let x = 0; x < W; x++) if (grid[base + x] === U) unk++;
        if (!unk) continue;
        if (++this.work > PER_INSTANCE_WORK_LIMIT || ++pool.used > GLOBAL_WORK_LIMIT) {
          this.over = true;
          return 'stuck';
        }
        const line = grid.subarray(base, base + W);
        if (!this.solveLine(line, p.rows[y], out)) return 'contradiction';
        for (let x = 0; x < W; x++) {
          if (out[x] !== line[x]) {
            grid[base + x] = out[x];
            cd[x] = 1;
            more = true;
          }
        }
      }
      for (let x = 0; x < W; x++) {
        if (!cd[x]) continue;
        cd[x] = 0;
        // lineBuf is sized to the longest side; a column is only H long,
        // so solve exactly the H-long view (a longer view would add
        // phantom cells and under-constrain the column).
        const buf = this.lineBuf.subarray(0, H);
        let unk = 0;
        for (let y = 0; y < H; y++) {
          buf[y] = grid[y * W + x];
          if (buf[y] === U) unk++;
        }
        if (!unk) continue;
        if (++this.work > PER_INSTANCE_WORK_LIMIT || ++pool.used > GLOBAL_WORK_LIMIT) {
          this.over = true;
          return 'stuck';
        }
        if (!this.solveLine(buf, p.cols[x], out)) return 'contradiction';
        for (let y = 0; y < H; y++) {
          if (out[y] !== buf[y]) {
            grid[y * W + x] = out[y];
            rd[y] = 1;
            more = true;
          }
        }
      }
    }
    for (let i = 0; i < grid.length; i++) if (grid[i] === U) return 'stuck';
    return 'solved';
  }

  // Full probing on `grid` (changed in place): line solving, then every
  // unknown cell tried filled and empty; a value that contradicts is ruled
  // out (the other value's whole propagated grid is kept), the cells both
  // trials agree on are set, and it repeats until a full pass moves nothing.
  probe(grid) {
    const { W } = this;
    let r = this.propagate(grid, 'all');
    if (r !== 'stuck' || this.over) return r;
    for (let moved = true; moved; ) {
      moved = false;
      for (let cell = 0; cell < grid.length; cell++) {
        if (grid[cell] !== U) continue;
        const y = (cell / W) | 0;
        const x = cell % W;
        const gF = grid.slice();
        gF[cell] = F;
        const sF = this.propagate(gF, { row: y, col: x });
        if (this.over) return 'stuck';
        if (sF === 'solved') {
          grid.set(gF);
          return 'solved';
        }
        const gE = grid.slice();
        gE[cell] = E;
        const sE = this.propagate(gE, { row: y, col: x });
        if (this.over) return 'stuck';
        if (sE === 'solved' && sF === 'contradiction') {
          grid.set(gE);
          return 'solved';
        }
        if (sF === 'contradiction' && sE === 'contradiction') return 'contradiction';
        let changed = false;
        if (sF === 'contradiction') {
          grid.set(gE);
          changed = true;
        } else if (sE === 'contradiction') {
          grid.set(gF);
          changed = true;
        } else {
          for (let i = 0; i < grid.length; i++) {
            if (grid[i] === U && gF[i] !== U && gF[i] === gE[i]) {
              grid[i] = gF[i];
              changed = true;
            }
          }
          if (changed) {
            const s = this.propagate(grid, 'all');
            if (this.over) return 'stuck';
            if (s !== 'stuck') return s;
          }
        }
        if (changed) moved = true;
      }
    }
    return 'stuck';
  }

  // The unknown cell to branch on: the first unknown cell of the line
  // (row or column) with the fewest unknown cells.
  branchCell(grid) {
    const { W, H } = this;
    let best = -1;
    let bestCount = Infinity;
    for (let y = 0; y < H; y++) {
      let n = 0;
      let first = -1;
      for (let x = 0; x < W; x++) {
        if (grid[y * W + x] === U) {
          n++;
          if (first < 0) first = y * W + x;
        }
      }
      if (n > 0 && n < bestCount) {
        bestCount = n;
        best = first;
      }
    }
    for (let x = 0; x < W; x++) {
      let n = 0;
      let first = -1;
      for (let y = 0; y < H; y++) {
        if (grid[y * W + x] === U) {
          n++;
          if (first < 0) first = y * W + x;
        }
      }
      if (n > 0 && n < bestCount) {
        bestCount = n;
        best = first;
      }
    }
    return best;
  }

  // Whether a full grid satisfies every clue.
  verifyFull(grid) {
    const { W, H, p } = this;
    for (let y = 0; y < H; y++) {
      const clue = [];
      let run = 0;
      for (let x = 0; x < W; x++) {
        if (grid[y * W + x] === F) run++;
        else if (run) {
          clue.push(run);
          run = 0;
        }
      }
      if (run) clue.push(run);
      const want = p.rows[y];
      if (clue.length !== want.length || clue.some((v, i) => v !== want[i])) return false;
    }
    for (let x = 0; x < W; x++) {
      const clue = [];
      let run = 0;
      for (let y = 0; y < H; y++) {
        if (grid[y * W + x] === F) run++;
        else if (run) {
          clue.push(run);
          run = 0;
        }
      }
      if (run) clue.push(run);
      const want = p.cols[x];
      if (clue.length !== want.length || clue.some((v, i) => v !== want[i])) return false;
    }
    return true;
  }

  dfs(grid) {
    if (this.over) return null;
    const st = this.probe(grid);
    if (this.over) {
      this.best = grid.slice();
      return null;
    }
    if (st === 'contradiction') return null;
    if (st === 'solved') return this.verifyFull(grid) ? grid : null;
    this.best = grid.slice();
    const cell = this.branchCell(grid);
    if (cell < 0) return null;
    for (const v of [F, E]) {
      const g = grid.slice();
      g[cell] = v;
      const r = this.dfs(g);
      if (r) return r;
      if (this.over) return null;
    }
    return null;
  }

  solve() {
    const grid = new Int8Array(this.W * this.H);
    const sol = this.dfs(grid);
    // Unsolved: answer with the best partial grid seen (unknowns empty), so
    // the instance is still answered in format.
    return sol ?? this.best ?? grid;
  }
}

function gridText(p, grid) {
  const rows = [];
  for (let y = 0; y < p.height; y++) {
    let s = '';
    for (let x = 0; x < p.width; x++) s += grid[y * p.width + x] === F ? '#' : '.';
    rows.push(s);
  }
  return rows.join('\n') + '\n';
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Read every instance first, then solve smallest first so the easy ones are
// banked before the shared work pool runs out on the hard ones.
const jobs = [];
for (const id of readdirSync(I).sort()) {
  try {
    const p = readPuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
    jobs.push({ id, p });
  } catch {
    // An unreadable instance cannot be sized, so it cannot be answered.
  }
}
jobs.sort((a, b) => a.p.width * a.p.height - b.p.width * b.p.height || (a.id < b.id ? -1 : 1));

for (const { id, p } of jobs) {
  let grid;
  try {
    grid = new Solver(p).solve();
  } catch {
    grid = new Int8Array(p.width * p.height);
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(p, grid));
}
