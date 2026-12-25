// circuit.js: programs become circuits before they become puzzles.
//
// A value that depends on the future is not a number yet. It is a bundle of wires.
// This file builds those wires: AND, XOR, IF and MAJORITY gates that are folded and
// shared on the way in, so identical sub-calculations exist only once.
//
// A wire ("literal") is an integer: gate*2, plus 1 when inverted.
// Wire 0 is always false and wire 1 is always true.

export const FALSE = 0;
export const TRUE = 1;

const INPUT = 1;
const AND = 2;
const XOR = 3;
const ITE = 4;
const MAJ = 5;
const TALLY = 6;

export class Circuit {
  constructor() {
    this.size = 1;
    this.kind = new Uint8Array(1 << 12);
    this.x = new Int32Array(1 << 12);
    this.y = new Int32Array(1 << 12);
    this.z = new Int32Array(1 << 12);
    this.table = new Int32Array(1 << 13);
    this.gates = 0;
    this.tallies = []; // definitions of TALLY gates
    this.merges = new Map();
  }

  get wires() {
    return this.size;
  }

  // ------------------------------------------------------------------ gates

  allocate(kind, x, y, z) {
    if (this.size === this.kind.length) {
      const cap = this.size * 2;
      for (const field of ['kind', 'x', 'y', 'z']) {
        const old = this[field];
        const bigger = field === 'kind' ? new Uint8Array(cap) : new Int32Array(cap);
        bigger.set(old);
        this[field] = bigger;
      }
    }
    const id = this.size++;
    this.kind[id] = kind;
    this.x[id] = x;
    this.y[id] = y;
    this.z[id] = z;
    return id;
  }

  static hash(kind, x, y, z) {
    let h = Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77) ^ Math.imul(z + kind, 0xc2b2ae3d);
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d);
    return (h ^ (h >>> 13)) >>> 0;
  }

  /** Find an identical gate, or build it. Returns a positive wire. */
  gate(kind, x, y, z) {
    if (this.gates * 2 > this.table.length) this.rehash();
    const mask = this.table.length - 1;
    let slot = Circuit.hash(kind, x, y, z) & mask;
    for (;;) {
      const id = this.table[slot];
      if (id === 0) break;
      if (this.kind[id] === kind && this.x[id] === x && this.y[id] === y && this.z[id] === z) return id * 2;
      slot = (slot + 1) & mask;
    }
    const id = this.allocate(kind, x, y, z);
    this.table[slot] = id;
    this.gates++;
    return id * 2;
  }

  rehash() {
    const table = new Int32Array(this.table.length * 2);
    const mask = table.length - 1;
    for (let id = 1; id < this.size; id++) {
      if (this.kind[id] === INPUT || this.kind[id] === TALLY) continue;
      let slot = Circuit.hash(this.kind[id], this.x[id], this.y[id], this.z[id]) & mask;
      while (table[slot] !== 0) slot = (slot + 1) & mask;
      table[slot] = id;
    }
    this.table = table;
  }

  input() {
    return this.allocate(INPUT, 0, 0, 0) * 2;
  }

  and(a, b) {
    if (a === b) return a;
    if (a > b) [a, b] = [b, a];
    if (a === FALSE || a === (b ^ 1)) return FALSE;
    if (a === TRUE) return b;
    // a AND (a AND c) = a AND c, and a AND (not a AND c) = false
    const kb = this.kind[b >> 1];
    if (kb === AND) {
      const p = this.x[b >> 1];
      const q = this.y[b >> 1];
      if (!(b & 1)) {
        if (p === a || q === a) return b;
        if (p === (a ^ 1) || q === (a ^ 1)) return FALSE;
      } else {
        if (p === (a ^ 1) || q === (a ^ 1)) return a;
        if (p === a) return this.and(a, q ^ 1);
        if (q === a) return this.and(a, p ^ 1);
      }
    }
    return this.gate(AND, a, b, 0);
  }

  or(a, b) {
    return this.and(a ^ 1, b ^ 1) ^ 1;
  }

  xor(a, b) {
    const flip = (a & 1) ^ (b & 1);
    a &= ~1;
    b &= ~1;
    if (a === b) return flip;
    if (a > b) [a, b] = [b, a];
    if (a === 0) return b ^ flip;
    return this.gate(XOR, a, b, 0) ^ flip;
  }

  ite(c, t, e) {
    if (c === TRUE) return t;
    if (c === FALSE) return e;
    if (t === e) return t;
    if (c & 1) {
      c ^= 1;
      [t, e] = [e, t];
    }
    if (t === (e ^ 1)) return this.xor(c, e);
    if (t === TRUE || t === c) return this.or(c, e);
    if (t === FALSE || t === (c ^ 1)) return this.and(c ^ 1, e);
    if (e === TRUE || e === (c ^ 1)) return this.or(c ^ 1, t);
    if (e === FALSE || e === c) return this.and(c, t);
    if (e & 1) return this.gate(ITE, c, t ^ 1, e ^ 1) ^ 1;
    return this.gate(ITE, c, t, e);
  }

  maj(a, b, c) {
    if (a > b) [a, b] = [b, a];
    if (b > c) [b, c] = [c, b];
    if (a > b) [a, b] = [b, a];
    if (a === b) return a;
    if (b === c) return b;
    if (a === (b ^ 1)) return c;
    if (b === (c ^ 1)) return a;
    if (a === FALSE) return this.and(b, c);
    if (a === TRUE) return this.or(b, c);
    if (a & 1) return this.gate(MAJ, ...[a ^ 1, b ^ 1, c ^ 1].sort((p, q) => p - q), 0) ^ 1;
    return this.gate(MAJ, a, b, c);
  }

  /**
   * Add two ladders. A ladder is a number written as answers to "is it at least 1?
   * at least 2? ..." so [1, 1, 0] means 2. The result is a longer ladder. It costs
   * more wires than binary, but a half-finished ladder already gives the solver
   * upper and lower bounds, which binary never does.
   */
  addLadders(a, b) {
    if (a.length === 0) return b;
    if (b.length === 0) return a;
    const key = `${a.join()}+${b.join()}`;
    const known = this.merges.get(key);
    if (known) return known;
    const p = a.length;
    const q = b.length;
    const A = (i) => (i === 0 ? TRUE : i > p ? FALSE : a[i - 1]);
    const B = (j) => (j === 0 ? TRUE : j > q ? FALSE : b[j - 1]);
    const out = [];
    for (let k = 1; k <= p + q; k++) {
      const rising = []; // a >= i and b >= j  gives  sum >= i + j
      const falling = []; // a < i and b < j  gives  sum < i + j - 1
      let settled = -1;
      for (let i = Math.max(0, k - q); i <= Math.min(p, k); i++) {
        const x = A(i);
        const y = B(k - i);
        if (x === FALSE || y === FALSE) continue;
        if (x === TRUE && y === TRUE) settled = TRUE;
        rising.push([x, y]);
      }
      for (let i = Math.max(1, k - q); i <= Math.min(p + 1, k); i++) {
        const x = A(i);
        const y = B(k + 1 - i);
        if (x === TRUE || y === TRUE) continue;
        if (x === FALSE && y === FALSE) settled = FALSE;
        falling.push([x, y]);
      }
      if (settled >= 0) out.push(settled);
      else if (rising.length === 1 && rising[0][0] === TRUE) out.push(rising[0][1]);
      else if (rising.length === 1 && rising[0][1] === TRUE) out.push(rising[0][0]);
      else {
        this.tallies.push({ rising, falling });
        out.push(this.allocate(TALLY, this.tallies.length - 1, 0, 0) * 2);
      }
    }
    this.merges.set(key, out);
    return out;
  }

  andAll(wires) {
    return this.balance(wires, (a, b) => this.and(a, b), TRUE);
  }

  orAll(wires) {
    return this.balance(wires, (a, b) => this.or(a, b), FALSE);
  }

  balance(wires, op, empty) {
    let row = wires.slice();
    if (row.length === 0) return empty;
    while (row.length > 1) {
      const next = [];
      for (let i = 0; i < row.length; i += 2) next.push(i + 1 < row.length ? op(row[i], row[i + 1]) : row[i]);
      row = next;
    }
    return row[0];
  }

  // ------------------------------------------------------------- conversion

  /**
   * Turn "all of these wires must be true" into clauses. Wires in `keep` get a
   * variable even if no rule mentions them.
   * Returns the clauses, and a map from gate to solver variable (-1 = not needed).
   */
  toClauses(roots, { selectors = false, keep = [] } = {}) {
    const { kind, x, y, z } = this;
    const clauses = [];
    const variable = new Int32Array(this.size).fill(-1);
    let variables = 0;
    const uses = new Int32Array(this.size);
    const visited = new Uint8Array(this.size);

    // Requirements that are themselves ANDs are just several requirements.
    const required = [];
    const flatten = (wire, group) => {
      const stack = [wire];
      while (stack.length) {
        const w = stack.pop();
        if (!(w & 1) && kind[w >> 1] === AND) stack.push(x[w >> 1], y[w >> 1]);
        else required.push({ wire: w, group });
      }
    };
    roots.forEach((wire, group) => flatten(wire, group));

    const children = (id) => {
      if (id === 0 || kind[id] === INPUT) return [];
      if (kind[id] === AND || kind[id] === XOR) return [x[id], y[id]];
      if (kind[id] !== TALLY) return [x[id], y[id], z[id]];
      const { rising, falling } = this.tallies[x[id]];
      return [...rising.flat(), ...falling.flat()].filter((w) => w > TRUE);
    };

    // Count how often each gate is used, so single-use ANDs can be merged.
    const stack = [];
    const reach = (wire) => {
      const id = wire >> 1;
      uses[id]++;
      if (!visited[id]) {
        visited[id] = 1;
        stack.push(id);
      }
    };
    for (const { wire } of required) {
      const id = wire >> 1;
      if ((wire & 1) && kind[id] === AND) for (const leaf of this.leaves(id, null)) reach(leaf);
      else reach(wire);
    }
    while (stack.length) for (const child of children(stack.pop())) reach(child);

    const lit = (wire) => {
      const id = wire >> 1;
      if (variable[id] < 0) {
        variable[id] = variables++;
        pending.push(id);
      }
      return variable[id] * 2 + (wire & 1);
    };
    const pending = [];
    const groupLits = new Map();
    const guard = (group) => {
      if (!selectors) return [];
      if (!groupLits.has(group)) groupLits.set(group, variables++ * 2);
      return [groupLits.get(group) ^ 1];
    };

    for (const wire of keep) if (wire > TRUE) lit(wire);
    const seenRoots = new Set();
    for (const { wire, group } of required) {
      if (wire === TRUE) continue;
      const key = selectors ? `${wire}/${group}` : wire;
      if (seenRoots.has(key)) continue;
      seenRoots.add(key);
      if (wire === FALSE) {
        clauses.push(guard(group));
        continue;
      }
      const id = wire >> 1;
      if ((wire & 1) && kind[id] === AND) {
        // not (a and b and ...) is a plain clause
        clauses.push([...guard(group), ...this.leaves(id, null).map((w) => lit(w) ^ 1)]);
      } else {
        clauses.push([...guard(group), lit(wire)]);
      }
    }

    while (pending.length) {
      const id = pending.pop();
      const out = variable[id] * 2;
      switch (kind[id]) {
        case AND: {
          const inputs = this.leaves(id, uses).map(lit);
          for (const i of inputs) clauses.push([out ^ 1, i]);
          clauses.push([out, ...inputs.map((i) => i ^ 1)]);
          break;
        }
        case XOR: {
          const a = lit(x[id]);
          const b = lit(y[id]);
          clauses.push([out ^ 1, a, b], [out ^ 1, a ^ 1, b ^ 1], [out, a, b ^ 1], [out, a ^ 1, b]);
          break;
        }
        case ITE: {
          const c = lit(x[id]);
          const t = lit(y[id]);
          const e = lit(z[id]);
          clauses.push([c ^ 1, t ^ 1, out], [c ^ 1, t, out ^ 1], [c, e ^ 1, out], [c, e, out ^ 1]);
          clauses.push([t ^ 1, e ^ 1, out], [t, e, out ^ 1]);
          break;
        }
        case MAJ: {
          const a = lit(x[id]);
          const b = lit(y[id]);
          const c = lit(z[id]);
          clauses.push([a ^ 1, b ^ 1, out], [a ^ 1, c ^ 1, out], [b ^ 1, c ^ 1, out]);
          clauses.push([a, b, out ^ 1], [a, c, out ^ 1], [b, c, out ^ 1]);
          break;
        }
        case TALLY: {
          const { rising, falling } = this.tallies[x[id]];
          for (const pair of rising) clauses.push([out, ...pair.filter((w) => w !== TRUE).map((w) => lit(w) ^ 1)]);
          for (const pair of falling) clauses.push([out ^ 1, ...pair.filter((w) => w !== FALSE).map(lit)]);
          break;
        }
        default:
          break;
      }
    }
    return { clauses, variables, variable, groupLits };
  }

  /** Inputs of an AND tree. With `uses`, only gates nobody else needs are merged. */
  leaves(id, uses) {
    const out = new Set();
    const stack = [this.y[id], this.x[id]];
    while (stack.length) {
      const w = stack.pop();
      const child = w >> 1;
      if (!(w & 1) && this.kind[child] === AND && (uses === null || uses[child] === 1)) stack.push(this.y[child], this.x[child]);
      else out.add(w);
    }
    return [...out];
  }

  /** Work out every gate from given input values. For tests. */
  simulate(inputs) {
    const value = new Uint8Array(this.size);
    const read = (w) => value[w >> 1] ^ (w & 1);
    for (let id = 1; id < this.size; id++) {
      const { kind, x, y, z } = this;
      if (kind[id] === INPUT) value[id] = inputs.get(id * 2) ? 1 : 0;
      else if (kind[id] === AND) value[id] = read(x[id]) & read(y[id]);
      else if (kind[id] === XOR) value[id] = read(x[id]) ^ read(y[id]);
      else if (kind[id] === ITE) value[id] = read(x[id]) ? read(y[id]) : read(z[id]);
      else if (kind[id] === TALLY) value[id] = this.tallies[x[id]].rising.some(([p, q]) => read(p) && read(q)) ? 1 : 0;
      else value[id] = read(x[id]) + read(y[id]) + read(z[id]) >= 2 ? 1 : 0;
    }
    return read;
  }
}
