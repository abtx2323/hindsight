// sat.js: the engine room. A conflict-driven clause-learning (CDCL) SAT solver.
//
// Every question a Hindsight program asks its future ends up here, as one very
// large true/false puzzle. The solver guesses, follows the consequences until a
// contradiction appears, works out which guesses were to blame, writes that down
// as a new rule, and jumps back. Each contradiction is what the playground calls
// a "collapsed timeline".
//
// What is inside: two-watched-literal propagation with blockers, separate binary
// watches, first-UIP learning with recursive minimisation, EVSIDS decisions,
// alternating focused/stable phases, target phases, rephasing, LBD-based clause
// deletion, bounded variable elimination, assumptions with failed cores, and an
// optional proof log that certify.js can check.
//
// Literals are integers: variable v is 2*v when true, 2*v+1 when false.

import { Walker } from './walk.js';

export const SAT = 1;
export const UNSAT = -1;
export const UNKNOWN = 0;

const HEADER = 3; // [size, lbd (0 = original clause), used] then the literals
const NO_REASON = -1;
const WALK = 100_000; // flips per walk

const now = typeof performance !== 'undefined' ? () => performance.now() : () => Date.now();

export class Solver {
  constructor(nVars, { proof = null, seed = 1, style = 'auto', lubyUnit = 256, stableDecay = 0.95, rephaseEvery = 1000 } = {}) {
    this.n = nVars;
    this.style = style; // 'auto', 'stable' (good at finding answers) or 'focused' (good at proving there are none)
    this.lubyUnit = lubyUnit;
    this.stableGrowth = 1 / stableDecay;
    this.rephaseEvery = rephaseEvery;
    this.ok = true;
    this.proof = proof;
    this.seed = seed;
    this.rng = seed >>> 0 || 1;

    this.vals = new Int8Array(2 * nVars); // per literal: 1 true, -1 false, 0 open
    this.level = new Int32Array(nVars);
    this.reason = new Int32Array(nVars).fill(NO_REASON);
    this.trail = new Int32Array(nVars + 1);
    this.trailSize = 0;
    this.qhead = 0;
    this.lim = []; // trail size at each decision

    this.mem = new Int32Array(1 << 16);
    this.memTop = 1; // clause reference 0 is never used
    this.originals = [];
    this.pairs = []; // two-literal rules
    this.learnts = [];
    this.walker = null;
    this.wasted = 0;

    this.wdat = new Array(2 * nVars);
    this.wlen = new Int32Array(2 * nVars);
    this.bdat = new Array(2 * nVars);
    this.blen = new Int32Array(2 * nVars);
    const empty = new Int32Array(0);
    for (let i = 0; i < 2 * nVars; i++) {
      this.wdat[i] = empty;
      this.bdat[i] = empty;
    }

    this.activity = new Float64Array(nVars);
    this.varInc = 1;
    this.heap = new Int32Array(nVars);
    this.heapPos = new Int32Array(nVars).fill(-1);
    this.heapSize = 0;

    this.phase = new Int8Array(nVars).fill(1); // 1 = try false first
    this.target = new Int8Array(nVars); // 0 unset, else 1 true / -1 false
    this.best = new Int8Array(nVars);
    this.targetSize = 0;
    this.bestSize = 0;

    this.seen = new Int8Array(nVars);
    this.stack = new Int32Array(nVars + 1);
    this.stamp = new Int32Array(nVars + 2);
    this.stampId = 0;
    this.model = null;
    this.core = null;

    this.conflicts = 0;
    this.decisions = 0;
    this.propagations = 0;
    this.restarts = 0;

    this.stable = style !== 'focused';
    this.fastLbd = 0;
    this.slowLbd = 0;
    this.nextReduce = 2000;
    this.reductions = 0;
    this.modeLimit = style === 'auto' ? 3000 : Infinity;
    this.modeCount = 0;
    this.nextRephase = rephaseEvery;
    this.rephases = 0;
    this.lubyIndex = 1;
    this.sinceRestart = 0;
    this.started = false;
  }

  random() {
    let x = this.rng;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rng = x >>> 0;
    return this.rng;
  }

  // ---------------------------------------------------------------- clauses

  /** Add a clause. Returns false once the formula is known to be impossible. */
  addClause(input) {
    if (!this.ok) return false;
    if (this.lim.length) this.backtrack(0);
    const lits = Array.from(input).sort((a, b) => a - b);
    const out = [];
    let previous = -1;
    for (const lit of lits) {
      if (this.vals[lit] > 0 || lit === (previous ^ 1)) return true;
      if (this.vals[lit] < 0 || lit === previous) continue;
      out.push(lit);
      previous = lit;
    }
    if (this.proof && out.length !== lits.length) this.proof.push(out.slice());
    if (out.length === 0) return (this.ok = false);
    if (out.length === 1) {
      this.enqueue(out[0], NO_REASON);
      if (this.propagate() !== 0) return (this.ok = false);
      return true;
    }
    if (out.length === 2) {
      this.attachBinary(out[0], out[1]);
      this.pairs.push(out);
    } else this.originals.push(this.store(out, 0));
    this.walker = null; // it was built for the old set of rules
    return true;
  }

  store(lits, lbd) {
    const size = lits.length;
    const need = this.memTop + HEADER + size;
    if (need > this.mem.length) {
      const bigger = new Int32Array(Math.max(need, this.mem.length * 2));
      bigger.set(this.mem.subarray(0, this.memTop));
      this.mem = bigger;
    }
    const c = this.memTop;
    const mem = this.mem;
    mem[c] = size;
    mem[c + 1] = lbd;
    mem[c + 2] = 2;
    for (let i = 0; i < size; i++) mem[c + HEADER + i] = lits[i];
    this.memTop = need;
    this.watch(lits[0] ^ 1, lits[1], c);
    this.watch(lits[1] ^ 1, lits[0], c);
    return c;
  }

  watch(lit, blocker, c) {
    let list = this.wdat[lit];
    const n = this.wlen[lit];
    if (n + 2 > list.length) {
      const bigger = new Int32Array(n < 4 ? 8 : n * 2);
      bigger.set(list);
      this.wdat[lit] = list = bigger;
    }
    list[n] = blocker;
    list[n + 1] = c;
    this.wlen[lit] = n + 2;
  }

  attachBinary(a, b) {
    this.pushBinary(a ^ 1, b);
    this.pushBinary(b ^ 1, a);
  }

  pushBinary(when, then) {
    let list = this.bdat[when];
    const n = this.blen[when];
    if (n + 1 > list.length) {
      const bigger = new Int32Array(n < 2 ? 4 : n * 2);
      bigger.set(list);
      this.bdat[when] = list = bigger;
    }
    list[n] = then;
    this.blen[when] = n + 1;
  }

  // ------------------------------------------------------------ propagation

  enqueue(lit, reason) {
    const v = lit >> 1;
    this.vals[lit] = 1;
    this.vals[lit ^ 1] = -1;
    this.level[v] = this.lim.length;
    this.reason[v] = reason;
    this.trail[this.trailSize++] = lit;
  }

  /**
   * Follow every consequence of the current guesses. Returns 0 when nothing broke,
   * a positive clause reference for a broken clause, or -1 when a two-literal
   * clause broke (its literals are then in conflictA and conflictB).
   */
  propagate() {
    const vals = this.vals;
    const trail = this.trail;
    const level = this.level;
    const reason = this.reason;
    const mem = this.mem;
    const depth = this.lim.length;
    let head = this.qhead;
    let size = this.trailSize;
    const start = head;

    while (head < size) {
      const p = trail[head++];
      const notP = p ^ 1;

      const bins = this.bdat[p];
      for (let i = 0, n = this.blen[p]; i < n; i++) {
        const q = bins[i];
        const value = vals[q];
        if (value > 0) continue;
        if (value < 0) {
          this.conflictA = notP;
          this.conflictB = q;
          this.qhead = this.trailSize = size;
          this.propagations += head - start;
          return -1;
        }
        const v = q >> 1;
        vals[q] = 1;
        vals[q ^ 1] = -1;
        level[v] = depth;
        reason[v] = -2 - notP;
        trail[size++] = q;
      }

      const list = this.wdat[p];
      const n = this.wlen[p];
      let i = 0;
      let j = 0;
      while (i < n) {
        const blocker = list[i];
        const c = list[i + 1];
        i += 2;
        if (vals[blocker] > 0) {
          list[j] = blocker;
          list[j + 1] = c;
          j += 2;
          continue;
        }
        const base = c + HEADER;
        const other = mem[base] ^ mem[base + 1] ^ notP;
        const otherValue = vals[other];
        if (otherValue > 0) {
          list[j] = other;
          list[j + 1] = c;
          j += 2;
          continue;
        }
        const end = base + mem[c];
        let k = base + 2;
        while (k < end && vals[mem[k]] < 0) k++;
        if (k < end) {
          const q = mem[k];
          mem[base] = other;
          mem[base + 1] = q;
          mem[k] = notP;
          this.watch(q ^ 1, other, c);
          continue;
        }
        list[j] = other;
        list[j + 1] = c;
        j += 2;
        if (otherValue < 0) {
          while (i < n) list[j++] = list[i++];
          this.wlen[p] = j;
          this.qhead = this.trailSize = size;
          this.propagations += head - start;
          return c;
        }
        mem[base] = other;
        mem[base + 1] = notP;
        const v = other >> 1;
        vals[other] = 1;
        vals[other ^ 1] = -1;
        level[v] = depth;
        reason[v] = c;
        trail[size++] = other;
      }
      this.wlen[p] = j;
    }
    this.qhead = head;
    this.trailSize = size;
    this.propagations += head - start;
    return 0;
  }

  backtrack(depth) {
    if (this.lim.length <= depth) return;
    const { vals, trail, phase, reason, heapPos } = this;
    const bottom = this.lim[depth];
    for (let i = this.trailSize - 1; i >= bottom; i--) {
      const lit = trail[i];
      const v = lit >> 1;
      vals[lit] = 0;
      vals[lit ^ 1] = 0;
      phase[v] = lit & 1;
      reason[v] = NO_REASON;
      if (heapPos[v] < 0) this.heapInsert(v);
    }
    this.trailSize = this.qhead = bottom;
    this.lim.length = depth;
  }

  // -------------------------------------------------------------- decisions

  heapUp(i) {
    const { heap, heapPos, activity } = this;
    const v = heap[i];
    const a = activity[v];
    while (i > 0) {
      const parent = (i - 1) >> 1;
      const w = heap[parent];
      if (activity[w] >= a) break;
      heap[i] = w;
      heapPos[w] = i;
      i = parent;
    }
    heap[i] = v;
    heapPos[v] = i;
  }

  heapDown(i) {
    const { heap, heapPos, activity } = this;
    const size = this.heapSize;
    const v = heap[i];
    const a = activity[v];
    for (;;) {
      let child = 2 * i + 1;
      if (child >= size) break;
      if (child + 1 < size && activity[heap[child + 1]] > activity[heap[child]]) child++;
      const w = heap[child];
      if (activity[w] <= a) break;
      heap[i] = w;
      heapPos[w] = i;
      i = child;
    }
    heap[i] = v;
    heapPos[v] = i;
  }

  heapInsert(v) {
    const i = this.heapSize++;
    this.heap[i] = v;
    this.heapPos[v] = i;
    this.heapUp(i);
  }

  heapPop() {
    const { heap, heapPos } = this;
    const v = heap[0];
    heapPos[v] = -1;
    const last = heap[--this.heapSize];
    if (this.heapSize > 0) {
      heap[0] = last;
      heapPos[last] = 0;
      this.heapDown(0);
    }
    return v;
  }

  bump(v) {
    const { activity } = this;
    if ((activity[v] += this.varInc) > 1e100) {
      for (let i = 0; i < this.n; i++) activity[i] *= 1e-100;
      this.varInc *= 1e-100;
    }
    if (this.heapPos[v] >= 0) this.heapUp(this.heapPos[v]);
  }

  pickLiteral() {
    const { vals } = this;
    while (this.heapSize > 0) {
      const v = this.heapPop();
      if (vals[2 * v] !== 0) continue;
      if (this.stable && this.target[v] !== 0) return 2 * v + (this.target[v] < 0 ? 1 : 0);
      return 2 * v + this.phase[v];
    }
    return -1;
  }

  // --------------------------------------------------------------- learning

  analyze(conflict) {
    const { seen, level, trail, reason } = this;
    const depth = this.lim.length;
    const learnt = [0];
    const touched = [];
    let open = 0;
    let p = -1;
    let index = this.trailSize - 1;
    let c = conflict;

    const visit = (q) => {
      const v = q >> 1;
      if (seen[v] || level[v] === 0) return;
      seen[v] = 1;
      touched.push(v);
      this.bump(v);
      if (level[v] >= depth) open++;
      else learnt.push(q);
    };

    for (;;) {
      if (c === -1 && p === -1) {
        visit(this.conflictA);
        visit(this.conflictB);
      } else if (c < -1) {
        visit(-2 - c);
      } else {
        const mem = this.mem;
        if (mem[c + 1] > 0) this.refreshLbd(c);
        for (let k = c + HEADER, end = k + mem[c]; k < end; k++) if (mem[k] !== p) visit(mem[k]);
      }
      while (!seen[trail[index] >> 1]) index--;
      p = trail[index--];
      open--;
      if (open === 0) break;
      c = reason[p >> 1];
    }
    learnt[0] = p ^ 1;

    // Drop literals that the remaining ones already imply.
    if (learnt.length > 1) {
      let levels = 0;
      for (let i = 1; i < learnt.length; i++) levels |= 1 << (level[learnt[i] >> 1] & 31);
      let kept = 1;
      for (let i = 1; i < learnt.length; i++) {
        const q = learnt[i];
        if (reason[q >> 1] === NO_REASON || !this.redundant(q, levels, touched)) learnt[kept++] = q;
      }
      learnt.length = kept;
    }

    let back = 0;
    if (learnt.length > 1) {
      let at = 1;
      for (let i = 2; i < learnt.length; i++) if (level[learnt[i] >> 1] > level[learnt[at] >> 1]) at = i;
      const swap = learnt[1];
      learnt[1] = learnt[at];
      learnt[at] = swap;
      back = level[learnt[1] >> 1];
    }
    this.learntLbd = this.countLevels(learnt, 0, learnt.length);
    for (let i = 0; i < touched.length; i++) seen[touched[i]] = 0;
    this.backLevel = back;
    return learnt;
  }

  /**
   * Is this literal already implied by the others in the clause being learned?
   * seen: 1 = in the clause, 2 = known to be implied, 3 = known not to be.
   */
  redundant(lit, levels, touched) {
    const { seen, level, reason, mem } = this;
    const stack = this.stack;
    const mark = touched.length;
    let depth = 0;
    stack[depth++] = lit >> 1;
    while (depth > 0) {
      const r = reason[stack[--depth]];
      let k = 0;
      let end = 1;
      if (r > 0) {
        k = r + HEADER;
        end = k + mem[r];
      }
      for (; k < end; k++) {
        const v = (r > 0 ? mem[k] : -2 - r) >> 1;
        const mark2 = seen[v];
        if (mark2 === 1 || mark2 === 2 || level[v] === 0) continue;
        if (mark2 === 3 || reason[v] === NO_REASON || !((1 << (level[v] & 31)) & levels)) {
          for (let i = mark; i < touched.length; i++) seen[touched[i]] = 3;
          return false;
        }
        seen[v] = 2;
        touched.push(v);
        stack[depth++] = v;
      }
    }
    return true;
  }

  countLevels(lits, from, to) {
    const { stamp, level } = this;
    const id = ++this.stampId;
    let count = 0;
    for (let i = from; i < to; i++) {
      const l = level[lits[i] >> 1];
      if (stamp[l] !== id) {
        stamp[l] = id;
        count++;
      }
    }
    return count;
  }

  refreshLbd(c) {
    const { mem } = this;
    mem[c + 2] = 2;
    if (mem[c + 1] > 2) {
      const lbd = this.countLevels(mem, c + HEADER, c + HEADER + mem[c]);
      if (lbd < mem[c + 1]) mem[c + 1] = Math.max(1, lbd);
    }
  }

  learn(lits) {
    if (this.proof) this.proof.push(lits.slice());
    if (lits.length === 1) {
      this.enqueue(lits[0], NO_REASON);
    } else if (lits.length === 2) {
      this.attachBinary(lits[0], lits[1]);
      this.enqueue(lits[0], -2 - lits[1]);
    } else {
      const c = this.store(lits, Math.max(1, this.learntLbd));
      this.learnts.push(c);
      this.enqueue(lits[0], c);
    }
  }

  /** Which assumptions made `failed` impossible? */
  analyzeFinal(failed) {
    const { seen, trail, reason, level } = this;
    const core = [failed ^ 1];
    if (this.lim.length === 0) return core;
    seen[failed >> 1] = 1;
    for (let i = this.trailSize - 1; i >= this.lim[0]; i--) {
      const v = trail[i] >> 1;
      if (!seen[v]) continue;
      const r = reason[v];
      if (r === NO_REASON) {
        if (trail[i] !== (failed ^ 1)) core.push(trail[i]);
      } else if (r < -1) {
        const w = (-2 - r) >> 1;
        if (level[w] > 0) seen[w] = 1;
      } else {
        for (let k = r + HEADER, end = k + this.mem[r]; k < end; k++) {
          const w = this.mem[k] >> 1;
          if (level[w] > 0) seen[w] = 1;
        }
      }
      seen[v] = 0;
    }
    seen[failed >> 1] = 0;
    return core;
  }

  // ----------------------------------------------------------- housekeeping

  /** Forget the least useful half of what was learned. */
  reduce() {
    const { mem, reason, vals } = this;
    const locked = (c) => {
      const lit = mem[c + HEADER];
      if (vals[lit] > 0 && reason[lit >> 1] === c) return true;
      const alt = mem[c + HEADER + 1];
      return vals[alt] > 0 && reason[alt >> 1] === c;
    };
    const candidates = [];
    for (const c of this.learnts) {
      if (mem[c + 1] <= 2) continue;
      if (mem[c + 2] > 0) mem[c + 2]--;
      if (mem[c + 1] <= 6 && mem[c + 2] > 0) continue;
      if (!locked(c)) candidates.push(c);
    }
    candidates.sort((a, b) => mem[b + 1] - mem[a + 1] || mem[b] - mem[a]);
    const drop = Math.floor(candidates.length * 0.6);
    for (let i = 0; i < drop; i++) this.remove(candidates[i]);
    this.learnts = this.learnts.filter((c) => mem[c] > 0);
    this.reductions++;
    this.nextReduce = this.conflicts + 2000 + 300 * this.reductions;
    this.compact();
  }

  remove(c) {
    const { mem } = this;
    if (this.proof) {
      const lits = Array.from(mem.subarray(c + HEADER, c + HEADER + mem[c]));
      this.proof.push({ forget: lits });
    }
    this.wasted += mem[c] + HEADER;
    mem[c] = -mem[c];
  }

  /** Squeeze deleted clauses out of memory and rebuild the watch lists. */
  compact() {
    const old = this.mem;
    const next = new Int32Array(Math.max(1 << 16, Math.ceil((this.memTop - this.wasted) * 1.5)));
    let top = 1;
    const { reason, trail } = this;
    this.wlen.fill(0);
    const move = (c) => {
      const size = old[c];
      for (let i = 0; i < size + HEADER; i++) next[top + i] = old[c + i];
      const at = top;
      top += size + HEADER;
      old[c + 1] = -at; // forwarding address
      return at;
    };
    this.originals = this.originals.filter((c) => old[c] > 0).map(move);
    this.learnts = this.learnts.filter((c) => old[c] > 0).map(move);
    for (let i = 0; i < this.trailSize; i++) {
      const v = trail[i] >> 1;
      if (reason[v] > 0) reason[v] = old[reason[v]] > 0 ? -old[reason[v] + 1] : NO_REASON;
    }
    this.mem = next;
    this.memTop = top;
    this.wasted = 0;
    for (const list of [this.originals, this.learnts]) {
      for (const c of list) {
        this.watch(next[c + HEADER] ^ 1, next[c + HEADER + 1], c);
        this.watch(next[c + HEADER + 1] ^ 1, next[c + HEADER], c);
      }
    }
  }

  updateTarget() {
    // How far did we get without a contradiction? Remember the longest attempt.
    const size = this.lim.length ? this.lim[this.lim.length - 1] : this.trailSize;
    if (size > this.targetSize) {
      this.targetSize = size;
      for (let i = 0; i < size; i++) this.target[this.trail[i] >> 1] = this.trail[i] & 1 ? -1 : 1;
    }
    if (size > this.bestSize) {
      this.bestSize = size;
      for (let i = 0; i < size; i++) this.best[this.trail[i] >> 1] = this.trail[i] & 1 ? -1 : 1;
    }
  }

  /** Start over from the best attempt so far, every other time after a walk around it. */
  rephase() {
    const { phase, best, n } = this;
    for (let v = 0; v < n; v++) if (best[v]) phase[v] = best[v] < 0 ? 1 : 0;
    if (this.rephases++ % 2 === 1) {
      this.walker ||= new Walker(n, this.rules());
      const on = Uint8Array.from(phase, (p, v) => (this.vals[2 * v] !== 0 ? (this.vals[2 * v] > 0 ? 1 : 0) : 1 - p));
      this.walker.improve(on, (v) => this.vals[2 * v] !== 0, WALK, () => this.random());
      for (let v = 0; v < n; v++) phase[v] = 1 - on[v];
    }
    this.target.fill(0);
    this.targetSize = 0;
    this.bestSize = 0;
    this.nextRephase = this.conflicts + this.rephaseEvery * (this.rephases + 1);
  }

  /** The puzzle itself, without anything learned along the way. */
  rules() {
    const out = this.pairs.slice();
    for (const c of this.originals) out.push(this.mem.subarray(c + HEADER, c + HEADER + this.mem[c]));
    return out;
  }

  static luby(i) {
    // 1 1 2 1 1 2 4 1 1 2 1 1 2 4 8 ...
    let k = 1;
    while ((1 << k) - 1 < i) k++;
    while ((1 << k) - 1 !== i) {
      i -= (1 << (k - 1)) - 1;
      k = 1;
      while ((1 << k) - 1 < i) k++;
    }
    return 1 << (k - 1);
  }

  shouldRestart() {
    if (this.stable) return this.sinceRestart >= this.lubyUnit * Solver.luby(this.lubyIndex);
    return this.sinceRestart >= 2 && this.fastLbd > 1.1 * this.slowLbd;
  }

  // ----------------------------------------------------------------- solving

  /**
   * Search. Returns SAT, UNSAT, or UNKNOWN when the time or conflict budget ran out.
   * Call it again to carry on exactly where it stopped.
   */
  solve({ assumptions = [], conflictLimit = Infinity, timeLimit = Infinity } = {}) {
    this.core = null;
    this.model = null;
    if (!this.ok) {
      this.core = [];
      return UNSAT;
    }
    const stopAt = this.conflicts + conflictLimit;
    const deadline = timeLimit === Infinity ? Infinity : now() + timeLimit;
    if (!this.started) {
      this.started = true;
      // Other seeds begin with a slightly shuffled order, to end up somewhere else.
      if (this.seed !== 1) for (let v = 0; v < this.n; v++) this.activity[v] += this.random() * 1e-13;
      for (let v = 0; v < this.n; v++) if (this.heapPos[v] < 0) this.heapInsert(v);
    }

    for (;;) {
      const conflict = this.propagate();
      if (conflict !== 0) {
        this.conflicts++;
        this.sinceRestart++;
        if (this.lim.length === 0) {
          this.ok = false;
          this.core = [];
          if (this.proof) this.proof.push([]);
          return UNSAT;
        }
        if (this.stable) this.updateTarget();
        const learnt = this.analyze(conflict);
        const lbd = this.learntLbd;
        this.fastLbd += (lbd - this.fastLbd) * 0.03;
        this.slowLbd += (lbd - this.slowLbd) * 1e-4 * (this.conflicts < 1e4 ? 1e4 / (this.conflicts + 1) : 1);
        this.backtrack(this.backLevel);
        this.learn(learnt);
        this.varInc *= this.stable ? this.stableGrowth : 1 / 0.92;

        if (this.conflicts >= stopAt || ((this.conflicts & 31) === 0 && now() >= deadline)) return UNKNOWN;
        continue;
      }

      if (this.shouldRestart()) {
        if (this.stable) this.lubyIndex++;
        this.restarts++;
        this.sinceRestart = 0;
        this.fastLbd = this.slowLbd;
        if (this.stable) this.updateTarget();
        this.backtrack(0);
        if (this.conflicts >= this.modeLimit) {
          this.stable = !this.stable;
          if (this.stable) this.modeCount++;
          const share = this.stable ? 3000 : 1000;
          this.modeLimit = this.conflicts + share * (this.modeCount + 1) * (this.modeCount + 1);
          this.lubyIndex = 1;
          this.target.fill(0);
          this.targetSize = 0;
        }
        if (this.conflicts >= this.nextRephase) this.rephase();
        if (this.conflicts >= this.nextReduce) this.reduce();
        continue;
      }

      let next = -1;
      while (this.lim.length < assumptions.length) {
        const a = assumptions[this.lim.length];
        if (this.vals[a] > 0) {
          this.lim.push(this.trailSize);
        } else if (this.vals[a] < 0) {
          this.core = this.analyzeFinal(a ^ 1);
          this.backtrack(0);
          return UNSAT;
        } else {
          next = a;
          break;
        }
      }
      if (next < 0) {
        next = this.pickLiteral();
        if (next < 0) {
          this.saveModel();
          this.backtrack(0);
          return SAT;
        }
        if ((++this.decisions & 4095) === 0 && now() >= deadline) {
          this.heapInsert(next >> 1);
          return UNKNOWN;
        }
      }
      this.lim.push(this.trailSize);
      this.enqueue(next, NO_REASON);
    }
  }

  saveModel() {
    this.model = new Uint8Array(this.n);
    for (let v = 0; v < this.n; v++) this.model[v] = this.vals[2 * v] > 0 ? 1 : 0;
  }

  /** The solver's current guess for a variable, finished or not. */
  guess(v) {
    const value = this.vals[2 * v];
    if (value !== 0) return value > 0 ? 1 : 0;
    return this.phase[v] ^ 1;
  }

  /** Suggest a value to try first. */
  suggest(v, on) {
    this.phase[v] = on ? 0 : 1;
    this.target[v] = 0;
  }
}
