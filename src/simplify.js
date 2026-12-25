// simplify.js: shrink the puzzle before anybody tries to solve it.
//
// Turning a program into clauses creates thousands of helper variables. Most of them
// can be argued away: follow forced values, merge variables that must be equal, drop
// clauses another clause already covers, and replace a variable by everything it
// implied. Each step keeps the puzzle equivalent, and each one records how to work
// out the missing variables again once a solution is known.

const signature = (lits) => {
  let s = 0;
  for (let i = 0; i < lits.length; i++) s |= 1 << ((lits[i] >> 1) * 7 + (lits[i] >> 1 >> 5)) % 31;
  return s;
};

export function simplify({ clauses: input, variables, frozen = null, proof = null, timeLimit = 1500 }) {
  const now = typeof performance !== 'undefined' ? () => performance.now() : () => Date.now();
  const deadline = now() + timeLimit;
  const cls = [];
  const sig = [];
  const occ = Array.from({ length: 2 * variables }, () => []);
  const value = new Int8Array(2 * variables);
  const removed = new Uint8Array(variables); // substituted or eliminated
  const steps = []; // how to bring removed variables back
  const units = [];
  const touched = new Set();
  const fresh = [];
  let ok = true;

  const log = (lits) => proof && proof.push(lits.slice());
  const forget = (lits) => proof && proof.push({ forget: lits.slice() });

  const kill = (c, quiet) => {
    const lits = cls[c];
    if (!lits) return;
    cls[c] = null;
    if (!quiet) forget(lits);
    for (let i = 0; i < lits.length; i++) touched.add(lits[i] >> 1);
  };

  const insert = (lits) => {
    if (lits.length === 0) {
      ok = false;
    } else if (lits.length === 1) {
      units.push(lits[0]);
    } else {
      const c = cls.length;
      cls.push(lits);
      sig.push(signature(lits));
      for (let i = 0; i < lits.length; i++) {
        occ[lits[i]].push(c);
        touched.add(lits[i] >> 1);
      }
      fresh.push(c);
    }
  };

  /** Sorted, without repeats. null when always true. */
  const tidy = (lits) => {
    const sorted = Array.from(lits).sort((a, b) => a - b);
    const out = [];
    for (const lit of sorted) {
      if (value[lit] > 0) return null;
      const last = out[out.length - 1];
      if (value[lit] < 0 || lit === last) continue;
      if (last !== undefined && lit === (last ^ 1)) return null;
      out.push(lit);
    }
    return out;
  };

  const live = (lit) => {
    const list = occ[lit];
    let j = 0;
    for (let i = 0; i < list.length; i++) {
      const lits = cls[list[i]];
      if (lits && lits.includes(lit)) list[j++] = list[i];
    }
    list.length = j;
    return list;
  };

  const strengthen = (c, lit) => {
    const old = cls[c];
    const lits = old.filter((q) => q !== lit);
    log(lits);
    forget(old);
    for (let i = 0; i < old.length; i++) touched.add(old[i] >> 1);
    if (lits.length === 1) {
      cls[c] = null;
      units.push(lits[0]);
    } else {
      cls[c] = lits;
      sig[c] = signature(lits);
      fresh.push(c);
    }
  };

  const propagate = () => {
    while (units.length && ok) {
      const lit = units.pop();
      if (value[lit] > 0) continue;
      if (value[lit] < 0) {
        ok = false;
        break;
      }
      value[lit] = 1;
      value[lit ^ 1] = -1;
      for (const c of live(lit)) kill(c);
      for (const c of live(lit ^ 1).slice()) if (cls[c]) strengthen(c, lit ^ 1);
      occ[lit].length = 0;
      occ[lit ^ 1].length = 0;
    }
  };

  // ------------------------------------------------- equal variables (Tarjan)

  const substitute = () => {
    const next = Array.from({ length: 2 * variables }, () => null);
    let any = false;
    for (let c = 0; c < cls.length; c++) {
      const lits = cls[c];
      if (!lits || lits.length !== 2) continue;
      (next[lits[0] ^ 1] ||= []).push(lits[1]);
      (next[lits[1] ^ 1] ||= []).push(lits[0]);
      any = true;
    }
    if (!any) return false;
    const index = new Int32Array(2 * variables);
    const low = new Int32Array(2 * variables);
    const onStack = new Uint8Array(2 * variables);
    const stack = [];
    let counter = 0;
    const leader = new Map();
    for (let root = 0; root < 2 * variables; root++) {
      if (index[root] || !next[root]) continue;
      const work = [[root, 0]];
      index[root] = low[root] = ++counter;
      stack.push(root);
      onStack[root] = 1;
      while (work.length) {
        const frame = work[work.length - 1];
        const [lit] = frame;
        const edges = next[lit];
        if (edges && frame[1] < edges.length) {
          const to = edges[frame[1]++];
          if (!index[to]) {
            index[to] = low[to] = ++counter;
            stack.push(to);
            onStack[to] = 1;
            work.push([to, 0]);
          } else if (onStack[to]) low[lit] = Math.min(low[lit], index[to]);
          continue;
        }
        work.pop();
        if (work.length) low[work[work.length - 1][0]] = Math.min(low[work[work.length - 1][0]], low[lit]);
        if (low[lit] !== index[lit]) continue;
        const group = [];
        for (;;) {
          const q = stack.pop();
          onStack[q] = 0;
          group.push(q);
          if (q === lit) break;
        }
        if (group.length < 2) continue;
        const members = new Set(group);
        const twisted = group.find((q) => members.has(q ^ 1));
        if (twisted !== undefined) {
          log([twisted]); // x equals not x: a true paradox
          ok = false;
          return true;
        }
        group.sort((a, b) => (frozen ? frozen[b >> 1] - frozen[a >> 1] : 0) || a - b);
        if (leader.has(group[0] >> 1)) continue; // mirror image of a group already done
        for (const q of group.slice(1)) {
          if (frozen && frozen[q >> 1]) continue;
          leader.set(q >> 1, group[0] ^ (q & 1));
        }
        if (!leader.has(group[0] >> 1)) leader.set(group[0] >> 1, group[0] & ~1);
      }
    }
    let changed = false;
    const retired = new Set();
    for (const [v, lit] of leader) {
      if (lit >> 1 === v) continue;
      changed = true;
      // First derive every rewritten clause, then retire the old ones.
      const old = [...live(2 * v), ...live(2 * v + 1)].filter((c) => !retired.has(c));
      const added = [];
      for (const c of old) {
        const lits = tidy(cls[c].map((q) => (q >> 1 === v ? lit ^ (q & 1) : q)));
        if (lits) {
          log(lits);
          added.push(lits);
        }
      }
      steps.push({ lit: 2 * v, clauses: [[2 * v, lit ^ 1]] });
      removed[v] = 1;
      for (const c of old) retired.add(c);
      for (const lits of added) insert(lits);
      occ[2 * v].length = 0;
      occ[2 * v + 1].length = 0;
    }
    for (const c of retired) kill(c);
    return changed;
  };

  // ------------------------------------------------------------- subsumption

  const subsume = () => {
    while (fresh.length && ok) {
      const c = fresh.pop();
      const lits = cls[c];
      if (!lits || lits.length > 24) continue;
      let pick = lits[0];
      for (const q of lits) if (occ[q].length + occ[q ^ 1].length < occ[pick].length + occ[pick ^ 1].length) pick = q;
      if (occ[pick].length + occ[pick ^ 1].length > 1500) continue;
      const mine = sig[c];
      for (const side of [pick, pick ^ 1]) {
        for (const d of occ[side].slice()) {
          if (d === c || !cls[c]) continue;
          const other = cls[d];
          if (!other || other.length < lits.length || mine & ~sig[d]) continue;
          let flipped = -1;
          let fits = true;
          for (let i = 0; i < lits.length && fits; i++) {
            if (other.includes(lits[i])) continue;
            if (flipped < 0 && other.includes(lits[i] ^ 1)) flipped = lits[i] ^ 1;
            else fits = false;
          }
          if (!fits) continue;
          if (flipped < 0) kill(d);
          else strengthen(d, flipped);
        }
      }
      if (units.length) propagate();
      if (now() > deadline) break;
    }
    fresh.length = 0;
  };

  // ---------------------------------------------- eliminating helper variables

  const resolve = (p, q, v) => {
    const out = [];
    let i = 0;
    let j = 0;
    while (i < p.length || j < q.length) {
      const a = i < p.length ? p[i] : Infinity;
      const b = j < q.length ? q[j] : Infinity;
      if (a >> 1 === v && a !== Infinity) i++;
      else if (b >> 1 === v && b !== Infinity) j++;
      else if (a === b) {
        out.push(a);
        i++;
        j++;
      } else if (a !== Infinity && b !== Infinity && a === (b ^ 1)) return null;
      else if (a < b) {
        out.push(a);
        i++;
      } else {
        out.push(b);
        j++;
      }
    }
    return out;
  };

  const eliminate = (v) => {
    if (removed[v] || value[2 * v] !== 0 || (frozen && frozen[v])) return false;
    const pos = live(2 * v);
    const negative = live(2 * v + 1);
    if (pos.length === 0 && negative.length === 0) return false;
    if (pos.length > 12 && negative.length > 12) return false;
    if (pos.length * negative.length > 400) return false;
    const limit = pos.length + negative.length;
    const added = [];
    for (const c of pos) {
      for (const d of negative) {
        const lits = resolve(cls[c], cls[d], v);
        if (!lits) continue;
        if (lits.length > 40) return false;
        added.push(lits);
        if (added.length > limit) return false;
      }
    }
    const keep = pos.length <= negative.length ? pos : negative;
    steps.push({ lit: keep === pos ? 2 * v : 2 * v + 1, clauses: keep.map((c) => cls[c].slice()) });
    removed[v] = 1;
    for (const lits of added) log(lits);
    for (const c of [...pos, ...negative]) kill(c);
    for (const lits of added) insert(lits);
    occ[2 * v].length = 0;
    occ[2 * v + 1].length = 0;
    return true;
  };

  // ------------------------------------------------------------------- driver

  for (const lits of input) {
    const clean = tidy(lits);
    if (clean) insert(clean);
    if (!ok) break;
  }
  propagate();
  for (let round = 0; round < 8 && ok; round++) {
    let changed = substitute();
    if (ok) propagate();
    if (ok) subsume();
    if (!ok || now() > deadline) break;
    const queue = [...touched].filter((v) => !removed[v] && value[2 * v] === 0);
    touched.clear();
    queue.sort((a, b) => occ[2 * a].length * occ[2 * a + 1].length - occ[2 * b].length * occ[2 * b + 1].length);
    for (const v of queue) {
      if (eliminate(v)) changed = true;
      if (units.length) propagate();
      if (!ok || now() > deadline) break;
    }
    if (ok) subsume();
    if (!changed) break;
  }

  const out = [];
  if (ok) {
    for (const lits of cls) if (lits) out.push(lits);
  } else {
    log([]);
    out.push([]);
  }
  const forced = [];
  for (let lit = 0; lit < 2 * variables; lit++) if (value[lit] > 0) forced.push(lit);
  return { ok, clauses: out, forced, steps, removed };
}

/** Work out the variables that simplify() removed, last one first. */
export function restore(model, steps) {
  for (let i = steps.length - 1; i >= 0; i--) {
    const { lit, clauses } = steps[i];
    const v = lit >> 1;
    model[v] = lit & 1; // assume the literal is false unless a clause needs it
    for (const clause of clauses) {
      let satisfied = false;
      for (const q of clause) {
        if (q !== lit && model[q >> 1] !== (q & 1)) {
          satisfied = true;
          break;
        }
      }
      if (!satisfied) {
        model[v] = (lit & 1) ^ 1;
        break;
      }
    }
  }
  return model;
}
