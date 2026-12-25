// docs.test.js: the documentation is not allowed to be wrong.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { run } from '../src/hindsight.js';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('every program in the language guide does what the guide says', () => {
  const blocks = [...read('docs/language.md').matchAll(/```hind\n([\s\S]*?)```\n(?:<!-- (.*?) -->)?/g)];
  assert.ok(blocks.length >= 12, `only ${blocks.length} programs found`);
  for (const [, source, promise] of blocks) {
    assert.ok(promise, `this program has nothing to check:\n${source}`);
    const status = /status: (\w+)/.exec(promise)?.[1] ?? 'consistent';
    const prints = /prints: (.*)$/.exec(promise)?.[1];
    const blame = /blame: ([\d ]+)/.exec(promise)?.[1];
    const result = run(source);
    assert.equal(result.status, status, source);
    if (prints) {
      // Several lines, or several acceptable answers, are separated by " | ".
      const lines = result.output.map((o) => o.text);
      const wanted = prints.split(' | ');
      if (lines.length === wanted.length) assert.deepEqual(lines, wanted, source);
      else assert.ok(lines.length === 1 && wanted.includes(lines[0]), `${lines} is not one of ${wanted}\n${source}`);
    }
    if (blame) assert.deepEqual(result.blame.map((b) => b.line), blame.trim().split(' ').map(Number));
  }
});

test('the programs in the README work', () => {
  const readme = read('README.md');
  const small = /```\n(let x = from the future in 1\.\.100[\s\S]*?)```/.exec(readme)[1];
  assert.equal(run(small).output[0].text, 'x is 42');
  const paradox = /```\n(let grandpa[\s\S]*?)```/.exec(readme)[1];
  assert.equal(run(paradox).status, 'paradox');
  assert.ok(read('examples/grandfather.hind').includes(paradox.trim()));
});

test('links and pictures in the documents exist', () => {
  for (const file of ['README.md', 'SECURITY.md', 'docs/language.md', 'docs/how-it-works.md']) {
    const folder = file.includes('/') ? 'docs/' : '';
    for (const [, target] of read(file).matchAll(/\]\((?!https?:|#)([^)#\s]+)/g)) assert.ok(existsSync(new URL(folder + target, root)), `${file} links to ${target}`);
  }
});
