// bits.js: arithmetic on numbers that are not known yet.
//
// A Num is a number that depends on the future, together with the smallest and
// largest value it could ever take. Tracking the range keeps every circuit as narrow
// as it can be, and it means a Hindsight number can never overflow: results simply
// grow the wires they need.
//
// It can be written two ways, and either can be missing until somebody asks:
//   bits    two's complement, lowest first. Good for multiplying and hashing.
//   ladder  one wire per step: "at least lo+1", "at least lo+2", ... Good for
//           counting and comparing, and only used for numbers with a small range.

import * as int from './int.js';
import { FALSE, TRUE } from './circuit.js';

const LADDER = 64; // longest ladder worth building
const LADDER_COST = 640; // largest single ladder addition worth building

export class Num {
  constructor(bits, lo, hi, ladder = null, home = null) {
    this.wires = bits;
    this.lo = lo;
    this.hi = hi;
    this.ladder = ladder;
    this.home = home;
  }

  get bits() {
    if (this.wires === null) this.wires = this.home.ladderToBits(this);
    return this.wires;
  }
}

export class Bits {
  constructor(circuit) {
    this.circuit = circuit;
    this.equalities = new Map();
  }

  /** A known number, dressed as wires. */
  lift(value) {
    if (value instanceof Num) return value;
    const w = int.width(value, value);
    const bits = [];
    for (let i = 0; i < w; i++) bits.push(int.bit(value, i));
    return new Num(bits, value, value);
  }

  /** Wrap a ladder as a number, dropping steps that are already settled. */
  climb(steps, lo) {
    let from = 0;
    let to = steps.length;
    while (from < to && steps[from] === TRUE) from++;
    while (to > from && steps[to - 1] === FALSE) to--;
    lo = int.add(lo, from);
    if (from === to) return lo;
    return new Num(null, lo, int.add(lo, to - from), steps.slice(from, to), this);
  }

  /** true counts as 1, false as 0. */
  fromBool(wire) {
    return this.climb([wire], 0);
  }

  /** Is this number at least k? Only for numbers that have a ladder. */
  atLeast(num, k) {
    if (k <= num.lo) return TRUE;
    if (k > num.hi) return FALSE;
    return num.ladder[int.sub(k, num.lo) - 1];
  }

  /** The number as a ladder, if it is known or already has one. */
  asLadder(value) {
    if (!(value instanceof Num)) return new Num(null, value, value, [], this);
    return value.ladder ? value : null;
  }

  ladderToBits(num) {
    const w = int.width(num.lo, num.hi);
    const { circuit } = this;
    const bits = [];
    for (let i = 0; i < w; i++) {
      const runs = [];
      let start = null;
      for (let k = num.lo; k <= num.hi + 1; k++) {
        const on = k <= num.hi && int.bit(k, i) === 1;
        if (on && start === null) start = k;
        if (!on && start !== null) {
          runs.push(circuit.and(this.atLeast(num, start), this.atLeast(num, k) ^ 1));
          start = null;
        }
      }
      bits.push(circuit.orAll(runs));
    }
    return bits;
  }

  /** Wrap wires as a number, trimming to the range. Settled numbers come back plain. */
  make(bits, lo, hi) {
    if (lo === hi) return lo;
    const w = int.width(lo, hi);
    const out = new Array(w);
    const sign = bits[bits.length - 1];
    let known = true;
    for (let i = 0; i < w; i++) {
      out[i] = i < bits.length ? bits[i] : sign;
      if (out[i] > TRUE) known = false;
    }
    if (lo >= 0) out[w - 1] = FALSE;
    else if (hi < 0) out[w - 1] = TRUE;
    if (known) return this.read(out);
    return new Num(out, lo, hi);
  }

  read(bits) {
    let value = 0;
    for (let i = 0; i < bits.length - 1; i++) if (bits[i] === TRUE) value = int.add(value, int.shl(1, i));
    if (bits[bits.length - 1] === TRUE) value = int.sub(value, int.shl(1, bits.length - 1));
    return value;
  }

  at(num, i) {
    return i < num.bits.length ? num.bits[i] : num.bits[num.bits.length - 1];
  }

  /**
   * A brand new unknown between lo and hi. Returns the number, the check that keeps
   * it in range, and how to translate between its wires and an ordinary number.
   */
  unknown(lo, hi) {
    if (lo === hi) return { num: lo, inside: TRUE, inputs: [], decode: () => lo, encode: () => [] };
    const span = int.sub(hi, lo);
    if (span < LADDER) {
      const ladder = [];
      for (let i = 0; i < span; i++) ladder.push(this.circuit.input());
      const steps = ladder.slice(1).map((wire, i) => this.circuit.and(wire, ladder[i] ^ 1) ^ 1);
      return {
        num: new Num(null, lo, hi, ladder, this),
        inside: this.circuit.andAll(steps),
        inputs: ladder,
        decode: (read) => ladder.reduce((value, wire) => value + (read(wire) ? 1 : 0), lo),
        encode: (value) => ladder.map((_, i) => value > lo + i),
      };
    }
    const w = int.width(lo, hi);
    const bits = [];
    for (let i = 0; i < w; i++) bits.push(this.circuit.input());
    if (lo >= 0) bits[w - 1] = FALSE;
    else if (hi < 0) bits[w - 1] = TRUE;
    const num = new Num(bits, lo, hi);
    // The range check is built against the full span of the wires, not the promised one.
    const raw = new Num(bits, lo >= 0 ? 0 : int.neg(int.shl(1, w - 1)), hi < 0 ? -1 : int.sub(int.shl(1, w - 1), 1));
    const inside = this.circuit.and(this.le(lo, raw), this.le(raw, hi));
    return {
      num,
      inside,
      inputs: bits.filter((wire) => wire > TRUE),
      decode: (read) => {
        const value = this.read(bits.map((wire) => (wire > TRUE ? (read(wire) ? TRUE : FALSE) : wire)));
        return value < lo ? lo : value > hi ? hi : value;
      },
      encode: (value) => bits.map((wire, i) => [wire, int.bit(value, i) === 1]).filter(([wire]) => wire > TRUE).map(([, on]) => on),
    };
  }

  // ------------------------------------------------------------- comparison

  eq(a, b) {
    const { circuit } = this;
    const la = this.asLadder(a);
    const lb = this.asLadder(b);
    if (la && lb && (a instanceof Num || b instanceof Num)) {
      if (la.hi < lb.lo || lb.hi < la.lo) return FALSE;
      const same = [];
      const top = int.max(la.hi, lb.hi);
      for (let k = int.min(la.lo, lb.lo) + 1; k <= top; k++) {
        const s = circuit.xor(this.atLeast(la, k), this.atLeast(lb, k)) ^ 1;
        if (s === FALSE) return FALSE;
        // Against a known number only the two steps around it matter.
        if (s !== TRUE && (la.lo !== la.hi || k === la.lo || k === la.lo + 1) && (lb.lo !== lb.hi || k === lb.lo || k === lb.lo + 1)) same.push(s);
      }
      return circuit.andAll(same);
    }
    a = this.lift(a);
    b = this.lift(b);
    if (a.hi < b.lo || b.hi < a.lo) return FALSE;
    const w = Math.max(a.bits.length, b.bits.length);
    const same = [];
    for (let i = 0; i < w; i++) {
      const s = circuit.xor(this.at(a, i), this.at(b, i)) ^ 1;
      if (s === FALSE) return FALSE;
      if (s !== TRUE) same.push(s);
    }
    same.sort((p, q) => p - q);
    return circuit.andAll(same);
  }

  lt(a, b) {
    const { circuit } = this;
    const la = this.asLadder(a);
    const lb = this.asLadder(b);
    if (la && lb) {
      if (la.hi < lb.lo) return TRUE;
      if (la.lo >= lb.hi) return FALSE;
      // b <= a means: every step b has climbed, a has climbed too.
      const steps = [];
      for (let k = int.max(la.lo, lb.lo) + 1; k <= lb.hi; k++) {
        steps.push(circuit.and(this.atLeast(lb, k), this.atLeast(la, k) ^ 1) ^ 1);
        if (k > la.hi) break;
      }
      if (la.lo < lb.lo) steps.push(this.atLeast(la, lb.lo));
      return circuit.andAll(steps) ^ 1;
    }
    a = this.lift(a);
    b = this.lift(b);
    if (a.hi < b.lo) return TRUE;
    if (a.lo >= b.hi) return FALSE;
    const w = Math.max(a.bits.length, b.bits.length);
    let less = FALSE;
    for (let i = 0; i < w - 1; i++) less = circuit.maj(this.at(a, i) ^ 1, this.at(b, i), less);
    return circuit.maj(this.at(a, w - 1), this.at(b, w - 1) ^ 1, less);
  }

  le(a, b) {
    return this.lt(b, a) ^ 1;
  }

  // ------------------------------------------------------------- arithmetic

  add(a, b, carry = FALSE) {
    const la = this.asLadder(a);
    const lb = this.asLadder(b);
    if (la && lb && carry === FALSE) {
      const p = la.ladder.length;
      const q = lb.ladder.length;
      if (p + q < LADDER && p * q <= LADDER_COST) return this.climb(this.circuit.addLadders(la.ladder, lb.ladder), int.add(la.lo, lb.lo));
    }
    a = this.lift(a);
    b = this.lift(b);
    const lo = int.add(a.lo, b.lo);
    const hi = int.add(a.hi, b.hi);
    return this.make(this.ripple(a, b, carry, int.width(lo, hi)), lo, hi);
  }

  sub(a, b) {
    const flippedLadder = b instanceof Num && b.ladder && this.asLadder(a) && this.neg(b);
    if (flippedLadder && b.ladder.length + this.asLadder(a).ladder.length < LADDER) return this.add(a, flippedLadder);
    a = this.lift(a);
    b = this.lift(b);
    const lo = int.sub(a.lo, b.hi);
    const hi = int.sub(a.hi, b.lo);
    const flipped = new Num(b.bits.map((w) => w ^ 1), 0, 0);
    return this.make(this.ripple(a, flipped, TRUE, int.width(lo, hi)), lo, hi);
  }

  neg(a) {
    if (int.isInt(a)) return int.neg(a);
    if (a.ladder) return this.climb(a.ladder.map((wire) => wire ^ 1).reverse(), int.neg(a.hi));
    return this.sub(0, a);
  }

  ripple(a, b, carry, w) {
    const { circuit } = this;
    const out = [];
    for (let i = 0; i < w; i++) {
      const p = this.at(a, i);
      const q = this.at(b, i);
      out.push(circuit.xor(circuit.xor(p, q), carry));
      carry = circuit.maj(p, q, carry);
    }
    return out;
  }

  /** Add up many numbers at once, column by column, the way you would on paper. */
  sum(list) {
    let constant = 0;
    let lo = 0;
    let hi = 0;
    const ladders = list.map((item) => this.asLadder(item));
    if (ladders.every((l) => l !== null)) {
      const span = ladders.reduce((total, l) => total + l.ladder.length, 0);
      if (span < 2 * LADDER) {
        const base = ladders.reduce((total, l) => int.add(total, l.lo), 0);
        let row = ladders.map((l) => l.ladder).filter((l) => l.length > 0);
        while (row.length > 1) {
          row.sort((p, q) => p.length - q.length);
          const next = [];
          for (let i = 0; i < row.length; i += 2) next.push(i + 1 < row.length ? this.circuit.addLadders(row[i], row[i + 1]) : row[i]);
          row = next;
        }
        return this.climb(row.length ? row[0] : [], base);
      }
    }
    const columns = [];
    const put = (wire, i) => {
      if (wire === FALSE) return;
      if (wire === TRUE) constant = int.add(constant, int.shl(1, i));
      else (columns[i] ||= []).push(wire);
    };
    for (const item of list) {
      const num = this.lift(item);
      lo = int.add(lo, num.lo);
      hi = int.add(hi, num.hi);
      const top = num.bits.length - 1;
      for (let i = 0; i < top; i++) put(num.bits[i], i);
      // The sign wire counts for -2^top, which is (1 - sign) * 2^top - 2^top.
      if (num.bits[top] !== FALSE) {
        put(num.bits[top] ^ 1, top);
        constant = int.sub(constant, int.shl(1, top));
      }
    }
    return this.columnsToNum(columns, constant, lo, hi);
  }

  columnsToNum(columns, constant, lo, hi) {
    const { circuit } = this;
    const w = int.width(lo, hi);
    for (let i = 0; i < w; i++) {
      const column = (columns[i] ||= []);
      while (column.length > 2) {
        const a = column.shift();
        const b = column.shift();
        const c = column.shift();
        const s = circuit.xor(circuit.xor(a, b), c);
        if (s !== FALSE) column.push(s);
        const carry = circuit.maj(a, b, c);
        if (carry !== FALSE && i + 1 < w) (columns[i + 1] ||= []).push(carry);
      }
    }
    const row = (k) => {
      const bits = [];
      for (let i = 0; i < w; i++) bits.push(columns[i][k] ?? FALSE);
      return new Num(bits, 0, 0);
    };
    const wide = (v) => {
      const bits = [];
      for (let i = 0; i < w; i++) bits.push(int.bit(v, i));
      return new Num(bits, 0, 0);
    };
    let bits = this.ripple(row(0), row(1), FALSE, w);
    if (constant !== 0) bits = this.ripple(new Num(bits, 0, 0), wide(constant), FALSE, w);
    return this.make(bits, lo, hi);
  }

  mul(a, b) {
    if (a === 0 || b === 0) return 0;
    if (a === 1) return b;
    if (b === 1) return a;
    if (int.isInt(a)) [a, b] = [b, a];
    if (int.isInt(b) && a.ladder && a.ladder.length * Number(int.abs(b)) < LADDER) {
      const steps = a.ladder.flatMap((wire) => new Array(Number(int.abs(b))).fill(wire));
      const scaled = this.climb(steps, int.mul(a.lo, int.abs(b)));
      return b < 0 ? this.neg(scaled) : scaled;
    }
    a = this.lift(a);
    b = this.lift(b);
    const corners = [int.mul(a.lo, b.lo), int.mul(a.lo, b.hi), int.mul(a.hi, b.lo), int.mul(a.hi, b.hi)];
    const lo = corners.reduce(int.min);
    const hi = corners.reduce(int.max);
    const w = int.width(lo, hi);
    const { circuit } = this;
    // Work modulo 2^w: sign wires are extended far enough to come out right.
    if (a.lo >= 0 && b.lo >= 0) {
      const columns = [];
      let constant = 0;
      for (let i = 0; i < a.bits.length; i++) {
        for (let j = 0; j < b.bits.length && i + j < w; j++) {
          const p = circuit.and(a.bits[i], b.bits[j]);
          if (p === TRUE) constant = int.add(constant, int.shl(1, i + j));
          else if (p !== FALSE) (columns[i + j] ||= []).push(p);
        }
      }
      return this.columnsToNum(columns, constant, lo, hi);
    }
    // Signed: split off the sign wire of b, which counts negatively.
    const top = b.bits.length - 1;
    const rows = [];
    for (let j = 0; j <= top; j++) {
      const gate = b.bits[j];
      if (gate === FALSE) continue;
      const bits = new Array(j).fill(FALSE);
      for (const wire of a.bits) bits.push(circuit.and(wire, gate));
      const row = new Num(bits, int.min(0, int.shl(a.lo, j)), int.max(0, int.shl(a.hi, j)));
      rows.push(j === top ? this.neg(row) : row);
    }
    const total = this.lift(this.sum(rows));
    return this.make(total.bits, lo, hi);
  }

  /** Long division for numbers that are not negative. */
  divideUnsigned(a, b) {
    const { circuit } = this;
    const n = a.bits.length - 1;
    const quotient = new Array(n + 1).fill(FALSE);
    let rest = 0;
    for (let i = n - 1; i >= 0; i--) {
      const r = this.lift(rest);
      const bits = [a.bits[i], ...r.bits];
      rest = this.make(bits, 0, int.min(int.add(int.mul(r.hi, 2), 1), int.shr(a.hi, i)));
      const fits = this.le(b, rest);
      quotient[i] = fits;
      const less = this.lift(this.sub(rest, b));
      const kept = this.lift(rest);
      const w = Math.max(less.bits.length, kept.bits.length);
      const next = [];
      for (let k = 0; k < w; k++) next.push(circuit.ite(fits, this.at(less, k), this.at(kept, k)));
      next.push(FALSE);
      rest = this.make(next, 0, int.max(0, int.min(kept.hi, int.sub(b.hi, 1))));
    }
    return { quotient: this.make(quotient, 0, int.div(a.hi, int.max(1, b.lo))), rest };
  }

  /** Division rounding down, and the matching remainder. The divisor must not be 0. */
  divmod(a, b) {
    if (int.isInt(b) && a instanceof Num && a.ladder) {
      const table = (f) => {
        const options = [];
        for (let k = a.lo; k <= a.hi; k++) options.push({ guard: this.eq(a, k), value: f(k) });
        return this.oneOf(options);
      };
      return { quotient: table((k) => int.div(k, b)), rest: table((k) => int.mod(k, b)) };
    }
    a = this.lift(a);
    b = this.lift(b);
    if (b.lo === b.hi && b.lo > 0 && int.and(b.lo, int.sub(b.lo, 1)) === 0) {
      const k = int.bitLength(b.lo) - 1;
      const low = [];
      for (let i = 0; i < k; i++) low.push(this.at(a, i));
      low.push(FALSE);
      const top = a.bits.slice(k);
      return {
        quotient: this.make(top.length ? top : [this.at(a, k)], int.div(a.lo, b.lo), int.div(a.hi, b.lo)),
        rest: a.lo >= 0 && a.hi < b.lo ? this.make(a.bits, a.lo, a.hi) : this.make(low, 0, int.sub(b.lo, 1)),
      };
    }
    if (b.hi < 0) {
      // a / b = -a / -b, and the remainder flips sign with the divisor.
      const flipped = this.divmod(this.neg(a), this.neg(b));
      return { quotient: flipped.quotient, rest: this.neg(flipped.rest) };
    }
    if (b.lo < 0) {
      const negative = this.lt(b, 0);
      const size = this.lift(this.ite(negative, this.neg(b), b));
      const magnitude = this.make(size.bits, 0, int.max(int.neg(b.lo), b.hi));
      const up = this.divmod(this.ite(negative, this.neg(a), a), magnitude);
      return { quotient: up.quotient, rest: this.ite(negative, this.neg(up.rest), up.rest) };
    }
    if (a.lo >= 0) return this.divideUnsigned(a, b);
    // For negative a: floor(a / b) = -1 - floor((-1 - a) / b)
    const negative = this.lt(a, 0);
    const flip = (x) => this.sub(-1, x);
    const size = this.lift(this.ite(negative, flip(a), a));
    const safe = new Num([...size.bits, FALSE], int.max(0, size.lo), int.max(0, size.hi));
    const { quotient, rest } = this.divideUnsigned(safe, b);
    const q = this.ite(negative, flip(quotient), quotient);
    const r = this.ite(negative, this.sub(this.sub(b, 1), rest), rest);
    const wide = this.lift(r);
    return { quotient: q, rest: this.make(wide.bits, 0, int.max(0, int.sub(b.hi, 1))) };
  }

  // ------------------------------------------------------------- bit tricks

  bitwise(op, a, b) {
    a = this.lift(a);
    b = this.lift(b);
    const w = Math.max(a.bits.length, b.bits.length);
    const bits = [];
    for (let i = 0; i < w; i++) bits.push(this.circuit[op](this.at(a, i), this.at(b, i)));
    let lo = int.neg(int.shl(1, w - 1));
    let hi = int.sub(int.shl(1, w - 1), 1);
    if (op === 'and') {
      if (a.lo >= 0 || b.lo >= 0) lo = 0;
      if (a.lo >= 0 && b.lo >= 0) hi = int.min(a.hi, b.hi);
      else if (a.lo >= 0) hi = a.hi;
      else if (b.lo >= 0) hi = b.hi;
    } else if (a.lo >= 0 && b.lo >= 0) {
      lo = 0;
      hi = int.sub(int.shl(1, Math.max(int.bitLength(a.hi), int.bitLength(b.hi))), 1);
    }
    return this.make(bits, lo, hi);
  }

  not(a) {
    a = this.lift(a);
    return this.make(a.bits.map((w) => w ^ 1), int.not(a.hi), int.not(a.lo));
  }

  shl(a, n) {
    if (int.isInt(n)) {
      a = this.lift(a);
      return this.make([...new Array(Number(n)).fill(FALSE), ...a.bits], int.shl(a.lo, n), int.shl(a.hi, n));
    }
    let out = a;
    for (let i = 0; i < n.bits.length - 1; i++) out = this.ite(n.bits[i], this.shl(out, 2 ** i), out);
    return this.clamp(out, int.min(this.lift(a).lo, int.shl(this.lift(a).lo, n.hi)), int.max(this.lift(a).hi, int.shl(this.lift(a).hi, n.hi)));
  }

  shr(a, n) {
    if (int.isInt(n)) return this.divmod(a, int.shl(1, n)).quotient;
    let out = a;
    for (let i = 0; i < n.bits.length - 1; i++) out = this.ite(n.bits[i], this.shr(out, 2 ** i), out);
    return out;
  }

  clamp(num, lo, hi) {
    const n = this.lift(num);
    return this.make(n.bits, int.max(lo, n.lo), int.min(hi, n.hi));
  }

  // --------------------------------------------------------------- choosing

  ite(c, a, b) {
    if (c === TRUE) return a;
    if (c === FALSE) return b;
    if (a === b) return a;
    const la = this.asLadder(a);
    const lb = this.asLadder(b);
    if (la && lb) {
      const lo = int.min(la.lo, lb.lo);
      const hi = int.max(la.hi, lb.hi);
      if (int.sub(hi, lo) < LADDER) {
        const steps = [];
        for (let k = lo + 1; k <= hi; k++) steps.push(this.circuit.ite(c, this.atLeast(la, k), this.atLeast(lb, k)));
        return this.climb(steps, lo);
      }
    }
    a = this.lift(a);
    b = this.lift(b);
    const w = Math.max(a.bits.length, b.bits.length);
    const bits = [];
    for (let i = 0; i < w; i++) bits.push(this.circuit.ite(c, this.at(a, i), this.at(b, i)));
    return this.make(bits, int.min(a.lo, b.lo), int.max(a.hi, b.hi));
  }

  /** Exactly one of the guards is true; give back the number that goes with it. */
  oneOf(options) {
    let lo = null;
    let hi = null;
    const ladders = options.map(({ value }) => this.asLadder(value));
    if (ladders.every((l) => l !== null)) {
      lo = ladders.map((l) => l.lo).reduce(int.min);
      hi = ladders.map((l) => l.hi).reduce(int.max);
      if (lo === hi) return lo;
      if (int.sub(hi, lo) < LADDER) {
        const steps = [];
        for (let k = lo + 1; k <= hi; k++) steps.push(this.circuit.orAll(options.map(({ guard }, i) => this.circuit.and(guard, this.atLeast(ladders[i], k))).filter((w) => w !== FALSE)));
        return this.climb(steps, lo);
      }
      lo = hi = null;
    }
    const nums = options.map(({ guard, value }) => {
      const num = this.lift(value);
      lo = lo === null ? num.lo : int.min(lo, num.lo);
      hi = hi === null ? num.hi : int.max(hi, num.hi);
      return { guard, num };
    });
    if (lo === hi) return lo;
    const w = int.width(lo, hi);
    const { circuit } = this;
    const bits = [];
    for (let i = 0; i < w; i++) {
      const on = [];
      for (const { guard, num } of nums) {
        const wire = circuit.and(guard, this.at(num, i));
        if (wire !== FALSE) on.push(wire);
      }
      bits.push(circuit.orAll(on));
    }
    return this.make(bits, lo, hi);
  }
}
