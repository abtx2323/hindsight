// certify.js: trust nobody, least of all the solver.
//
// When a program has a consistent timeline, that is easy to check: just replay it.
// When it does not, the solver claims that something is impossible, and that deserves
// evidence. While searching it can keep a log of every rule it derived. This file
// re-derives each one using nothing but unit propagation (the "reverse unit
// propagation" test), all the way down to the empty clause. It shares no code with the
// solver, so a bug would have to exist twice, in the same place, to slip through.

/**
 * @param variables number of variables
 * @param clauses   the original puzzle
 * @param proof     derived clauses in order; { forget: clause } entries drop a clause
 * @returns {{ ok: boolean, steps: number, reason?: string }}
 */
export function certify(variables, clauses, proof) {
  const value = new Int8Array(2 * variables); // 1 true, -1 false
  const watching = Array.from({ length: 2 * variables }, () => []);
  const store = new Map(); // sorted text of a clause -> live copies
  const trail = [];
  let head = 0;
  let broken = false;

  const key = (lits) => Array.from(new Set(lits)).sort((a, b) => a - b).join();
  const set = (lit) => {
    value[lit] = 1;
    value[lit ^ 1] = -1;
    trail.push(lit);
  };

  /** Returns true if following every consequence leads to a contradiction. */
  const contradiction = () => {
    while (head < trail.length) {
      const falsified = trail[head++] ^ 1;
      const list = watching[falsified];
      let kept = 0;
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (c.dead) continue;
        const { lits } = c;
        if (lits[0] === falsified) {
          lits[0] = lits[1];
          lits[1] = falsified;
        }
        if (value[lits[0]] > 0) {
          list[kept++] = c;
          continue;
        }
        let moved = false;
        for (let k = 2; k < lits.length; k++) {
          if (value[lits[k]] >= 0) {
            lits[1] = lits[k];
            lits[k] = falsified;
            watching[lits[1]].push(c);
            moved = true;
            break;
          }
        }
        if (moved) continue;
        list[kept++] = c;
        if (value[lits[0]] < 0) {
          for (i++; i < list.length; i++) list[kept++] = list[i];
          list.length = kept;
          return true;
        }
        set(lits[0]);
      }
      list.length = kept;
    }
    return false;
  };

  /** Add a clause that is known to be true. */
  const add = (input) => {
    const lits = Array.from(new Set(input));
    if (lits.some((l) => lits.includes(l ^ 1))) return;
    const c = { lits, dead: false };
    const k = key(lits);
    if (store.has(k)) store.get(k).push(c);
    else store.set(k, [c]);
    // Watch two literals that are not false yet, if there are two.
    lits.sort((a, b) => (value[a] < 0 ? 1 : 0) - (value[b] < 0 ? 1 : 0));
    if (lits.length >= 2) {
      watching[lits[0]].push(c);
      watching[lits[1]].push(c);
    }
    if (lits.length === 0 || value[lits[0]] < 0) broken = true;
    else if ((lits.length === 1 || value[lits[1]] < 0) && value[lits[0]] === 0) {
      c.unit = true;
      set(lits[0]);
      if (contradiction()) broken = true;
    }
  };

  for (const c of clauses) add(c);
  let steps = 0;
  for (const entry of proof) {
    if (broken) return { ok: true, steps };
    if (entry.forget) {
      const copies = store.get(key(entry.forget));
      // Clauses that forced a value stay: dropping them would undo settled facts.
      const c = copies && copies.find((x) => !x.unit);
      if (c) {
        c.dead = true;
        copies.splice(copies.indexOf(c), 1);
      }
      continue;
    }
    steps++;
    const mark = trail.length;
    let follows = false;
    for (const lit of entry) {
      if (value[lit] > 0) follows = true;
      else if (value[lit] === 0) set(lit ^ 1);
      if (follows) break;
    }
    if (!follows) follows = contradiction();
    while (trail.length > mark) {
      const lit = trail.pop();
      value[lit] = value[lit ^ 1] = 0;
    }
    head = mark;
    if (!follows) return { ok: false, steps, reason: `Step ${steps} does not follow from what came before.` };
    add(entry);
  }
  return broken ? { ok: true, steps } : { ok: false, steps, reason: 'The log ends before reaching a contradiction.' };
}
