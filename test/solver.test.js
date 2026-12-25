// solver.test.js: the solver, the simplifier and the proof checker, against brute force.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { certify } from '../src/certify.js';
import { SAT, Solver, UNSAT } from '../src/sat.js';
import { restore, simplify } from '../src/simplify.js';

let state = 20260101;
const random = () => {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return (state >>> 0) / 4294967296;
};
const randomClauses = (n, density) =>
  Array.from({ length: Math.floor(n * density) }, () => Array.from({ length: 1 + Math.floor(random() * 3.6) }, () => Math.floor(random() * n) * 2 + (random() < 0.5 ? 1 : 0)));
const holds = (clauses, model) => clauses.every((c) => c.some((l) => model[l >> 1] !== (l & 1)));
const everyModel = function* (n) {
  for (let x = 0; x < 1 << n; x++) yield Array.from({ length: n }, (_, v) => (x >> v) & 1);
};
const pigeons = (holes) => {
  const clauses = [];
  const at = (p, h) => 2 * (p * holes + h);
  for (let p = 0; p <= holes; p++) clauses.push(Array.from({ length: holes }, (_, h) => at(p, h)));
  for (let h = 0; h < holes; h++) for (let p = 0; p <= holes; p++) for (let q = 0; q < p; q++) clauses.push([at(p, h) + 1, at(q, h) + 1]);
  return { n: (holes + 1) * holes, clauses };
};

for (const style of ['auto', 'stable', 'focused']) {
  test(`${style} search finds every solution of 1500 random puzzles`, () => {
    for (let round = 0; round < 1500; round++) {
      const n = 3 + Math.floor(random() * 8);
      const clauses = randomClauses(n, 2 + random() * 3);
      let expected = 0;
      for (const m of everyModel(n)) if (holds(clauses, m)) expected++;
      const solver = new Solver(n, { seed: round + 1, style });
      for (const c of clauses) solver.addClause(c);
      let found = 0;
      while (solver.solve() === SAT) {
        assert.ok(holds(clauses, solver.model));
        found++;
        if (!solver.addClause(Array.from(solver.model, (on, v) => 2 * v + (on ? 1 : 0)))) break;
      }
      assert.equal(found, expected);
    }
  });
}

test('failed assumptions really are to blame', () => {
  let failures = 0;
  for (let round = 0; round < 1500; round++) {
    const n = 4 + Math.floor(random() * 6);
    const clauses = randomClauses(n, 2.2);
    const solver = new Solver(n);
    for (const c of clauses) solver.addClause(c);
    const assumptions = Array.from({ length: 4 }, () => Math.floor(random() * 2 * n));
    if (solver.solve({ assumptions }) !== UNSAT) continue;
    failures++;
    assert.ok(solver.core.every((l) => assumptions.includes(l)));
    for (const m of everyModel(n)) assert.ok(!(holds(clauses, m) && solver.core.every((l) => m[l >> 1] !== (l & 1))));
  }
  assert.ok(failures > 200);
});

test('stopping and resuming gives the same answers', () => {
  const { n, clauses } = pigeons(7);
  const solver = new Solver(n);
  for (const c of clauses) solver.addClause(c);
  let slices = 0;
  while (solver.solve({ conflictLimit: 50 }) === 0) slices++;
  assert.equal(solver.solve(), UNSAT);
  assert.ok(slices > 3);
});

test('simplifying keeps exactly the solutions that matter', () => {
  for (let round = 0; round < 4000; round++) {
    const n = 4 + Math.floor(random() * 7);
    const clauses = randomClauses(n, 1 + random() * 3).filter((c) => c.length > 1);
    const frozen = Uint8Array.from({ length: n }, () => (random() < 0.3 ? 1 : 0));
    const watched = [...frozen.keys()].filter((v) => frozen[v]);
    const view = (m) => watched.map((v) => m[v]).join('');
    const expected = new Set();
    let any = false;
    for (const m of everyModel(n)) {
      if (!holds(clauses, m)) continue;
      any = true;
      expected.add(view(m));
    }
    const small = simplify({ clauses, variables: n, frozen });
    const found = new Set();
    if (small.ok) {
      const solver = new Solver(n);
      for (const l of small.forced) solver.addClause([l]);
      for (const c of small.clauses) solver.addClause(c);
      while (solver.solve() === SAT) {
        const m = restore(solver.model, small.steps);
        assert.ok(holds(clauses, m), 'a restored solution must satisfy the original puzzle');
        found.add(view(m));
        if (!watched.length || !solver.addClause(watched.map((v) => 2 * v + (m[v] ? 1 : 0)))) break;
      }
    }
    assert.equal(found.size > 0, any);
    if (watched.length) assert.deepEqual([...found].sort(), [...expected].sort());
  }
});

test('proofs of impossibility survive an independent checker', () => {
  let checked = 0;
  for (let round = 0; round < 1500; round++) {
    const n = 5 + Math.floor(random() * 8);
    const clauses = randomClauses(n, 5.5).filter((c) => c.length > 1);
    const proof = [];
    const small = simplify({ clauses, variables: n, proof });
    if (small.ok) {
      const solver = new Solver(n, { proof });
      for (const l of small.forced) solver.addClause([l]);
      for (const c of small.clauses) solver.addClause(c);
      if (solver.solve() === SAT) continue;
    }
    const result = certify(n, clauses, proof);
    assert.ok(result.ok, result.reason);
    checked++;
  }
  assert.ok(checked > 200);
  const { n, clauses } = pigeons(6);
  const proof = [];
  const solver = new Solver(n, { proof });
  for (const c of clauses) solver.addClause(c);
  assert.equal(solver.solve(), UNSAT);
  assert.ok(certify(n, clauses, proof).ok);
});

test('the checker rejects proofs that cheat', () => {
  const { n, clauses } = pigeons(4);
  assert.equal(certify(n, clauses, [[]]).ok, false, 'jumping to the conclusion');
  assert.equal(certify(n, clauses, []).ok, false, 'saying nothing');
  assert.equal(certify(2, [[0, 2], [1, 3]], [[0], [2], []]).ok, false, 'a puzzle that has solutions');
});
