// timeline.js: runs a program. Either once for real, or in every future at once.
//
// With `received` set, this is a plain interpreter: values that come from the future
// are looked up, every check is really checked, and print prints.
//
// Without it, each value from the future becomes a bundle of unknown wires and the
// very same interpreter keeps going. An `if` on an unknown runs both sides and merges
// what they changed. An `assert` becomes a rule the timeline has to obey. Out the
// other end comes one circuit describing every history the program could have.

import * as int from './int.js';
import { FALSE, TRUE } from './circuit.js';
import { Collapse, HindsightError } from './errors.js';
import { pixels } from './font.js';
import { Solver, UNSAT } from './sat.js';
import { Algebra, Bool, NOTHING, Num, Range, Text, Union, Vague, inWords, isBool, isList, isNumber, isOpen, isText, kindOf, show } from './values.js';

class Var {
  constructor(value, mail = null) {
    this.value = value;
    this.mail = mail; // which message from the future this variable was born as
  }
}

class Scope {
  constructor(parent) {
    this.vars = new Map();
    this.parent = parent;
  }
}

class DeadEnd extends Error {} // no consistent timeline gets this far

const LIMITS = { unroll: 256, calls: 200, steps: 8_000_000, gates: 4_000_000 };
const ANYTHING = new Range(0, 65535);

export class Timeline {
  constructor(program, { algebra = new Algebra(), received = null, inputs = {}, ghost = false, limits = {} } = {}) {
    this.program = program;
    this.algebra = algebra;
    this.circuit = algebra.circuit;
    this.bits = algebra.bits;
    this.received = received;
    this.live = received !== null;
    this.ghost = ghost; // replay a guess: note broken rules, but keep going
    this.inputs = inputs;
    this.limits = { ...LIMITS, ...limits };

    this.arrivals = []; // values that came from the future
    this.mailboxes = new Map(); // what each variable originally received
    this.sends = []; // what was sent back
    this.rules = []; // what must hold
    this.proofs = []; // what is claimed to hold always
    this.output = [];
    this.broken = [];
    this.cut = false; // some timelines were too long to follow

    this.path = TRUE; // the wire that says "this code is running at all"
    this.logs = [];
    this.context = [];
    this.globals = new Scope(null);
    this.scope = this.globals;
    this.frame = { returned: new Var(false), result: new Var(NOTHING) };
    this.loop = null;
    this.handled = FALSE;
    this.depth = 0;
    this.steps = 0;
    this.node = null;
    this.showing = null; // the print, draw or play being worked out
  }

  run() {
    try {
      this.sequence(this.program.body, 0);
    } catch (error) {
      if (error instanceof DeadEnd) return this;
      if (error instanceof Collapse && this.ghost) return this;
      if (error instanceof RangeError && /call stack/i.test(error.message)) throw new HindsightError('This program calls itself too deeply.', this.node);
      throw error;
    }
    return this;
  }

  // ------------------------------------------------------------------- rules

  /** Only timelines where the wire is on survive. */
  require(wire, node, kind, message = null) {
    if (this.live) {
      if (wire === FALSE) {
        this.refuseWhileShowing(node, message || 'This rule is broken.');
        this.broken.push({ line: node.line, kind, message });
        if (!this.ghost) throw new Collapse(message || 'This timeline contradicts itself.', node.line);
      }
      return;
    }
    const rule = this.circuit.or(this.path ^ 1, wire);
    if (rule !== TRUE) this.rules.push({ wire: rule, line: node.line, kind, message });
    if (wire === FALSE) throw new DeadEnd();
  }

  /** The program itself would crash here. A crashed timeline can't send anything back. */
  crash(node, message, hint = '') {
    if (!this.live && this.path === TRUE) throw new HindsightError(message, node, hint);
    if (this.live) {
      this.refuseWhileShowing(node, message);
      this.broken.push({ line: node.line, kind: 'crash', message });
      throw new Collapse(message, node.line);
    }
    this.require(FALSE, node, 'crash', message);
  }

  /** Printing happens after the future is settled, so trouble there is an ordinary mistake. */
  refuseWhileShowing(node, message) {
    if (this.showing && !this.ghost) throw new HindsightError(message, node, `This went wrong while working out what to ${this.showing.type}.`);
  }

  show(node, action) {
    if (!this.live) return;
    this.showing = node;
    action();
    this.showing = null;
  }

  /**
   * Can any timeline still be here? Asked now and then inside loops, so that they stop
   * when the last possible timeline has left instead of running on in theory.
   */
  reachable() {
    if (this.live || this.path === TRUE) return true;
    const { clauses, variables } = this.circuit.toClauses([this.path, ...this.rules.map((r) => r.wire)]);
    const solver = new Solver(variables, { style: 'focused' });
    for (const c of clauses) if (!solver.addClause(c)) return false;
    return solver.solve({ conflictLimit: 2000 }) !== UNSAT;
  }

  assign(variable, value) {
    const log = this.logs[this.logs.length - 1];
    if (log && !log.has(variable)) log.set(variable, variable.value);
    variable.value = value;
  }

  /** Run both sides of a decision nobody has made yet, then merge what changed. */
  branch(wire, yes, no = null) {
    const { path, scope, frame, loop, handled, depth } = this;
    const contextSize = this.context.length;
    const logSize = this.logs.length;
    const side = (condition, action) => {
      const inner = this.circuit.and(path, condition);
      const after = new Map();
      if (inner === FALSE || !action) return { after, value: NOTHING, dead: inner === FALSE };
      const log = new Map();
      this.path = inner;
      this.logs.push(log);
      let value = NOTHING;
      let dead = false;
      try {
        value = action();
      } catch (error) {
        if (!(error instanceof DeadEnd)) throw error;
        dead = true;
      }
      Object.assign(this, { path, scope, frame, loop, handled, depth });
      this.context.length = contextSize;
      // A dead end inside nested branches unwinds several logs at once.
      while (this.logs.length > logSize + 1) for (const [v, old] of this.logs.pop()) v.value = old;
      this.logs.pop();
      for (const [v, old] of log) {
        if (!dead) after.set(v, v.value);
        v.value = old;
      }
      return { after, value, dead };
    };
    const a = side(wire, yes);
    const b = side(wire ^ 1, no);
    if (a.dead && b.dead) throw new DeadEnd();
    for (const v of new Set([...a.after.keys(), ...b.after.keys()])) {
      const x = a.after.has(v) ? a.after.get(v) : v.value;
      const y = b.after.has(v) ? b.after.get(v) : v.value;
      this.assign(v, a.dead ? y : b.dead ? x : this.algebra.merge(wire, x, y));
    }
    return a.dead ? b.value : b.dead ? a.value : no ? this.algebra.merge(wire, a.value, b.value) : a.value;
  }

  /** Do something for each value a Union could be. */
  lift(union, action) {
    const { path } = this;
    const options = [];
    for (const { guard, value } of union.options) {
      const inner = this.circuit.and(path, guard);
      if (inner === FALSE) continue;
      this.path = inner;
      try {
        options.push({ guard, value: action(value) });
      } catch (error) {
        if (!(error instanceof DeadEnd)) throw error;
      } finally {
        this.path = path;
      }
    }
    if (options.length === 0) throw new DeadEnd();
    return this.algebra.combine(options);
  }

  // -------------------------------------------------------------- statements

  block(body, scope = new Scope(this.scope)) {
    const outer = this.scope;
    this.scope = scope;
    this.sequence(body, 0);
    this.scope = outer;
  }

  /** Has this code already returned, broken out or skipped ahead? */
  stopped() {
    let wire = this.algebra.wire(this.frame.returned.value);
    if (this.loop) {
      wire = this.circuit.or(wire, this.algebra.wire(this.loop.broken.value));
      wire = this.circuit.or(wire, this.algebra.wire(this.loop.skipped.value));
    }
    return wire;
  }

  sequence(body, from) {
    for (let i = from; i < body.length; i++) {
      this.statement(body[i]);
      if (this.unlessStopped(() => this.sequence(body, i + 1))) return;
    }
  }

  /** Returns true when the rest was dealt with (or there is no rest to run). */
  unlessStopped(rest) {
    const stop = this.stopped();
    if (stop === TRUE) return true;
    if (stop === FALSE || stop === this.handled) return false;
    const before = this.handled;
    this.handled = stop;
    this.branch(stop ^ 1, rest);
    this.handled = before;
    return true;
  }

  tick(node) {
    this.node = node;
    if (++this.steps > this.limits.steps) throw new HindsightError('This program runs for too long.', node, 'Is there a loop that never ends?');
    if ((this.steps & 1023) === 0 && this.circuit.size > this.limits.gates) throw new HindsightError('There are too many possible futures here to hold in memory.', node, 'Try smaller ranges, shorter lists or fewer loops.');
  }

  statement(node) {
    this.tick(node);
    switch (node.type) {
      case 'fn':
        return;
      case 'let': {
        node.names.forEach((name, i) => {
          this.context.push(`n${i}`);
          const value = this.evaluate(node.value);
          this.context.pop();
          let mail = null;
          if (fromFuture(node.value)) {
            mail = `${node.id}.${i}@${this.context.join('.')}`;
            this.mailboxes.set(mail, value);
          }
          this.scope.vars.set(name, new Var(value, mail));
        });
        return;
      }
      case 'input': {
        let value = this.evaluate(node.value);
        if (Object.hasOwn(this.inputs, node.name)) value = this.convertInput(this.inputs[node.name], value, node);
        this.scope.vars.set(node.name, new Var(value));
        return;
      }
      case 'assign': {
        const path = [];
        let place = node.target;
        while (place.type === 'index') {
          path.unshift(this.evaluate(place.index));
          place = place.list;
        }
        const variable = this.find(place);
        const value = this.evaluate(node.value);
        this.assign(variable, path.length ? this.store(variable.value, path, value, node.target) : value);
        return;
      }
      case 'if': {
        const wire = this.condition(node.condition);
        if (wire === TRUE) this.block(node.yes);
        else if (wire === FALSE) {
          if (node.no) this.block(node.no);
        } else this.branch(wire, () => void this.block(node.yes), node.no && (() => void this.block(node.no)));
        return;
      }
      case 'for':
        return this.forLoop(node);
      case 'repeat': {
        const times = this.algebra.number(this.evaluate(node.times), node.times);
        return this.eachItem(node, new Range(1, times), () => new Scope(this.scope));
      }
      case 'while':
        return this.whileLoop(node);
      case 'break':
      case 'continue': {
        if (!this.loop) throw new HindsightError(`"${node.type}" only makes sense inside a loop.`, node);
        this.assign(node.type === 'break' ? this.loop.broken : this.loop.skipped, true);
        return;
      }
      case 'return': {
        if (this.depth === 0) throw new HindsightError('"return" only makes sense inside a function.', node);
        if (node.value) this.assign(this.frame.result, this.evaluate(node.value));
        this.assign(this.frame.returned, true);
        return;
      }
      case 'assert': {
        const wire = this.condition(node.condition);
        this.require(wire, node, 'assert', node.message && this.live ? show(this.evaluate(node.message)) : null);
        return;
      }
      case 'paradox':
        return this.require(FALSE, node, 'paradox', node.message);
      case 'prove': {
        const wire = this.circuit.or(this.path ^ 1, this.condition(node.condition));
        this.proofs.push({ wire, line: node.line, message: node.message && this.live ? show(this.evaluate(node.message)) : null });
        return;
      }
      case 'send': {
        const path = [];
        let place = node.target;
        while (place.type === 'index') {
          path.unshift(this.evaluate(place.index));
          place = place.list;
        }
        const variable = this.find(place);
        if (!variable.mail) throw new HindsightError(`"${place.name}" never came from the future, so nothing can be sent back to it.`, node.target, `Declare it with: let ${place.name} = from the future`);
        this.sends.push({ node, path: this.path, mail: variable.mail, index: path, value: this.evaluate(node.value) });
        return;
      }
      case 'print':
        return this.show(node, () => {
          this.output.push({ type: 'print', line: node.line, text: node.values.map((v) => show(this.evaluate(v))).join(' ') });
        });
      case 'draw':
        return this.show(node, () => {
          this.output.push({ type: 'draw', line: node.line, grid: this.picture(this.evaluate(node.value), node) });
        });
      case 'play':
        return this.show(node, () => {
          const frames = this.evaluate(node.value);
          if (!Array.isArray(frames)) throw new HindsightError('"play" needs a list of pictures.', node);
          this.output.push({ type: 'play', line: node.line, frames: frames.map((f) => this.picture(f, node)) });
        });
      case 'do':
        this.evaluate(node.value, true);
        return;
      default:
        throw new HindsightError(`I don't know how to run "${node.type}".`, node);
    }
  }

  forLoop(node) {
    const list = this.evaluate(node.list);
    return this.eachItem(node, list, (item, index) => {
      const scope = new Scope(this.scope);
      if (node.index) scope.vars.set(node.index, new Var(index));
      scope.vars.set(node.item, new Var(item));
      return scope;
    });
  }

  eachItem(node, list, open) {
    const items = this.items(list, node);
    const outer = this.loop;
    const flags = { broken: new Var(false), skipped: new Var(false) };
    const run = (from) => {
      for (let k = from; k < items.length; k++) {
        this.assign(flags.skipped, false);
        this.loop = flags;
        if (this.unlessStopped(() => run(k))) break;
        const { guard, item } = items[k];
        const body = () => {
          this.context.push(k);
          this.block(node.body, open(item, k));
          this.context.pop();
        };
        this.tick(node);
        if (guard === TRUE) body();
        else this.branch(guard, body);
      }
    };
    run(0);
    this.loop = outer;
  }

  whileLoop(node) {
    const outer = this.loop;
    const flags = { broken: new Var(false), skipped: new Var(false) };
    let open = 0;
    const run = (from) => {
      for (let k = from; ; k++) {
        this.assign(flags.skipped, false);
        this.loop = flags;
        if (this.unlessStopped(() => run(k))) return;
        const wire = this.condition(node.condition);
        if (wire === FALSE) return;
        const body = () => {
          this.context.push(k);
          this.block(node.body);
          this.context.pop();
        };
        if (wire === TRUE) {
          if (k > 0 && k % 64 === 0 && !this.reachable()) throw new DeadEnd();
          body();
          continue;
        }
        if (++open % 8 === 0 && !this.reachable()) throw new DeadEnd();
        if (open > this.limits.unroll) {
          this.cut = true;
          this.require(wire ^ 1, node, 'limit', `This loop ran more than ${this.limits.unroll} times.`);
          return;
        }
        this.branch(wire, () => {
          body();
          run(k + 1);
        });
        return;
      }
    };
    run(0);
    this.loop = outer;
  }

  // -------------------------------------------------- values from the future

  future(node) {
    const { algebra } = this;
    const sizes = node.sizes.map((s) => {
      const n = this.evaluate(s);
      if (!int.isInt(n) || n < 0) throw new HindsightError('How many values to receive has to be a known number.', s);
      return Number(n);
    });
    const total = sizes.reduce((a, b) => a * b, 1);
    if (total > 20000) throw new HindsightError(`${total} values from the future is too many.`, node);
    const choices = node.choices ? this.evaluate(node.choices) : ANYTHING;
    const textual = isText(choices);
    const key = `${node.id}@${this.context.join('.')}`;
    const cells = [];

    if (this.live) {
      const known = this.received.get(key);
      const fallback = known ? null : this.firstChoice(choices, node);
      for (let i = 0; i < total; i++) cells.push(known ? known[i] : fallback);
    } else {
      const decoders = [];
      for (let i = 0; i < total; i++) {
        const { value, decode } = this.unknown(choices, node);
        cells.push(value);
        decoders.push(decode);
      }
      this.arrivals.push({ key, line: node.line, decode: (read) => decoders.map((d) => d(read)) });
    }

    const shape = (depth, from) => {
      if (depth === sizes.length) return cells[from];
      const step = sizes.slice(depth + 1).reduce((a, b) => a * b, 1);
      const row = Array.from({ length: sizes[depth] }, (_, i) => shape(depth + 1, from + i * step));
      return textual && depth === sizes.length - 1 ? algebra.text(row) : row;
    };
    return shape(0, 0);
  }

  firstChoice(choices, node) {
    if (choices instanceof Range) return choices.lo;
    if (typeof choices === 'string') return choices[0];
    if (Array.isArray(choices) && choices.length) return choices[0];
    throw new HindsightError('There is nothing to choose from here.', node.choices || node);
  }

  /** One fresh unknown, and how to read its value out of a solution. */
  unknown(choices, node) {
    const { algebra, bits, circuit } = this;
    const at = node.choices || node;
    const allow = (wire) => wire !== TRUE && this.rules.push({ wire, line: node.line, kind: 'range', message: null });
    const number = (lo, hi) => {
      const u = bits.unknown(lo, hi);
      allow(u.inside);
      return { value: u.num, decode: u.decode };
    };

    if (choices instanceof Range) {
      const lo = choices.lo instanceof Num ? choices.lo.lo : choices.lo;
      const hi = choices.hi instanceof Num ? choices.hi.hi : choices.hi;
      if (lo > hi) throw new HindsightError(`There is no number from ${lo} up to ${hi}.`, at);
      const u = number(lo, hi);
      if (isOpen(choices)) this.require(circuit.and(bits.le(choices.lo, u.value), bits.le(u.value, choices.hi)), node, 'range');
      return u;
    }
    if (isOpen(choices)) throw new HindsightError('What the future may choose from has to be known in advance.', at);
    const list = typeof choices === 'string' ? Array.from(choices) : choices;
    if (!Array.isArray(list)) throw new HindsightError(`The future needs a list or a range to choose from, not ${kindOf(choices)}.`, at, 'For example: from the future in 1..9');
    if (list.length === 0) throw new HindsightError('There is nothing to choose from here.', at);
    if (list.length === 1) return { value: list[0], decode: () => list[0] };
    if (list.length === 2 && list[0] !== list[1] && list.every((v) => typeof v === 'boolean')) {
      const wire = circuit.input();
      return { value: new Bool(wire), decode: (read) => Boolean(read(wire)) };
    }
    const run = (codes) => codes.every((c, i) => i === 0 || c === codes[i - 1] + 1);
    if (list.every((v) => typeof v === 'number') && run(list)) return number(list[0], list[list.length - 1]);
    if (typeof choices === 'string') {
      const codes = list.map((ch) => ch.codePointAt(0));
      if (run(codes)) {
        const u = number(codes[0], codes[codes.length - 1]);
        return { value: algebra.letter(u.value), decode: (read) => String.fromCodePoint(u.decode(read)) };
      }
    }
    const pick = number(0, list.length - 1);
    return {
      value: algebra.combine(list.map((value, k) => ({ guard: bits.eq(pick.value, k), value }))),
      decode: (read) => list[pick.decode(read)],
    };
  }

  /** The value a message arrived as, before the program changed anything. */
  mailbox(mail, index, node) {
    let value = this.mailboxes.get(mail);
    if (value === undefined) return NOTHING;
    for (const i of index) value = this.index(value, i, node);
    return value;
  }

  // ------------------------------------------------------------- expressions

  condition(node) {
    return this.algebra.wire(this.evaluate(node), node);
  }

  find(node) {
    for (let scope = this.scope; scope; scope = scope.parent) {
      const v = scope.vars.get(node.name);
      if (v) return v;
    }
    const names = [];
    for (let scope = this.scope; scope; scope = scope.parent) names.push(...scope.vars.keys());
    if (this.program.functions.has(node.name) || BUILTINS[node.name]) throw new HindsightError(`"${node.name}" is a function. Call it with brackets: ${node.name}(...).`, node);
    const close = nearest(node.name, names);
    throw new HindsightError(`I don't know what "${node.name}" is.`, node, close ? `Did you mean "${close}"?` : 'Variables are introduced with "let".');
  }

  evaluate(node, ignoreResult = false) {
    switch (node.type) {
      case 'literal':
        return node.value;
      case 'name': {
        for (let scope = this.scope; scope; scope = scope.parent) {
          const v = scope.vars.get(node.name);
          if (v !== undefined) return v.value;
        }
        if (Object.hasOwn(CONSTANTS, node.name)) return CONSTANTS[node.name];
        return this.find(node).value;
      }
      case 'binary': {
        const x = this.evaluate(node.left);
        const y = this.evaluate(node.right);
        return this.binary(node.op, x, y, node);
      }
      case 'compare':
        return this.compare(node.op, this.evaluate(node.left), this.evaluate(node.right), node);
      case 'and': {
        const a = this.condition(node.left);
        if (a === FALSE) return false;
        if (a === TRUE) return this.algebra.bool(this.condition(node.right));
        return this.branch(a, () => this.algebra.bool(this.condition(node.right)), () => false);
      }
      case 'or': {
        const a = this.condition(node.left);
        if (a === TRUE) return true;
        if (a === FALSE) return this.algebra.bool(this.condition(node.right));
        return this.branch(a, () => true, () => this.algebra.bool(this.condition(node.right)));
      }
      case 'not':
        return this.algebra.bool(this.condition(node.value) ^ 1);
      case 'unary': {
        const v = this.algebra.number(this.evaluate(node.value), node.value);
        if (node.op === '-') return this.bits.neg(v);
        return int.isInt(v) ? int.not(v) : this.bits.not(v);
      }
      case 'choose': {
        const wire = this.condition(node.condition);
        if (wire === TRUE) return this.evaluate(node.yes);
        if (wire === FALSE) return this.evaluate(node.no);
        return this.branch(wire, () => this.evaluate(node.yes), () => this.evaluate(node.no));
      }
      case 'range': {
        const lo = this.algebra.number(this.evaluate(node.from), node.from);
        let hi = this.algebra.number(this.evaluate(node.to), node.to);
        if (node.open) hi = this.bits.sub(hi, 1);
        return new Range(lo, hi);
      }
      case 'list':
        return node.items.map((item) => this.evaluate(item));
      case 'comprehension':
        return this.comprehension(node);
      case 'index':
        return this.index(this.evaluate(node.list), this.evaluate(node.index), node);
      case 'call':
        return this.call(node, ignoreResult);
      case 'future':
        return this.future(node);
      default:
        throw new HindsightError(`I don't know how to work out "${node.type}".`, node);
    }
  }

  comprehension(node) {
    const out = [];
    const level = (depth) => {
      if (depth === node.loops.length) return void out.push(this.evaluate(node.value));
      const { index, item: name, list, condition } = node.loops[depth];
      const outer = this.scope;
      this.items(this.evaluate(list), node).forEach(({ guard, item }, k) => {
        if (guard !== TRUE) throw new HindsightError('How long this list is depends on the future.', node, 'Loop over it with "for" instead.');
        this.tick(node);
        this.scope = new Scope(outer);
        if (index) this.scope.vars.set(index, new Var(k));
        this.scope.vars.set(name, new Var(item));
        this.context.push(k);
        let keep = TRUE;
        if (condition) {
          keep = this.condition(condition);
          if (keep !== TRUE && keep !== FALSE) throw new HindsightError('Which items are kept here depends on the future.', condition, 'Keep every item and use "if ... then ... else" to choose its value.');
        }
        if (keep === TRUE) level(depth + 1);
        this.context.pop();
      });
      this.scope = outer;
    };
    level(0);
    return out;
  }

  /** Everything a loop will visit, with the wire that says whether it gets there. */
  items(list, node) {
    const { algebra, bits, circuit } = this;
    if (Array.isArray(list)) return list.map((item) => ({ guard: TRUE, item }));
    if (typeof list === 'string') return Array.from(list, (item) => ({ guard: TRUE, item }));
    if (list instanceof Range) {
      if (!isOpen(list)) {
        if (this.live && int.sub(list.hi, list.lo) > 5_000_000) throw new HindsightError('This loop is too long.', node);
        return algebra.expand(list, node).map((item) => ({ guard: TRUE, item }));
      }
      const from = list.lo instanceof Num ? list.lo.lo : list.lo;
      const to = list.hi instanceof Num ? list.hi.hi : list.hi;
      if (int.sub(to, from) > 10000) throw new HindsightError('This loop could run too many times to follow every future.', node, 'Give the number of rounds a smaller range.');
      const out = [];
      for (let k = Number(from); k <= to; k++) out.push({ guard: circuit.and(bits.le(list.lo, k), bits.le(k, list.hi)), item: k });
      return out;
    }
    if (isText(list)) {
      const letters = algebra.letters(list);
      if (!letters) throw new HindsightError('How long this text is depends on the future.', node, 'count() works on it, but looping does not.');
      return letters.map((code) => ({ guard: TRUE, item: algebra.letter(code) }));
    }
    if (list instanceof Union) {
      const all = list.options.map((o) => ({ guard: o.guard, items: this.items(o.value, node) }));
      const longest = Math.max(...all.map((o) => o.items.length));
      const out = [];
      for (let k = 0; k < longest; k++) {
        const here = all.filter((o) => k < o.items.length);
        out.push({
          guard: circuit.orAll(here.map((o) => circuit.and(o.guard, o.items[k].guard))),
          item: algebra.combine(here.map((o) => ({ guard: o.guard, value: o.items[k].item }))),
        });
      }
      return out;
    }
    algebra.refuseVague(list, node);
    if (isNumber(list)) throw new HindsightError("I can't loop over a number.", node, 'To count, use a range: for i in 1..10');
    throw new HindsightError(`I can't loop over ${kindOf(list)}.`, node);
  }

  binary(op, x, y, node) {
    const { algebra, bits } = this;
    if (typeof x === 'number' && typeof y === 'number') {
      if (op === '+') return int.add(x, y);
      if (op === '-') return int.sub(x, y);
      if (op === '*') return int.mul(x, y);
    }
    const kindX = x instanceof Union ? x.options[0].value : x;
    const kindY = y instanceof Union ? y.options[0].value : y;
    if (op === '+') {
      if (isText(kindX) || isText(kindY) || x instanceof Vague || y instanceof Vague) return algebra.concat(this.asText(x), this.asText(y));
      if (isList(x) && isList(y)) return [...algebra.expand(x, node), ...algebra.expand(y, node)];
    }
    if (x instanceof Union) return this.lift(x, (v) => this.binary(op, v, y, node));
    if (y instanceof Union) return this.lift(y, (v) => this.binary(op, x, v, node));
    if (op === '*' && int.isInt(y) && (Array.isArray(x) || typeof x === 'string')) {
      if (y < 0 || y > 1e6) throw new HindsightError(`I can't repeat something ${y} times.`, node);
      return typeof x === 'string' ? x.repeat(Number(y)) : [].concat(...Array.from({ length: Number(y) }, () => x));
    }
    const a = algebra.number(x, node.left);
    const b = algebra.number(y, node.right);
    const plain = int.isInt(a) && int.isInt(b);
    switch (op) {
      case '+':
        return bits_or_int(plain, () => int.add(a, b), () => bits.add(a, b));
      case '-':
        return bits_or_int(plain, () => int.sub(a, b), () => bits.sub(a, b));
      case '*':
        return bits_or_int(plain, () => int.mul(a, b), () => bits.mul(a, b));
      case '/':
      case 'mod': {
        if (b === 0) return this.crash(node, "I can't divide by zero.");
        if (plain) return op === '/' ? int.div(a, b) : int.mod(a, b);
        if (!int.isInt(b)) this.require(bits.eq(b, 0) ^ 1, node, 'crash', 'This would divide by zero.');
        const { quotient, rest } = bits.divmod(a, b);
        return op === '/' ? quotient : rest;
      }
      case '&':
        return bits_or_int(plain, () => int.and(a, b), () => bits.bitwise('and', a, b));
      case '|':
        return bits_or_int(plain, () => int.or(a, b), () => bits.bitwise('or', a, b));
      case '^':
        return bits_or_int(plain, () => int.xor(a, b), () => bits.bitwise('xor', a, b));
      case '<<':
      case '>>': {
        const top = int.isInt(b) ? b : b.hi;
        if (int.isInt(b) && b < 0) return this.crash(node, "I can't shift by a negative amount.");
        if (top > 4096) throw new HindsightError('That is too far to shift.', node);
        if (plain) return op === '<<' ? int.shl(a, b) : int.shr(a, b);
        if (int.isInt(b)) return op === '<<' ? bits.shl(a, b) : bits.shr(a, b);
        this.require(bits.le(0, b), node, 'crash', 'This would shift by a negative amount.');
        return algebra.combine(algebra.enumerate(b, 4097).filter((o) => o.value >= 0).map((o) => ({ guard: o.guard, value: op === '<<' ? bits.shl(a, o.value) : bits.shr(a, o.value) })));
      }
      case '**': {
        if (int.isInt(b)) {
          if (b < 0) return this.crash(node, "I can't raise to a negative power.");
          if (b > 10000) throw new HindsightError('That power is too large.', node);
          if (plain) return int.pow(a, b);
          let result = 1;
          for (let i = 0; i < b; i++) result = bits.mul(result, a);
          return result;
        }
        this.require(bits.le(0, b), node, 'crash', 'This would raise to a negative power.');
        const powers = algebra.enumerate(b, 64);
        if (!powers) throw new HindsightError('The power depends on the future and could be very large.', node);
        return algebra.combine(powers.filter((o) => o.value >= 0).map((o) => ({ guard: o.guard, value: this.binary('**', a, o.value, node) })));
      }
      default:
        throw new HindsightError(`I don't know the operator "${op}".`, node);
    }
  }

  compare(op, x, y, node) {
    const { algebra, circuit } = this;
    if (typeof x === 'number' && typeof y === 'number') {
      switch (op) {
        case '==': return x === y;
        case '!=': return x !== y;
        case '<': return x < y;
        case '<=': return x <= y;
        case '>': return x > y;
        case '>=': return x >= y;
        default: break;
      }
    }
    switch (op) {
      case '==': return algebra.bool(algebra.equal(x, y, node));
      case '!=': return algebra.bool(algebra.equal(x, y, node) ^ 1);
      case '<': return algebra.bool(algebra.less(x, y, node));
      case '>=': return algebra.bool(algebra.less(x, y, node) ^ 1);
      case '>': return algebra.bool(algebra.less(y, x, node));
      case '<=': return algebra.bool(algebra.less(y, x, node) ^ 1);
      case 'in': {
        if (y instanceof Range) {
          const n = algebra.number(x, node.left);
          return algebra.bool(circuit.and(algebra.less(n, y.lo, node) ^ 1, algebra.less(y.hi, n, node) ^ 1));
        }
        if (typeof x === 'string' && typeof y === 'string') return y.includes(x);
        const wires = this.items(y, node.right).map(({ guard, item }) => circuit.and(guard, algebra.equal(x, item, node)));
        return algebra.bool(circuit.orAll(wires));
      }
      default:
        throw new HindsightError(`I don't know the comparison "${op}".`, node);
    }
  }

  asText(v) {
    if (isText(v) || v instanceof Vague) return v;
    if (v instanceof Union && v.options.every((o) => typeof o.value === 'string')) return v;
    if (!isOpen(v)) return show(v);
    if (v instanceof Num) {
      const options = this.algebra.enumerate(v, 300);
      return options ? this.algebra.combine(options.map((o) => ({ guard: o.guard, value: String(o.value) }))) : new Vague('the digits of a number with a very wide range');
    }
    if (v instanceof Bool) return this.algebra.combine([{ guard: v.wire, value: 'true' }, { guard: v.wire ^ 1, value: 'false' }]);
    if (v instanceof Union) return this.lift(v, (o) => this.asText(o));
    return new Vague('a list turned into text');
  }

  slice(list, range, node) {
    if (isOpen(range)) throw new HindsightError('Which part to take has to be known in advance.', node.index);
    const whole = isText(list) ? this.algebra.letters(list) : this.algebra.expand(list, node);
    if (!whole) throw new HindsightError('How long this text is depends on the future.', node);
    if (range.lo < 0 || range.hi >= whole.length) return this.crash(node, `Items ${range.lo} to ${range.hi} are not all there: the last one is number ${whole.length - 1}.`);
    const part = whole.slice(Number(range.lo), Number(range.hi) + 1);
    return isText(list) ? this.algebra.text(part.map((c) => this.algebra.letter(c))) : part;
  }

  index(list, i, node) {
    const { algebra, bits, circuit } = this;
    if (list instanceof Union && !(isText(list.options[0].value) && algebra.letters(list))) return this.lift(list, (l) => this.index(l, i, node));
    if (i instanceof Range) return this.slice(list, i, node);
    if (i instanceof Union) return this.lift(i, (k) => this.index(list, k, node));
    const k = algebra.number(i, node.index || node);
    if (list instanceof Range) list = algebra.expand(list, node);
    let row = list;
    const textual = !Array.isArray(list);
    if (textual) {
      algebra.refuseVague(list, node);
      if (!isText(list) && !(list instanceof Union)) throw new HindsightError(`I can't look inside ${kindOf(list)}.`, node, isNumber(list) ? 'Only lists and text have numbered items.' : '');
      row = algebra.letters(list);
      if (!row) throw new HindsightError('How long this text is depends on the future, so its letters have no fixed places.', node, 'count() still works on it.');
    }
    const wrap = (v) => (textual ? algebra.letter(v) : v);
    const missing = () => (row.length === 0 ? 'This list is empty.' : `Item ${show(k)} does not exist: the items are numbered 0 to ${row.length - 1}.`);
    if (int.isInt(k)) return k >= 0 && k < row.length ? wrap(row[Number(k)]) : this.crash(node, missing());
    const inside = circuit.and(bits.le(0, k), bits.lt(k, row.length));
    this.require(inside, node, 'crash', 'This would look past the end of a list.');
    const from = Math.max(0, Number(k.lo));
    const to = Math.min(row.length - 1, Number(k.hi));
    const options = [];
    for (let n = from; n <= to; n++) options.push({ guard: bits.eq(k, n), value: wrap(row[n]) });
    return algebra.combine(options);
  }

  /** A copy of the list with one item replaced. Lists are values: nothing is shared. */
  store(list, path, value, node) {
    if (path.length === 0) return value;
    const { algebra, bits, circuit } = this;
    const [i, ...rest] = path;
    if (list instanceof Union) return this.lift(list, (l) => this.store(l, path, value, node));
    if (list instanceof Range) list = algebra.expand(list, node);
    if (isText(list)) {
      const letters = algebra.letters(list);
      if (!letters) throw new HindsightError('How long this text is depends on the future, so its letters have no fixed places.', node);
      return algebra.text(this.store(letters.map((c) => algebra.letter(c)), path, value, node));
    }
    if (!Array.isArray(list)) throw new HindsightError(`I can't look inside ${kindOf(list)}.`, node);
    const k = algebra.number(i, node);
    if (int.isInt(k)) {
      if (k < 0 || k >= list.length) return this.crash(node, `Item ${k} does not exist: the items are numbered 0 to ${list.length - 1}.`);
      const copy = list.slice();
      copy[Number(k)] = this.store(list[Number(k)], rest, value, node);
      return copy;
    }
    this.require(circuit.and(bits.le(0, k), bits.lt(k, list.length)), node, 'crash', 'This would write past the end of a list.');
    return list.map((old, n) => {
      const hit = bits.eq(k, n);
      return hit === FALSE ? old : algebra.merge(hit, rest.length ? this.store(old, rest, value, node) : value, old);
    });
  }

  call(node, ignoreResult) {
    const f = this.program.functions.get(node.name);
    if (!f) {
      const builtin = Object.hasOwn(BUILTINS, node.name) ? BUILTINS[node.name] : null;
      if (!builtin) {
        const close = nearest(node.name, [...this.program.functions.keys(), ...Object.keys(BUILTINS)]);
        throw new HindsightError(`There is no function called "${node.name}".`, node, close ? `Did you mean "${close}"?` : '');
      }
      const args = node.args.map((a) => this.evaluate(a));
      const [least, most] = builtin.takes;
      if (args.length < least || args.length > most) throw new HindsightError(`${node.name}() takes ${least === most ? least : `${least} to ${most === Infinity ? 'any number of' : most}`} value${most === 1 ? '' : 's'}, not ${args.length}.`, node);
      return builtin.run(this, args, node);
    }
    if (node.args.length !== f.params.length) throw new HindsightError(`${f.name}() takes ${f.params.length} value${f.params.length === 1 ? '' : 's'}, not ${node.args.length}.`, node);
    const args = node.args.map((a) => this.evaluate(a));
    if (this.depth >= this.limits.calls) {
      if (this.live || this.path === TRUE) throw new HindsightError(`${f.name}() keeps calling itself.`, node);
      this.cut = true;
      this.require(FALSE, node, 'limit', `${f.name}() called itself more than ${this.limits.calls} times.`);
    }
    if (this.depth > 0 && this.depth % 8 === 0 && !this.reachable()) throw new DeadEnd();
    this.tick(node);
    const { scope, frame, loop, handled } = this;
    const own = { returned: new Var(false), result: new Var(NOTHING) };
    this.scope = new Scope(this.globals);
    f.params.forEach((p, i) => this.scope.vars.set(p, new Var(args[i])));
    this.frame = own;
    this.loop = null;
    this.handled = FALSE;
    this.depth++;
    this.context.push(`c${node.id}`);
    this.sequence(f.body, 0);
    this.context.pop();
    this.depth--;
    Object.assign(this, { scope, frame, loop, handled });
    if (ignoreResult) return NOTHING;
    const returned = this.algebra.wire(own.returned.value);
    if (returned !== TRUE && own.result.value !== NOTHING) this.require(returned, node, 'crash', `${f.name}() ended without returning anything.`);
    if (own.result.value === NOTHING) {
      if (this.live || this.path === TRUE) throw new HindsightError(`${f.name}() doesn't return anything here, but its result is used.`, node);
      this.crash(node, `${f.name}() ended without returning anything.`);
    }
    return own.result.value;
  }

  // ------------------------------------------------------------------- extras

  convertInput(given, like, node) {
    if (isNumber(like)) {
      if (int.isInt(given)) return given;
      const digits = String(given).trim().replaceAll(/[_,]/g, '');
      if (!/^-?(\d+|0x[0-9a-f]+)$/i.test(digits)) throw new HindsightError(`"${node.name}" needs to be a whole number, not "${given}".`, node);
      return int.add(digits.startsWith('-') ? -BigInt(digits.slice(1)) : BigInt(digits), 0);
    }
    if (typeof like === 'boolean') return given === true || given === 'true';
    return String(given);
  }

  /** Rows of cells: booleans become dots, everything else becomes a label. */
  picture(v, node) {
    const rows = typeof v === 'string' ? v.split('\n') : v instanceof Range ? this.algebra.expand(v, node) : v;
    if (!Array.isArray(rows)) throw new HindsightError('A picture is a list of rows.', node);
    const nested = rows.some((r) => isList(r) || typeof r === 'string') ? rows : [rows];
    return nested.map((row) => (typeof row === 'string' ? Array.from(row) : row instanceof Range ? this.algebra.expand(row, node) : Array.isArray(row) ? row : [row]).map((cell) => (typeof cell === 'bigint' ? String(cell) : Array.isArray(cell) ? show(cell) : cell)));
  }
}

const bits_or_int = (plain, exact, wired) => (plain ? exact() : wired());

/** Does this expression hand over values straight from the future? */
function fromFuture(node) {
  if (node.type === 'future') return true;
  if (node.type === 'comprehension') return fromFuture(node.value);
  return node.type === 'list' && node.items.length > 0 && node.items.every(fromFuture);
}

function nearest(word, options) {
  let best = null;
  let bestDistance = 3;
  for (const option of options) {
    const row = Array.from({ length: option.length + 1 }, (_, i) => i);
    for (let i = 1; i <= word.length; i++) {
      let corner = row[0];
      row[0] = i;
      for (let j = 1; j <= option.length; j++) {
        const cost = Math.min(row[j] + 1, row[j - 1] + 1, corner + (word[i - 1] === option[j - 1] ? 0 : 1));
        corner = row[j];
        row[j] = cost;
      }
    }
    if (row[option.length] < bestDistance && row[option.length] < Math.max(word.length, option.length)) {
      bestDistance = row[option.length];
      best = option;
    }
  }
  return best;
}

// --------------------------------------------------------- built-in functions

export const CONSTANTS = { alphabet: 'abcdefghijklmnopqrstuvwxyz' };

const numbers = (t, args, node) => {
  const list = args.length === 1 && (isList(args[0]) || args[0] instanceof Union) ? args[0] : args;
  return t.items(list, node).map(({ guard, item }) => {
    const n = t.algebra.number(item, node);
    return guard === TRUE ? n : t.bits.ite(guard, n, 0);
  });
};
const letterCodes = (t, v, node, what) => {
  const letters = isText(v) || v instanceof Union ? t.algebra.letters(v) : null;
  if (!letters) throw new HindsightError(`${what} needs text whose length is known.`, node);
  return letters;
};
/** Rewrite text word by word, even where the words are not settled yet. */
const rewrite = (f) => (t, [v], node) => {
  if (typeof v === 'string') return f(v);
  if (v instanceof Union) return t.lift(v, (o) => rewrite(f)(t, [o], node));
  if (v instanceof Vague) return v;
  if (!(v instanceof Text)) throw new HindsightError(`This works on text, not on ${kindOf(v)}.`, node);
  return t.algebra.text(
    v.parts.map((part) => {
      if (!(part instanceof Num)) return rewrite(f)(t, [part], node);
      const options = t.algebra.enumerate(part, 256);
      return options ? t.algebra.combine(options.map((o) => ({ guard: o.guard, value: f(String.fromCodePoint(o.value)) }))) : new Vague('rewritten text');
    }),
  );
};

export const BUILTINS = {
  len: { takes: [1, 1], run: (t, [v], node) => t.algebra.length(v, node) },
  sum: { takes: [1, Infinity], run: (t, args, node) => t.bits.sum(numbers(t, args, node)) },
  min: { takes: [1, Infinity], run: (t, args, node) => extreme(t, args, node, (a, b) => t.bits.lt(a, b)) },
  max: { takes: [1, Infinity], run: (t, args, node) => extreme(t, args, node, (a, b) => t.bits.lt(b, a)) },
  abs: {
    takes: [1, 1],
    run: (t, [v], node) => {
      const n = t.algebra.number(v, node);
      if (int.isInt(n)) return int.abs(n);
      return t.bits.clamp(t.bits.ite(t.bits.lt(n, 0), t.bits.neg(n), n), 0, int.max(int.abs(n.lo), int.abs(n.hi)));
    },
  },
  any: { takes: [1, 1], run: (t, [v], node) => t.algebra.bool(t.circuit.orAll(t.items(v, node).map(({ guard, item }) => t.circuit.and(guard, t.algebra.wire(item, node))))) },
  all: { takes: [1, 1], run: (t, [v], node) => t.algebra.bool(t.circuit.andAll(t.items(v, node).map(({ guard, item }) => t.circuit.or(guard ^ 1, t.algebra.wire(item, node))))) },
  count: {
    takes: [2, 2],
    run: (t, [where, what], node) => {
      const sample = where instanceof Union ? where.options[0].value : where;
      if (where instanceof Vague) t.algebra.refuseVague(where, node);
      if (isText(sample)) {
        if (typeof what === 'string') {
          if (what === '') throw new HindsightError("I can't count nothing.", node);
          if (typeof where === 'string' || what.length === 1) return t.algebra.tally(where, what, node);
          throw new HindsightError('In text that depends on the future, only single letters can be counted.', node);
        }
        const letters = letterCodes(t, where, node, 'Counting an unknown letter');
        const [code] = letterCodes(t, what, node, 'Counting');
        return t.bits.sum(letters.map((l) => t.algebra.number(t.algebra.bool(t.bits.eq(l, code)))));
      }
      return t.bits.sum(t.items(where, node).map(({ guard, item }) => t.algebra.number(t.algebra.bool(t.circuit.and(guard, t.algebra.equal(item, what, node))))));
    },
  },
  distinct: { takes: [1, 1], run: (t, [v], node) => distinct(t, t.items(v, node), node) },
  words: {
    takes: [1, 1],
    run: (t, [v], node) => {
      const n = t.algebra.number(v, node);
      if (int.isInt(n)) return inWords(n);
      const options = t.algebra.enumerate(n, 400);
      return options ? t.algebra.combine(options.map((o) => ({ guard: o.guard, value: inWords(o.value) }))) : new Vague('a number written out in words');
    },
  },
  text: { takes: [1, 1], run: (t, [v]) => t.asText(v) },
  code: {
    takes: [1, 1],
    run: (t, [v], node) => {
      const letters = letterCodes(t, v, node, 'code()');
      if (letters.length !== 1) throw new HindsightError('code() works on a single letter.', node);
      return letters[0];
    },
  },
  letter: { takes: [1, 1], run: (t, [v], node) => t.algebra.letter(t.algebra.number(v, node)) },
  join: {
    takes: [1, 2],
    run: (t, [list, between = ''], node) => {
      const parts = [];
      t.items(list, node).forEach(({ guard, item }, i) => {
        if (guard !== TRUE) throw new HindsightError('How long this list is depends on the future.', node);
        if (i > 0) parts.push(between);
        parts.push(t.asText(item));
      });
      return t.algebra.text(parts);
    },
  },
  split: {
    takes: [1, 2],
    run: (t, [v, by = ' '], node) => {
      if (typeof v !== 'string') throw new HindsightError('split() needs text that is already known.', node);
      return v.split(by);
    },
  },
  upper: { takes: [1, 1], run: rewrite((s) => s.toUpperCase()) },
  lower: { takes: [1, 1], run: rewrite((s) => s.toLowerCase()) },
  reverse: {
    takes: [1, 1],
    run: (t, [v], node) => {
      if (isText(v)) return t.algebra.text(letterCodes(t, v, node, 'reverse()').reverse().map((c) => t.algebra.letter(c)));
      return t.algebra.expand(v, node).slice().reverse();
    },
  },
  pixels: {
    takes: [1, 3],
    run: (t, [v, gap = 1, margin = 0], node) => {
      if (typeof v !== 'string') throw new HindsightError('pixels() needs text that is already known.', node);
      const dots = pixels(v, Number(gap), Number(margin));
      if (!dots) throw new HindsightError(`I can only draw letters, digits and a few signs, not all of "${v}".`, node);
      return dots;
    },
  },
  columns: {
    takes: [1, 1],
    run: (t, [v], node) => {
      const rows = t.algebra.expand(v, node).map((r) => t.items(r, node).map((o) => o.item));
      return rows.length === 0 ? [] : rows[0].map((_, c) => rows.map((r) => r[c]));
    },
  },
};

function extreme(t, args, node, better) {
  const list = numbers(t, args, node);
  if (list.length === 0) throw new HindsightError('There is nothing to compare.', node);
  return list.reduce((a, b) => t.bits.ite(better(b, a), b, a));
}

/** No two alike. Small ranges get the stronger one-place-per-value rules. */
function distinct(t, items, node) {
  const { algebra, bits, circuit } = t;
  const values = items.map(({ guard, item }) => {
    if (guard !== TRUE) throw new HindsightError('How long this list is depends on the future.', node);
    return item;
  });
  const rules = [];
  if (values.length && values.every(isNumber)) {
    const lo = values.map((v) => (v instanceof Num ? v.lo : v)).reduce(int.min);
    const hi = values.map((v) => (v instanceof Num ? v.hi : v)).reduce(int.max);
    const size = int.add(int.sub(hi, lo), 1);
    if (size < values.length) return false;
    if (size <= 64) {
      for (let k = lo; k <= hi; k++) {
        const here = values.map((v) => bits.eq(v, k)).filter((w) => w !== FALSE);
        for (let i = 0; i < here.length; i++) for (let j = 0; j < i; j++) rules.push(circuit.and(here[i], here[j]) ^ 1);
        if (size === values.length) rules.push(circuit.orAll(here));
      }
      return algebra.bool(circuit.andAll(rules));
    }
  }
  for (let i = 0; i < values.length; i++) for (let j = 0; j < i; j++) rules.push(algebra.equal(values[i], values[j], node) ^ 1);
  return algebra.bool(circuit.andAll(rules));
}

export { isBool };
