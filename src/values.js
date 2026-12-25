// values.js: what a variable can hold when the future has not been decided yet.
//
// Ordinary values are ordinary JavaScript values: numbers, true/false, text, lists.
// Values that depend on the future are wires in disguise:
//
//   Num     a number, as wires            (see bits.js)
//   Bool    true or false, as one wire
//   Text    text whose letters or words are not settled yet
//   Union   one of several values, each with the wire that selects it
//   Vague   too tangled to reason about; fine to print once the future is known
//
// The same operations work on both kinds, which is how one interpreter can run a
// program forwards for real and also run every possible future at once.

import * as int from './int.js';
import { Circuit, FALSE, TRUE } from './circuit.js';
import { Bits, Num } from './bits.js';
import { HindsightError } from './errors.js';

export { Num };

export class Bool {
  constructor(wire) {
    this.wire = wire;
  }
}

export class Text {
  constructor(parts) {
    this.parts = parts; // each part: a string, a Num (a letter's code) or a Union of strings
  }
}

export class Union {
  constructor(options) {
    this.options = options; // [{ guard, value }], exactly one guard is true
  }
}

export class Range {
  constructor(lo, hi) {
    this.lo = lo;
    this.hi = hi;
  }
}

export class Vague {
  constructor(reason) {
    this.reason = reason;
  }
}

export const NOTHING = Symbol('nothing');

const MANY = 400; // how many alternatives a Union may hold

export const isNumber = (v) => int.isInt(v) || v instanceof Num;
export const isBool = (v) => typeof v === 'boolean' || v instanceof Bool;
export const isText = (v) => typeof v === 'string' || v instanceof Text;
export const isList = (v) => Array.isArray(v) || v instanceof Range;

/** Does this value still depend on the future? */
export function isOpen(v) {
  if (v instanceof Num || v instanceof Bool || v instanceof Text || v instanceof Union || v instanceof Vague) return true;
  if (v instanceof Range) return isOpen(v.lo) || isOpen(v.hi);
  return Array.isArray(v) && v.some(isOpen);
}

export function kindOf(v) {
  if (isNumber(v)) return 'a number';
  if (isBool(v)) return 'true or false';
  if (isText(v)) return 'text';
  if (isList(v)) return 'a list';
  if (v instanceof Union) return kindOf(v.options[0].value);
  if (v === NOTHING || v === undefined) return 'nothing';
  return 'something unclear';
}

/** Turn a settled value into text, the way print shows it. */
export function show(v, nested = false) {
  if (typeof v === 'string') return nested ? JSON.stringify(v) : v;
  if (Array.isArray(v)) return `[${v.map((x) => show(x, true)).join(', ')}]`;
  if (v instanceof Range) return `${show(v.lo)}..${show(v.hi)}`;
  if (v === NOTHING || v === undefined) return 'nothing';
  if (isOpen(v)) return '?';
  return String(v);
}

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

/** 42 becomes "forty-two". */
export function inWords(n) {
  n = Number(n);
  if (n < 0) return `minus ${inWords(-n)}`;
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : '');
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` and ${inWords(n % 100)}` : ''}`;
  if (n < 1e6) return `${inWords(Math.floor(n / 1000))} thousand${n % 1000 ? `${n % 1000 < 100 ? ' and' : ''} ${inWords(n % 1000)}` : ''}`;
  return String(n);
}

export class Algebra {
  constructor() {
    this.circuit = new Circuit();
    this.bits = new Bits(this.circuit);
  }

  // ------------------------------------------------------------ true / false

  bool(wire) {
    return wire === TRUE ? true : wire === FALSE ? false : new Bool(wire);
  }

  wire(v, at) {
    if (v === true) return TRUE;
    if (v === false) return FALSE;
    if (v instanceof Bool) return v.wire;
    if (v instanceof Union) return this.wire(this.combine(v.options), at);
    this.refuseVague(v, at);
    throw new HindsightError(`This needs to be true or false, but it is ${kindOf(v)}.`, at, isNumber(v) ? 'Compare it with something, for example "n != 0".' : '');
  }

  refuseVague(v, at) {
    if (v instanceof Vague) throw new HindsightError(`The program depends on ${v.reason}, which can't be worked out before the future is settled.`, at, 'It is fine to print it, just not to make decisions with it.');
  }

  // ----------------------------------------------------------------- merging

  /** `a` in the timelines where the wire is on, `b` in the others. */
  merge(wire, a, b) {
    if (wire === TRUE || a === b || b === NOTHING || b === undefined) return a;
    if (wire === FALSE || a === NOTHING || a === undefined) return b;
    if (isNumber(a) && isNumber(b)) return this.bits.ite(wire, a, b);
    if (isBool(a) && isBool(b)) return this.bool(this.circuit.ite(wire, this.wire(a), this.wire(b)));
    if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) return a.map((x, i) => this.merge(wire, x, b[i]));
    if (isText(a) && isText(b)) return this.mergeText(wire, a, b);
    return this.combine([{ guard: wire, value: a }, { guard: wire ^ 1, value: b }]);
  }

  /** Two texts that begin the same way only differ in the rest. */
  mergeText(wire, a, b) {
    const p = a instanceof Text ? a.parts : a === '' ? [] : [a];
    const q = b instanceof Text ? b.parts : b === '' ? [] : [b];
    let k = 0;
    while (k < p.length && k < q.length && p[k] === q[k]) k++;
    const shared = p.slice(0, k);
    let restA = p.slice(k);
    let restB = q.slice(k);
    if (typeof restA[0] === 'string' && typeof restB[0] === 'string') {
      let n = 0;
      while (n < restA[0].length && restA[0][n] === restB[0][n]) n++;
      if (n > 0 && (n === restA[0].length || n === restB[0].length)) {
        shared.push(restA[0].slice(0, n));
        restA = [restA[0].slice(n), ...restA.slice(1)].filter((x) => x !== '');
        restB = [restB[0].slice(n), ...restB.slice(1)].filter((x) => x !== '');
      }
    }
    const tail = this.combine([
      { guard: wire, value: this.text(restA) },
      { guard: wire ^ 1, value: this.text(restB) },
    ]);
    return shared.length ? this.concat(this.text(shared), tail) : tail;
  }

  /** Exactly one guard is true. Build the value that goes with it. */
  combine(input) {
    const options = [];
    for (const { guard, value } of input) {
      if (guard === FALSE || value === NOTHING || value === undefined) continue;
      if (guard === TRUE) return value;
      if (value instanceof Union) for (const o of value.options) options.push({ guard: this.circuit.and(guard, o.guard), value: o.value });
      else options.push({ guard, value });
    }
    if (options.length === 0) return NOTHING;
    const values = options.map((o) => o.value);
    if (values.every((v) => v === values[0])) return values[0];
    const vague = values.find((v) => v instanceof Vague);
    if (vague) return vague;
    if (values.every(isNumber)) return this.bits.oneOf(options);
    if (values.every(isBool)) return this.bool(this.circuit.orAll(options.map((o) => this.circuit.and(o.guard, this.wire(o.value)))));
    if (values.every(Array.isArray) && values.every((v) => v.length === values[0].length)) {
      return values[0].map((_, i) => this.combine(options.map((o) => ({ guard: o.guard, value: o.value[i] }))));
    }
    if (values.every(isText)) {
      const letters = values.map((v) => this.letters(v));
      const even = letters.every((l) => l !== null && l.length === letters[0].length);
      if (even && (letters[0].length === 1 || values.some((v) => v instanceof Text))) {
        return this.text(letters[0].map((_, i) => this.letter(this.bits.oneOf(options.map((o, k) => ({ guard: o.guard, value: letters[k][i] }))))));
      }
      const flat = [];
      for (const o of options) {
        const choices = this.alternatives(o.value);
        if (choices === null) return new Vague('text with too many possible wordings');
        for (const c of choices) flat.push({ guard: this.circuit.and(o.guard, c.guard), value: c.value });
      }
      return this.gather(flat);
    }
    return this.gather(options);
  }

  /** A Union, with equal plain values joined together. */
  gather(options) {
    const known = new Map();
    const out = [];
    for (const { guard, value } of options) {
      if (guard === FALSE) continue;
      const plain = typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
      if (plain && known.has(value)) known.get(value).guards.push(guard);
      else {
        const entry = { guards: [guard], value };
        if (plain) known.set(value, entry);
        out.push(entry);
      }
    }
    if (out.length === 1) return out[0].value;
    if (out.length > MANY) return new Vague('a value with too many possibilities');
    return new Union(out.map(({ guards, value }) => ({ guard: this.circuit.orAll(guards), value })));
  }

  // -------------------------------------------------------------------- text

  text(parts) {
    const out = [];
    for (const part of parts) {
      if (part === '') continue;
      if (part instanceof Vague) return part;
      if (part instanceof Text) out.push(...part.parts);
      else if (typeof part === 'string' && typeof out[out.length - 1] === 'string') out[out.length - 1] += part;
      else out.push(part);
    }
    if (out.length === 0) return '';
    if (out.length === 1 && (typeof out[0] === 'string' || out[0] instanceof Union)) return out[0];
    return new Text(out);
  }

  letter(code) {
    return int.isInt(code) ? String.fromCodePoint(Number(code)) : new Text([code]);
  }

  concat(a, b) {
    return this.text([a, b]);
  }

  /** Letter codes, when the number of letters does not depend on the future. */
  letters(v) {
    if (typeof v === 'string') return Array.from(v, (ch) => ch.codePointAt(0));
    if (v instanceof Union) {
      const all = v.options.map((o) => this.letters(o.value));
      if (all.some((l) => l === null || l.length !== all[0].length)) return null;
      return all[0].map((_, i) => this.bits.oneOf(v.options.map((o, k) => ({ guard: o.guard, value: all[k][i] }))));
    }
    if (!(v instanceof Text)) return null;
    const out = [];
    for (const part of v.parts) {
      if (part instanceof Num) out.push(part);
      else {
        const inner = this.letters(part);
        if (inner === null) return null;
        out.push(...inner);
      }
    }
    return out;
  }

  /** Every wording this text could end up with, or null when there are too many. */
  alternatives(v) {
    if (typeof v === 'string') return [{ guard: TRUE, value: v }];
    if (v instanceof Union) return v.options.every((o) => typeof o.value === 'string') ? v.options : null;
    if (!(v instanceof Text)) return null;
    let rows = [{ guard: TRUE, value: '' }];
    for (const part of v.parts) {
      const options = part instanceof Num ? this.enumerate(part, 128)?.map((o) => ({ guard: o.guard, value: String.fromCodePoint(o.value) })) : this.alternatives(part);
      if (!options || rows.length * options.length > MANY) return null;
      rows = rows.flatMap((r) => options.map((o) => ({ guard: this.circuit.and(r.guard, o.guard), value: r.value + o.value })));
    }
    return rows;
  }

  /** Every value a small number could take. */
  enumerate(num, limit) {
    if (int.isInt(num)) return [{ guard: TRUE, value: num }];
    if (int.sub(num.hi, num.lo) >= limit) return null;
    const out = [];
    for (let k = Number(num.lo); k <= num.hi; k++) out.push({ guard: this.bits.eq(num, k), value: k });
    return out;
  }

  /** How often one letter appears, even while the wording is undecided. */
  tally(v, needle, at) {
    if (typeof v === 'string') {
      let n = 0;
      for (let i = v.indexOf(needle); i >= 0; i = v.indexOf(needle, i + needle.length)) n++;
      return n;
    }
    if (v instanceof Union) return this.combine(v.options.map((o) => ({ guard: o.guard, value: this.tally(o.value, needle, at) })));
    const code = needle.codePointAt(0);
    const parts = v.parts.map((part) => (part instanceof Num ? this.number(this.bool(this.bits.eq(part, code))) : this.tally(part, needle, at)));
    return this.bits.sum(parts);
  }

  // -------------------------------------------------------------- comparison

  number(v, at) {
    if (isNumber(v)) return v;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (v instanceof Bool) return this.bits.fromBool(v.wire);
    if (v instanceof Union) return this.number(this.combine(v.options), at);
    this.refuseVague(v, at);
    throw new HindsightError(`This needs to be a number, but it is ${kindOf(v)}.`, at);
  }

  /** The wire that says whether two values are equal. */
  equal(a, b, at) {
    if (a === b) return TRUE;
    if (a instanceof Range) a = this.expand(a, at);
    if (b instanceof Range) b = this.expand(b, at);
    if (a instanceof Union || b instanceof Union) {
      if (!(a instanceof Union)) [a, b] = [b, a];
      return this.circuit.orAll(a.options.map((o) => this.circuit.and(o.guard, this.equal(o.value, b, at))));
    }
    if (isNumber(a) && isNumber(b)) return this.bits.eq(a, b);
    if (isBool(a) && isBool(b)) return this.circuit.xor(this.wire(a), this.wire(b)) ^ 1;
    if (typeof a === 'string' && typeof b === 'string') return FALSE;
    if (isText(a) && isText(b)) {
      const x = this.letters(a);
      const y = this.letters(b);
      if (x && y) return x.length !== y.length ? FALSE : this.circuit.andAll(x.map((c, i) => this.bits.eq(c, y[i])));
      const p = this.alternatives(a);
      const q = this.alternatives(b);
      if (!p || !q) throw new HindsightError('These two texts could be worded in too many ways to compare.', at);
      const wires = [];
      for (const o of p) for (const r of q) if (o.value === r.value) wires.push(this.circuit.and(o.guard, r.guard));
      return this.circuit.orAll(wires);
    }
    if (Array.isArray(a) && Array.isArray(b)) {
      if (a.length !== b.length) return FALSE;
      return this.circuit.andAll(a.map((x, i) => this.equal(x, b[i], at)));
    }
    this.refuseVague(a, at);
    this.refuseVague(b, at);
    if (a === NOTHING || b === NOTHING) throw new HindsightError('There is nothing here to compare.', at, 'Does the function return a value every time?');
    throw new HindsightError(`I can't compare ${kindOf(a)} with ${kindOf(b)}.`, at);
  }

  /** The wire for a < b. Works for numbers and single letters. */
  less(a, b, at) {
    const x = this.sortable(a, at);
    const y = this.sortable(b, at);
    return this.bits.lt(x, y);
  }

  sortable(v, at) {
    if (isText(v) || (v instanceof Union && isText(v.options[0].value))) {
      const letters = this.letters(v);
      if (letters && letters.length === 1) return letters[0];
      throw new HindsightError('Only numbers and single letters can be put in order.', at);
    }
    return this.number(v, at);
  }

  // ------------------------------------------------------------------- lists

  expand(range, at) {
    if (Array.isArray(range)) return range;
    if (isOpen(range)) throw new HindsightError('How long this list is depends on the future, so I can only loop over it.', at);
    const size = int.add(int.sub(range.hi, range.lo), 1);
    if (size > 1_000_000) throw new HindsightError(`A list with ${size} items is too long.`, at);
    const out = [];
    for (let k = range.lo; k <= range.hi; k = int.add(k, 1)) out.push(k);
    return out;
  }

  length(v, at) {
    if (Array.isArray(v)) return v.length;
    if (typeof v === 'string') return Array.from(v).length;
    if (v instanceof Range) return this.bits.add(this.bits.sub(v.hi, v.lo), 1);
    if (v instanceof Text) return this.bits.sum(v.parts.map((p) => (p instanceof Num ? 1 : this.length(p, at))));
    if (v instanceof Union) return this.combine(v.options.map((o) => ({ guard: o.guard, value: this.length(o.value, at) })));
    this.refuseVague(v, at);
    throw new HindsightError(`${kindOf(v)[0].toUpperCase()}${kindOf(v).slice(1)} has no length.`, at);
  }
}
