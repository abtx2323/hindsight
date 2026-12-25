// fuzz.test.js: thousands of random programs, checked against brute force.
//
// Each program receives a few small values from the future. We run it for real with
// every possible combination and count the timelines that hold together. The engine,
// which never sees that count, has to find exactly the same number.
//
//   FUZZ=20000 node --test test/fuzz.test.js     to run more of them

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Session } from '../src/engine.js';
import { Collapse, HindsightError } from '../src/errors.js';
import { parse } from '../src/parser.js';
import { Timeline } from '../src/timeline.js';

const ROUNDS = Number(process.env.FUZZ || 2500);
const SEED = Number(process.env.SEED || 1);

function generator(seed) {
  let s = (seed * 2654435761) >>> 0 || 1;
  const random = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
  const pick = (list) => list[Math.floor(random() * list.length)];
  const upTo = (n) => Math.floor(random() * (n + 1));
  const chance = (p) => random() < p;
  return { random, pick, upTo, chance };
}

function randomProgram(seed) {
  const { pick, upTo, chance } = generator(seed);
  const futures = [];
  const lines = [];
  const ints = [];
  const bools = [];
  const lists = [];
  const texts = [];
  let fresh = 0;

  const count = 1 + upTo(2);
  for (let i = 0; i < count; i++) {
    const name = `f${i}`;
    const kind = upTo(5);
    if (kind === 0) {
      futures.push({ name, values: [false, true] });
      lines.push(`let ${name} = from the future in [false, true]`);
      bools.push(name);
    } else if (kind === 1) {
      const words = ['one', 'three', 'seven', 'eleven', 'a', 'bb'].slice(upTo(2), 3 + upTo(3));
      futures.push({ name, values: words });
      lines.push(`let ${name} = from the future in ${JSON.stringify(words)}`);
      texts.push(name);
    } else {
      const lo = upTo(6) - 3;
      const hi = lo + 1 + upTo(chance(0.1) ? 80 : 6);
      futures.push({ name, values: Array.from({ length: hi - lo + 1 }, (_, k) => lo + k) });
      lines.push(`let ${name} = from the future in ${lo}..${hi}`);
      ints.push(name);
    }
  }
  const sendable = futures.map((f) => f.name);

  const int = (d) => {
    const options = [() => String(upTo(12) - 4), () => (ints.length ? pick(ints) : '2')];
    if (d > 0) {
      options.push(
        () => `(${int(d - 1)} ${pick(['+', '-', '*', '+', '-'])} ${int(d - 1)})`,
        () => `(${int(d - 1)} ${pick(['&', '|', '^'])} ${int(d - 1)})`,
        () => `(${int(d - 1)} ${pick(['/', 'mod'])} ${pick(['2', '3', '4', '-3', int(d - 1)])})`,
        () => `(${int(d - 1)} ${pick(['<<', '>>'])} ${upTo(3)})`,
        () => `(if ${bool(d - 1)} then ${int(d - 1)} else ${int(d - 1)})`,
        () => `${pick(['min', 'max'])}(${int(d - 1)}, ${int(d - 1)})`,
        () => `abs(${int(d - 1)})`,
        () => `(-${int(d - 1)})`,
        () => `(~${int(d - 1)})`,
        () => `sum([${int(d - 1)}, ${bool(d - 1)}, ${int(d - 1)}])`,
        () => (lists.length ? `${pick(lists)}[${int(d - 1)}]` : '1'),
        () => (lists.length ? `sum(${pick(lists)})` : '1'),
        () => (lists.length ? `count(${pick(lists)}, ${int(d - 1)})` : '1'),
        () => (texts.length ? `count(${text(d - 1)}, "${pick(['e', 'n', 'o', 'b'])}")` : '1'),
        () => (texts.length ? `len(${text(d - 1)})` : '1'),
        () => `helper(${int(d - 1)}, ${int(d - 1)})`,
      );
    }
    return pick(options)();
  };
  const bool = (d) => {
    const options = [() => pick(['true', 'false']), () => (bools.length ? pick(bools) : 'true')];
    if (d > 0) {
      options.push(
        () => `(${int(d - 1)} ${pick(['==', '!=', '<', '<=', '>', '>='])} ${int(d - 1)})`,
        () => `(${int(d - 1)} ${pick(['==', '!=', '<', '<=', '>', '>='])} ${int(d - 1)})`,
        () => `(${bool(d - 1)} ${pick(['and', 'or', '=='])} ${bool(d - 1)})`,
        () => `(not ${bool(d - 1)})`,
        () => `(${int(d - 1)} in ${upTo(3) - 2}..${upTo(4) + 1})`,
        () => `distinct([${int(d - 1)}, ${int(d - 1)}, ${int(d - 1)}])`,
        () => `${pick(['any', 'all'])}([${bool(d - 1)}, ${bool(d - 1)}])`,
        () => (texts.length ? `(${text(d - 1)} == ${text(d - 1)})` : 'true'),
      );
    }
    return pick(options)();
  };
  const text = (d) => {
    const options = [() => pick(texts), () => JSON.stringify(pick(['one', 'seven', 'x']))];
    if (d > 0) options.push(() => `(${text(d - 1)} + ${text(d - 1)})`, () => `words(${ints.length ? pick(ints) : 3})`, () => `(if ${bool(d - 1)} then ${text(d - 1)} else ${text(d - 1)})`);
    return pick(options)();
  };

  // A helper with early returns, to exercise merging of results.
  lines.unshift(
    'fn helper(x, y) {',
    '  let t = x',
    `  if x ${pick(['<', '>', '=='])} y { return ${pick(['x', 'y', 'x + 1', '3'])} }`,
    `  for i in 0..${upTo(3)} {`,
    `    if t ${pick(['>', '<'])} ${upTo(5)} { ${pick(['break', 'continue', 'return t - y', 't = t + 1'])} }`,
    `    t = t ${pick(['+', '-'])} ${pick(['1', 'i', 'y'])}`,
    '  }',
    `  return ${pick(['t', 't + y', 'x - t'])}`,
    '}',
  );

  const block = (depth, indent) => {
    const n = 1 + upTo(2);
    for (let i = 0; i < n; i++) statement(depth, indent);
  };
  const statement = (depth, indent) => {
    const pad = '  '.repeat(indent);
    const marks = [ints.length, bools.length, lists.length, texts.length];
    const forget = () => {
      ints.length = marks[0];
      bools.length = marks[1];
      lists.length = marks[2];
      texts.length = marks[3];
    };
    const choice = upTo(depth > 0 ? 9 : 5);
    if (choice === 0) {
      const name = `v${fresh++}`;
      lines.push(`${pad}let ${name} = ${int(2)}`);
      ints.push(name);
    } else if (choice === 1) {
      const own = ints.filter((v) => v.startsWith('v'));
      if (own.length) lines.push(`${pad}${pick(own)} ${pick(['=', '+=', '-='])} ${int(2)}`);
    } else if (choice === 2) {
      const name = `l${fresh++}`;
      lines.push(`${pad}let ${name} = [${int(1)}, ${int(1)}, ${int(1)}]`);
      lists.push(name);
    } else if (choice === 3 && lists.length) {
      lines.push(`${pad}${pick(lists)}[${int(1)}] = ${int(1)}`);
    } else if (choice === 4 || choice === 3) {
      lines.push(`${pad}assert ${bool(2)}`);
    } else if (choice === 5) {
      const f = pick(sendable);
      const value = texts.includes(f) ? text(1) : bools.includes(f) ? bool(1) : int(2);
      lines.push(`${pad}send ${value} back to ${f}`);
    } else if (choice <= 7) {
      lines.push(`${pad}if ${bool(2)} {`);
      block(depth - 1, indent + 1);
      forget();
      if (chance(0.5)) {
        lines.push(`${pad}} else {`);
        block(depth - 1, indent + 1);
        forget();
      }
      lines.push(`${pad}}`);
    } else {
      const name = `i${fresh++}`;
      const end = chance(0.3) && ints.length ? pick(ints) : String(upTo(3));
      lines.push(`${pad}for ${name} in 0..${end} {`);
      ints.push(name);
      block(depth - 1, indent + 1);
      if (chance(0.3)) lines.push(`${pad}  if ${bool(1)} { ${pick(['break', 'continue'])} }`);
      forget();
      lines.push(`${pad}}`);
    }
  };
  const size = 2 + upTo(5);
  for (let i = 0; i < size; i++) statement(2, 0);
  return { source: lines.join('\n'), futures };
}

/** Try every future for real. Returns the set of consistent ones. */
function bruteForce(program, keys, futures) {
  const good = new Set();
  const choice = futures.map(() => 0);
  for (;;) {
    const values = futures.map((f, i) => f.values[choice[i]]);
    const received = new Map(keys.map((k, i) => [k, [values[i]]]));
    const run = new Timeline(program, { received });
    try {
      run.run();
      const consistent = run.sends.every(({ node, mail, index, value }) => run.algebra.equal(value, run.mailbox(mail, index, node.target), node) === 1);
      if (consistent) good.add(JSON.stringify(values));
    } catch (error) {
      if (!(error instanceof Collapse)) throw error;
    }
    let i = 0;
    while (i < choice.length && ++choice[i] === futures[i].values.length) choice[i++] = 0;
    if (i === choice.length) return good;
  }
}

test(`${ROUNDS} random programs agree with brute force`, () => {
  let consistent = 0;
  let paradoxes = 0;
  let certified = 0;
  let skipped = 0;
  for (let round = 0; round < ROUNDS; round++) {
    const seed = SEED * 1_000_003 + round;
    const { source, futures } = randomProgram(seed);
    const program = parse(source);
    const keys = program.body.filter((n) => n.type === 'let' && /^f\d$/.test(n.names[0])).map((n) => `${n.value.id}@n0`);
    let truth;
    try {
      truth = bruteForce(program, keys, futures);
    } catch (error) {
      if (error instanceof HindsightError) {
        skipped++;
        continue;
      }
      throw error;
    }
    let session;
    try {
      session = new Session(program, { seed: round + 1, certify: round % 4 === 0 });
    } catch (error) {
      if (!(error instanceof HindsightError)) throw new Error(`crashed on seed ${seed}: ${error.stack}\n${source}`);
      // A program that crashes in every timeline is refused up front.
      if (truth.size > 0) skipped++;
      continue;
    }
    const status = session.step();
    const found = new Set();
    if (status === 'consistent') {
      do {
        session.replay();
        const read = session.reader();
        found.add(JSON.stringify(keys.map((k) => session.received(read)[0].get(k)[0])));
      } while (session.next());
    } else {
      assert.equal(status, 'paradox');
      paradoxes++;
      if (session.proof) {
        const check = session.certificate();
        assert.ok(check.ok, `certificate rejected on seed ${seed}: ${check.reason}\n${source}`);
        certified++;
      }
    }
    assert.deepEqual([...found].sort(), [...truth].sort(), `seed ${seed} disagrees\n${source}`);
    if (truth.size) consistent++;
  }
  console.log(`  ${consistent} consistent, ${paradoxes} paradoxes (${certified} certified), ${skipped} skipped`);
  assert.ok(consistent > ROUNDS / 10 && paradoxes > ROUNDS / 20, 'the generator should produce a healthy mix');
});
