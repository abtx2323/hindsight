// tools.test.js: the command line, the search crew, the local search and the build step.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Crew } from '../src/crew.js';
import { SAT, Solver } from '../src/sat.js';
import { Searcher } from '../src/searcher.js';
import { Walker } from '../src/walk.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const node = (...args) => spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', timeout: 60_000 });
const hindsight = (...args) => node('bin/hindsight.js', ...args);

test('the command line runs examples and reports how it went', () => {
  const good = hindsight('factor', '--n=8051');
  assert.equal(good.stdout, '8051 = 83 x 97\n');
  assert.match(good.stderr, /consistent/);
  assert.equal(good.status, 0);

  const paradox = hindsight('grandfather');
  assert.equal(paradox.stdout, '');
  assert.match(paradox.stderr, /11 \|\s+send "dead"[\s\S]*13 \|\s+send "alive"/);
  assert.equal(paradox.status, 1);

  const two = hindsight('grandfather', '--universes=2', '--quiet');
  assert.match(two.stdout, /universe 1\nGrandfather is (alive|dead)\nuniverse 2\nGrandfather is (alive|dead)\n/);

  const all = hindsight('queens', '--size=5', '--all=50', '--quiet', '--threads=1');
  assert.equal(all.stdout.split('\n').filter((l) => l.trim()).length, 10 * 3, 'ten boards of three rows each');

  const certified = hindsight('factor', '--n=101', '--certify');
  assert.match(certified.stderr, /certified by an independent checker/);
});

test('the command line explains mistakes', () => {
  assert.match(hindsight('nowhere').stderr, /can't find "nowhere"/);
  assert.match(hindsight('factor', '--m=3').stderr, /no input called "m"[\s\S]*It has: n/);
  assert.match(hindsight('examples').stdout, /quine\s+The program nobody wrote/);
  const folder = mkdtempSync(join(tmpdir(), 'hindsight-'));
  try {
    const file = join(folder, 'typo.hind');
    writeFileSync(file, 'let total = 1\nprint totl');
    const run = hindsight(file);
    assert.match(run.stderr, /2 \| print totl\n\s+\|\s+\^/);
    assert.match(run.stderr, /Did you mean "total"/);
    assert.equal(run.status, 1);
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test('the exported puzzle is well formed', () => {
  const { stdout } = hindsight('dimacs', 'quiz');
  const [head, ...lines] = stdout.trim().split('\n');
  const [, variables, clauses] = /^p cnf (\d+) (\d+)$/.exec(head).map(Number);
  assert.equal(lines.length, clauses);
  for (const line of lines) {
    const numbers = line.split(' ').map(Number);
    assert.equal(numbers.pop(), 0);
    assert.ok(numbers.every((n) => n !== 0 && Math.abs(n) <= variables));
  }
});

/** The crew talks to searchers on this thread, so the test can watch the messages. */
const local = () => {
  let listen = () => {};
  const searcher = new Searcher((m) => setImmediate(() => listen(m)));
  return { post: (m) => void searcher.receive(m), onMessage: (f) => (listen = f), end: () => searcher.stop() };
};

test('a crew shares independent parts and agrees on one answer', async () => {
  const crew = new Crew(local, { size: 3, slice: 5, show: 0 });
  const source = [1, 2, 3, 4, 5].map((k) => `let a${k}, b${k} = from the future in 2..99\nassert a${k} * b${k} == ${[77, 143, 221, 323, 437][k - 1]} and a${k} < b${k}\nprint a${k}`).join('\n');
  const answer = await new Promise((resolve, reject) => crew.start(source, {}, { done: resolve, error: reject }));
  assert.equal(answer.status, 'consistent');
  assert.deepEqual(answer.worlds[0].output.map((o) => o.text), ['7', '11', '13', '17', '19']);
  const count = await new Promise((resolve) => {
    crew.handlers.count = resolve;
    crew.ask({ type: 'count' });
  });
  assert.deepEqual([count.count, count.exact], ['1', true]);
  crew.dismiss();
});

test('a walk never makes a guess worse, and tells the truth about it', () => {
  let state = 7;
  const random = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return state >>> 0;
  };
  const n = 200;
  const secret = Uint8Array.from({ length: n }, () => random() & 1);
  const clauses = [];
  while (clauses.length < 4 * n) {
    const c = Array.from({ length: 3 }, () => (random() % n) * 2 + (random() & 1));
    if (c.some((l) => secret[l >> 1] !== (l & 1))) clauses.push(c);
  }
  const broken = (on) => clauses.filter((c) => c.every((l) => on[l >> 1] === (l & 1))).length;
  const on = new Uint8Array(n);
  on[0] = secret[0];
  const before = broken(on);
  const claimed = new Walker(n, clauses).improve(on, (v) => v === 0, 200_000, random);
  assert.equal(broken(on), claimed);
  assert.ok(claimed < before / 10, `${before} broken rules became ${claimed}`);
  assert.equal(on[0], secret[0], 'fixed values stay put');

  const solver = new Solver(n, { rephaseEvery: 20 });
  for (const c of clauses) solver.addClause(c);
  assert.equal(solver.solve(), SAT);
  assert.equal(broken(solver.model), 0);
});

test('the playground has the latest examples', () => {
  assert.equal(node('tools/build.js', '--check').status, 0, 'run: npm run build');
});
