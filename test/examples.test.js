// examples.test.js: every example keeps its promise.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { run } from '../src/hindsight.js';

const read = (name) => readFileSync(new URL(`../examples/${name}.hind`, import.meta.url), 'utf8');
const go = (name, inputs = {}, options = {}) => run(read(name), { inputs, timeLimit: 120_000, ...options });
const texts = (result) => result.output.filter((o) => o.type === 'print').map((o) => o.text);

/** Conway's rules, written separately from the example, on an endless plane. */
function generation(alive) {
  const near = new Map();
  for (const key of alive) {
    const [r, c] = key.split(',').map(Number);
    for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) if (x || y) near.set(`${r + y},${c + x}`, (near.get(`${r + y},${c + x}`) || 0) + 1);
  }
  return new Set([...near].filter(([key, n]) => n === 3 || (n === 2 && alive.has(key))).map(([key]) => key));
}
const cells = (grid) => new Set(grid.flatMap((row, r) => row.flatMap((on, c) => (on ? [`${r},${c}`] : []))));

test('life: the noise really becomes the name, by the ordinary rules', () => {
  const { status, output } = go('life', { name: 'ADA', generations: 3 });
  assert.equal(status, 'consistent');
  const { frames } = output[0];
  assert.equal(frames.length, 4);
  let world = cells(frames[0]);
  assert.ok(world.size > 20);
  for (const frame of frames.slice(1)) {
    world = generation(world);
    assert.deepEqual([...world].sort(), [...cells(frame)].sort());
  }
});

test('sentence: it counts its own letters correctly', () => {
  // Any one name can be unlucky, so take the first of a few that works out quickly.
  const names = ['Claude', 'Bo', 'Maria', 'Ada', 'Oliver', 'Jo'];
  const result = names.map((name) => ({ name, r: go('sentence', { name }, { timeLimit: 25_000, style: 'stable' }) })).find(({ r }) => r.status === 'consistent');
  assert.ok(result, 'no name worked out in time');
  const [sentence] = texts(result.r);
  assert.ok(sentence.includes(result.name));
  const NUMBERS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
  const TENS = { twenty: 20, thirty: 30, forty: 40 };
  const value = (w) => w.split('-').reduce((n, part) => n + (TENS[part] ?? NUMBERS.indexOf(part)), 0);
  const claims = new Map([...sentence.matchAll(/([a-z-]+) ([a-z])(?:'s)?[,.]/g)].map(([, n, letter]) => [letter, value(n)]));
  for (const letter of 'abcdefghijklmnopqrstuvwxyz') {
    const actual = [...sentence.toLowerCase()].filter((c) => c === letter).length;
    assert.equal(claims.get(letter) ?? 0, actual, `the letter ${letter} in: ${sentence}`);
  }
});

test('quine: the program prints itself, and nothing shorter can', () => {
  const [program] = texts(go('quine'));
  assert.equal(program, '(:aSS):aSS');
  // Run it with a separate interpreter.
  const stack = [];
  let output = '';
  for (let i = 0; i < program.length; i++) {
    const ch = program[i];
    if (ch === '(') {
      const end = program.indexOf(')', i);
      stack.push(program.slice(i + 1, end));
      i = end;
    } else if (ch === ':') stack.push(stack[stack.length - 1]);
    else if (ch === 'a') stack.push(`(${stack.pop()})`);
    else if (ch === 'S') output += stack.pop();
  }
  assert.equal(output, program);
  for (let size = 1; size < 10; size++) assert.equal(go('quine', { size }, { blame: false }).status, 'paradox', `size ${size}`);
});

test('grandfather: impossible alone, fine across two universes', () => {
  const alone = go('grandfather');
  assert.equal(alone.status, 'paradox');
  assert.deepEqual(alone.blame.map((b) => b.kind), ['send', 'send']);
  const two = go('grandfather', {}, { worlds: 2 });
  assert.equal(two.status, 'consistent');
  assert.deepEqual(texts(two).sort(), ['Grandfather is alive', 'Grandfather is dead']);
});

test('bug: finds the overflow, and proves the repaired version', () => {
  const broken = go('bug');
  assert.equal(broken.status, 'refuted');
  const [low, high, middle] = texts(broken).map((t) => Number(t.split('=')[1]));
  assert.equal(((low + high) | 0) >> 1, middle, 'real 32-bit arithmetic agrees');
  assert.ok(middle < low);
  const fixed = read('bug').replace('int32(low + high) / 2', 'low + int32(high - low) / 2');
  assert.equal(run(fixed).status, 'proved');
});

test('magic: the multiplication really is a division', () => {
  for (const divisor of [3, 7, 10]) {
    const line = texts(go('magic', { divisor }))[1];
    const [, m, s] = /\* (\d+) \) >> (\d+)/.exec(line).map(Number);
    for (let x = 0; x < 256; x++) assert.equal((x * m) >> s, Math.floor(x / divisor));
  }
});

test('tdd: the received code passes the tests, and more', () => {
  const lines = texts(go('tdd'));
  assert.equal(lines.length, 3);
  const program = new Function('x', `let a, b, c; ${lines.join('; ')}; return c;`);
  for (let x = -128; x < 128; x++) assert.equal(program(x), Math.abs(x));
});

test('password: the word scrambles to the secret', () => {
  const [line] = texts(go('password'));
  assert.equal(line, 'The word was: later');
});

test('puzzles with one answer have one answer', () => {
  for (const [name, count] of [['sudoku', 1], ['money', 1], ['quiz', 1], ['river', 2], ['queens', 92]]) {
    const { session, status } = go(name);
    assert.equal(status, 'consistent', name);
    assert.deepEqual(session.countTimelines({ ms: 60_000 }), { count: BigInt(count), exact: true }, name);
  }
  assert.deepEqual(texts(go('money')), ['9567 + 1085 = 10652']);
  assert.deepEqual(texts(go('quiz')), ['Answer key: B A B D D C']);
  assert.equal(go('money', { a: 'CATS', b: 'DOGS', c: 'BIRDS' }).status === 'unknown', false);
});

test('factor and bootstrap', () => {
  assert.deepEqual(texts(go('factor')), ['1022117 = 1009 x 1013']);
  assert.equal(go('factor', { n: 1013 }).status, 'paradox', 'a prime has no factors');
  assert.match(texts(go('bootstrap'))[0], /^Now playing: ([A-G] ){11}[A-G]$/);
});

test('every example is covered here', () => {
  const covered = ['life', 'sentence', 'quine', 'grandfather', 'bug', 'magic', 'tdd', 'password', 'sudoku', 'money', 'quiz', 'river', 'queens', 'factor', 'bootstrap'];
  const files = readdirSync(new URL('../examples/', import.meta.url)).map((f) => f.replace('.hind', ''));
  assert.deepEqual(files.sort(), covered.sort());
});
