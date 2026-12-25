// engine.js: from a program to a consistent timeline, or to proof that none exists.
//
//   source -> parse -> every future at once (timeline.js) -> circuit -> clauses
//          -> simplify -> split into independent parts -> solve
//          -> replay the answer for real, checking every rule again
//
// A Session is built once and then stepped, so a page or a terminal can show what
// the solver is trying while it works.

import { certify } from './certify.js';
import { FALSE, TRUE } from './circuit.js';
import { Collapse, HindsightError } from './errors.js';
import { parse } from './parser.js';
import { SAT, Solver, UNKNOWN, UNSAT } from './sat.js';
import { restore, simplify } from './simplify.js';
import { Timeline } from './timeline.js';
import { Algebra } from './values.js';

const now = typeof performance !== 'undefined' ? () => performance.now() : () => Date.now();

export class Session {
  /**
   * @param source   program text (or an already parsed program)
   * @param options.inputs  values for `input` statements
   * @param options.worlds  1 for a single self-consistent history; more to let a
   *                        message sent in one universe arrive in the next
   * @param options.seed, options.style   vary these to search differently in parallel
   * @param options.certify  keep a proof log so "impossible" can be checked
   */
  constructor(source, { inputs = {}, worlds = 1, seed = 1, style = 'auto', certify: wantProof = false, limits = {} } = {}) {
    const began = now();
    this.program = typeof source === 'string' ? parse(source) : source;
    this.options = { inputs, worlds, seed, style, limits };
    this.wantProof = wantProof;
    this.status = 'searching';
    this.time = { build: 0, solve: 0 };

    const algebra = new Algebra();
    this.circuit = algebra.circuit;
    this.runs = [];
    for (let i = 0; i < worlds; i++) this.runs.push(new Timeline(this.program, { algebra, inputs, limits }).run());
    this.rules = this.runs.flatMap((run) => run.rules);
    this.runs.forEach((run, i) => this.link(run, this.runs[(i + 1) % worlds], algebra));
    this.proofs = this.runs.flatMap((run) => run.proofs);
    this.proving = this.proofs.length > 0;
    this.cut = this.runs.some((run) => run.cut);

    this.goals = this.rules.map((r) => r.wire);
    if (this.proving) this.goals.push(this.circuit.orAll(this.proofs.map((p) => p.wire ^ 1)));
    this.prepare();
    this.time.build = now() - began;
  }

  /** Whatever one timeline sends back has to be what the next one received. */
  link(from, to, algebra) {
    for (const { node, path, mail, index, value } of from.sends) {
      const before = to.path;
      to.path = path;
      try {
        const mailbox = to.mailbox(mail, index, node.target);
        const same = algebra.equal(value, mailbox, node);
        const wire = this.circuit.or(path ^ 1, same);
        if (wire !== TRUE) this.rules.push({ wire, line: node.line, kind: 'send', message: null });
      } catch (error) {
        if (error instanceof HindsightError || error instanceof RangeError) throw error;
      } finally {
        to.path = before;
      }
    }
  }

  prepare() {
    const keep = [];
    const collect = (wire) => {
      keep.push(wire);
      return 0;
    };
    for (const run of this.runs) for (const a of run.arrivals) a.decode(collect);
    this.inputs = [...new Set(keep.filter((w) => w > TRUE))];

    const { clauses, variables, variable } = this.circuit.toClauses(this.goals, { keep: this.inputs });
    this.variable = variable;
    this.variables = variables;
    const frozen = new Uint8Array(variables);
    for (const w of this.inputs) frozen[variable[w >> 1]] = 1;
    this.proof = this.wantProof ? [] : null;
    if (this.proof) this.original = clauses;
    const small = simplify({ clauses, variables, frozen, proof: this.proof });
    this.small = small;
    this.stats = {
      wires: this.circuit.wires,
      variables,
      clauses: clauses.length,
      kernelVariables: 0,
      kernelClauses: small.clauses.length,
      collapsed: 0,
    };
    if (!small.ok) {
      this.parts = [];
      this.status = this.proving ? 'proved' : 'paradox';
      return;
    }
    this.parts = this.split(small);
    this.stats.kernelVariables = this.parts.reduce((n, p) => n + p.back.length, 0);
  }

  /** Unknowns that never meet in a rule can be solved separately. */
  split({ clauses, forced, removed }) {
    const parent = new Int32Array(this.variables).map((_, i) => i);
    const root = (v) => {
      while (parent[v] !== v) {
        parent[v] = parent[parent[v]];
        v = parent[v];
      }
      return v;
    };
    for (const c of clauses) for (let i = 1; i < c.length; i++) parent[root(c[i] >> 1)] = root(c[0] >> 1);

    this.base = new Uint8Array(this.variables); // values settled before searching
    const settled = new Uint8Array(this.variables);
    for (const lit of forced) {
      this.base[lit >> 1] = (lit & 1) ^ 1;
      settled[lit >> 1] = 1;
    }
    const groups = new Map();
    const local = new Int32Array(this.variables).fill(-1);
    const part = (v) => {
      const r = root(v);
      let g = groups.get(r);
      if (!g) groups.set(r, (g = { back: [], clauses: [], found: [], at: 0, complete: false }));
      if (local[v] < 0) {
        local[v] = g.back.length;
        g.back.push(v);
      }
      return g;
    };
    for (const c of clauses) {
      const g = part(c[0] >> 1);
      g.clauses.push(c.map((lit) => (part(lit >> 1), local[lit >> 1] * 2 + (lit & 1))));
    }
    // Messages no rule cares about are still part of the story.
    const loose = [];
    for (const w of this.inputs) {
      const v = this.variable[w >> 1];
      if (local[v] < 0 && !settled[v] && !removed[v]) loose.push(v);
    }
    if (loose.length) {
      const g = { back: loose, clauses: [], found: [], at: 0, complete: false };
      loose.forEach((v, i) => (local[v] = i));
      groups.set('loose', g);
    }

    const { seed, style } = this.options;
    const isInput = new Set(this.inputs.map((w) => this.variable[w >> 1]));
    return [...groups.values()].map((g, k) => {
      g.turn = k; // parts are solved in this order
      const log = this.proof && { push: (entry) => this.proof.push(entry.forget ? { forget: entry.forget.map((l) => g.back[l >> 1] * 2 + (l & 1)) } : entry.map((l) => g.back[l >> 1] * 2 + (l & 1))) };
      g.solver = new Solver(g.back.length, { seed: seed + k * 7919, style, proof: log || null });
      for (const c of g.clauses) g.solver.addClause(c);
      g.inputs = g.back.map((v, i) => (isInput.has(v) ? i : -1)).filter((i) => i >= 0);
      // Nothing but the message itself: any value will do, so don't always pick the first.
      if (g.inputs.length === g.back.length) for (const i of g.inputs) g.solver.suggest(i, g.solver.random() & 1024);
      g.clauses = null;
      return g;
    });
  }

  // ------------------------------------------------------------------ search

  get settled() {
    return this.status !== 'searching';
  }

  /** Search for up to `ms` milliseconds. Returns the status. */
  step(ms = Infinity) {
    const began = now();
    while (!this.settled) {
      let part = null;
      for (const p of this.parts) if (p.found.length === 0 && (!part || p.turn < part.turn)) part = p;
      if (!part) {
        this.status = this.proving ? 'refuted' : 'consistent';
        break;
      }
      const result = this.advance(part, ms - (now() - began));
      if (result === UNSAT) this.status = this.proving ? 'proved' : 'paradox';
      if (result === UNKNOWN) break;
    }
    this.time.solve += now() - began;
    this.stats.collapsed = this.parts.reduce((n, p) => n + p.solver.conflicts, 0);
    return this.status;
  }

  /** Look for one more way to solve this part. */
  advance(part, ms) {
    if (part.complete) return UNSAT;
    const result = part.solver.solve({ timeLimit: ms });
    if (result === SAT) this.remember(part, part.solver.model);
    if (result === UNSAT) part.complete = true;
    return result;
  }

  remember(part, model) {
    part.found.push(model);
    // Never offer the same answer twice.
    const block = part.inputs.map((i) => i * 2 + (model[i] ? 1 : 0));
    if (block.length === 0 || !part.solver.addClause(block)) part.complete = true;
  }

  /** Take over an answer that another searcher found for one of the parts. */
  absorb(index, model) {
    const part = this.parts[index];
    if (part.found.length === 0 && model.length === part.back.length) this.remember(part, model);
  }

  /** Read the wires, either from a finished answer or from the solver's current hunch. */
  reader(hunch = false) {
    const full = this.base.slice();
    for (const part of this.parts) {
      const model = part.found[part.at];
      for (let i = 0; i < part.back.length; i++) full[part.back[i]] = model ? model[i] : hunch ? part.solver.guess(i) : 0;
    }
    restore(full, this.small.steps);
    return (wire) => {
      if (wire <= TRUE) return wire;
      const v = this.variable[wire >> 1];
      return (v < 0 ? 0 : full[v]) ^ (wire & 1);
    };
  }

  received(read) {
    return this.runs.map((run) => new Map(run.arrivals.map((a) => [a.key, a.decode(read)])));
  }

  // ----------------------------------------------------------------- answers

  /** What the program would print if the solver's current guess were the truth. */
  ghost() {
    try {
      const read = this.reader(true);
      return this.received(read).map((received) => {
        const run = new Timeline(this.program, { received, inputs: this.options.inputs, ghost: true, limits: { steps: 400_000 } });
        try {
          run.run();
        } catch {
          // A wrong future may well crash the program. That is what makes it wrong.
        }
        return this.describe(run);
      });
    } catch {
      return null;
    }
  }

  /** Run the program for real with the answer, and check every rule once more. */
  replay() {
    const read = this.reader();
    const received = this.received(read);
    const runs = received.map((r) => new Timeline(this.program, { received: r, inputs: this.options.inputs, limits: this.options.limits }));
    try {
      for (const run of runs) run.run();
      runs.forEach((run, i) => {
        const next = runs[(i + 1) % runs.length];
        for (const { node, mail, index, value } of run.sends) {
          const arrived = next.mailbox(mail, index, node.target);
          if (run.algebra.equal(value, arrived, node) !== TRUE) throw new Collapse('What was sent back is not what had arrived.', node.line);
        }
      });
    } catch (error) {
      if (!(error instanceof Collapse)) throw error;
      throw new Error(`The solver's answer failed the replay on line ${error.line}: ${error.message} This is a bug in Hindsight, please report it.`);
    }
    if (this.proving && !runs.some((run) => run.proofs.some((p) => p.wire === FALSE))) throw new Error("The counterexample doesn't break any claim. This is a bug in Hindsight, please report it.");
    return runs.map((run) => this.describe(run));
  }

  describe(run) {
    const arrivals = [];
    for (const [mail, value] of run.mailboxes) arrivals.push({ mail, line: this.program.lines.get(parseInt(mail, 10)), value });
    return { output: run.output, arrivals, broken: run.broken, failed: run.proofs.filter((p) => p.wire === FALSE).map((p) => p.line) };
  }

  /** Move on to a timeline that differs from all earlier ones. False when there is none. */
  next(ms = Infinity) {
    const began = now();
    for (const part of this.parts) {
      if (part.at + 1 < part.found.length) {
        part.at++;
        return true;
      }
      if (!part.complete) {
        for (const i of part.inputs) part.solver.suggest(i, part.solver.random() & 1024);
        const result = this.advance(part, ms - (now() - began));
        this.time.solve += now() - began;
        if (result === SAT) {
          part.at++;
          return true;
        }
        if (result === UNKNOWN) return null;
      }
      part.at = 0; // this part is used up: start it over and move the next one on
    }
    return false;
  }

  /** How many timelines there are, up to a limit. { count, exact } */
  countTimelines({ limit = 10000, ms = 3000 } = {}) {
    const deadline = now() + ms;
    let count = 1n;
    let exact = true;
    for (const part of this.parts) {
      while (!part.complete && part.found.length < limit && now() < deadline) if (this.advance(part, deadline - now()) === UNKNOWN) break;
      if (!part.complete) {
        if (part.solver.trivial) {
          count *= 2n ** BigInt(part.inputs.length);
          continue;
        }
        exact = false;
      }
      count *= BigInt(Math.max(1, part.found.length));
    }
    return { count, exact };
  }

  // ---------------------------------------------------------------- paradoxes

  /** The smallest set of lines we can find that already contradict each other. */
  blame(ms = 2000) {
    const deadline = now() + ms;
    const groups = new Map();
    for (const r of this.rules) {
      if (r.kind === 'range') continue;
      const key = `${r.line}:${r.kind}`;
      if (!groups.has(key)) groups.set(key, { line: r.line, kind: r.kind, wires: [] });
      groups.get(key).wires.push(r.wire);
    }
    const list = [...groups.values()];
    const always = this.rules.filter((r) => r.kind === 'range').map((r) => r.wire);
    const roots = [...list.map((g) => this.circuit.andAll(g.wires)), this.circuit.andAll(always)];
    const { clauses, variables, groupLits } = this.circuit.toClauses(roots, { selectors: true });
    const solver = new Solver(variables, { style: 'focused' });
    for (const c of clauses) solver.addClause(c);
    const base = groupLits.has(list.length) ? [groupLits.get(list.length)] : [];
    const at = new Map([...groupLits].map(([group, lit]) => [lit, group]));
    let suspects = [...groupLits].filter(([group]) => group < list.length).map(([, lit]) => lit);
    const test = (assumptions) => solver.solve({ assumptions: [...base, ...assumptions], timeLimit: Math.max(0, deadline - now()) });
    if (test(suspects) !== UNSAT) return null;
    suspects = suspects.filter((lit) => solver.core.includes(lit));
    for (const lit of suspects.slice()) {
      if (now() > deadline || suspects.length === 1) break;
      const without = suspects.filter((l) => l !== lit);
      if (test(without) === UNSAT) suspects = without.filter((l) => solver.core.includes(l));
    }
    return suspects.map((lit) => list[at.get(lit)]).map(({ line, kind }) => ({ line, kind })).sort((a, b) => a.line - b.line);
  }

  /** Check the proof log of an impossible program with an independent checker. */
  certificate() {
    if (!this.proof) throw new Error('Start the session with { certify: true } to keep a proof.');
    return certify(this.variables, this.original, this.proof);
  }
}

/**
 * Run a program to the end.
 *
 *   const { status, output } = run('let n = from the future in 2..99 ...');
 *
 * status is one of
 *   consistent  a timeline exists; output holds what it printed
 *   paradox     no timeline can exist
 *   proved      every `prove` holds in every timeline
 *   refuted     a `prove` fails; output shows a timeline where it does
 *   unknown     the time limit ran out
 */
export function run(source, { timeLimit = Infinity, onProgress = null, blame = true, ...options } = {}) {
  const session = new Session(source, options);
  const deadline = now() + timeLimit;
  while (!session.settled && now() < deadline) {
    session.step(onProgress ? Math.min(50, deadline - now()) : deadline - now());
    if (onProgress && !session.settled) onProgress(session);
  }
  return summarize(session, { blame });
}

export function summarize(session, { blame = true } = {}) {
  const status = session.settled ? session.status : 'unknown';
  const result = { status, worlds: [], output: [], stats: session.stats, time: session.time, cut: session.cut, session };
  if (status === 'consistent' || status === 'refuted') {
    result.worlds = session.replay();
    result.output = result.worlds.flatMap((w) => w.output);
  }
  if (status === 'paradox' && blame) result.blame = session.blame();
  return result;
}
