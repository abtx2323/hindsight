// walk.js: a restless search for a good starting guess.
//
// The main solver is methodical. This is not: it takes a complete guess, picks any rule
// the guess breaks, and flips one value in it, preferring flips that break little else.
// It proves nothing, but a hundred thousand flips later the guess is usually much better,
// and the methodical solver carries on from there.

export class Walker {
  /** @param clauses  arrays of literals, as in sat.js */
  constructor(variables, clauses) {
    const size = clauses.reduce((n, c) => n + c.length, 0);
    this.variables = variables;
    this.count = clauses.length;
    this.start = new Int32Array(clauses.length + 1);
    this.lits = new Int32Array(size);
    let at = 0;
    clauses.forEach((c, i) => {
      this.lits.set(c, at);
      at += c.length;
      this.start[i + 1] = at;
    });
    // For every literal, the rules it appears in.
    this.first = new Int32Array(2 * variables + 1);
    for (const lit of this.lits) this.first[lit + 1]++;
    for (let i = 0; i < 2 * variables; i++) this.first[i + 1] += this.first[i];
    this.uses = new Int32Array(size);
    const fill = this.first.slice();
    for (let c = 0; c < this.count; c++) for (let k = this.start[c]; k < this.start[c + 1]; k++) this.uses[fill[this.lits[k]]++] = c;
    this.odds = Float64Array.from({ length: 64 }, (_, breaks) => 2.3 ** -breaks);
  }

  /**
   * Improve a guess in place. `on[v]` is 1 or 0; `fixed(v)` says which must not change.
   * Returns how many rules the best guess still breaks.
   */
  improve(on, fixed, flips, random) {
    const { lits, start, first, uses, odds, count, variables } = this;
    const holds = new Uint8Array(2 * variables);
    for (let v = 0; v < variables; v++) holds[2 * v + (on[v] ? 0 : 1)] = 1;
    const support = new Int32Array(count); // how many literals satisfy each rule
    const keeper = new Int32Array(count); // xor of those variables: the one, when there is one
    const critical = new Int32Array(variables); // rules that would break without this variable
    const place = new Int32Array(count);
    const broken = [];
    const breakRule = (c) => {
      place[c] = broken.length;
      broken.push(c);
    };
    for (let c = 0; c < count; c++) {
      for (let k = start[c]; k < start[c + 1]; k++) {
        if (!holds[lits[k]]) continue;
        support[c]++;
        keeper[c] ^= lits[k] >> 1;
      }
      if (support[c] === 0) breakRule(c);
      else if (support[c] === 1) critical[keeper[c]]++;
    }

    let fewest = broken.length;
    const weights = new Float64Array(64);
    for (let step = 0; step < flips && broken.length > 0; step++) {
      const c = broken[random() % broken.length];
      const from = start[c];
      const size = Math.min(64, start[c + 1] - from);
      let total = 0;
      for (let k = 0; k < size; k++) total += weights[k] = odds[Math.min(63, critical[lits[from + k] >> 1])];
      let dart = (random() / 4294967296) * total;
      let k = 0;
      while (k < size - 1 && (dart -= weights[k]) >= 0) k++;
      const lit = lits[from + k];
      const v = lit >> 1;
      if (fixed(v)) continue;

      holds[lit] = 1;
      holds[lit ^ 1] = 0;
      for (let i = first[lit]; i < first[lit + 1]; i++) {
        const d = uses[i];
        const before = support[d]++;
        if (before === 0) {
          const last = broken.pop();
          if (last !== d) {
            broken[place[d]] = last;
            place[last] = place[d];
          }
          critical[v]++;
        } else if (before === 1) critical[keeper[d]]--;
        keeper[d] ^= v;
      }
      for (let i = first[lit ^ 1]; i < first[(lit ^ 1) + 1]; i++) {
        const d = uses[i];
        const after = --support[d];
        keeper[d] ^= v;
        if (after === 0) {
          critical[v]--;
          breakRule(d);
        } else if (after === 1) critical[keeper[d]]++;
      }
      if (broken.length < fewest) {
        fewest = broken.length;
        for (let u = 0; u < variables; u++) on[u] = holds[2 * u];
      }
    }
    return fewest;
  }
}
