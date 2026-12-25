// arithmetic.test.js: every circuit, checked on every input it can receive.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Bits, Num } from '../src/bits.js';
import { Circuit } from '../src/circuit.js';
import * as int from '../src/int.js';

const RANGES = [[0, 7], [-4, 3], [1, 6], [-7, -2], [0, 1], [3, 9], [-9, 9], [0, 12]];

/** Read a number off its wires, both ways it can be written. */
function valueOf(v, read) {
  if (!(v instanceof Num)) return v;
  let bits = 0;
  v.bits.forEach((w, i) => (bits += read(w) ? (i === v.bits.length - 1 ? -1 : 1) * 2 ** i : 0));
  if (v.ladder) {
    const climbed = v.lo + v.ladder.filter((w) => read(w)).length;
    assert.equal(climbed, bits, 'the ladder and the bits must agree');
  }
  assert.ok(bits >= v.lo && bits <= v.hi, `${bits} is outside ${v.lo}..${v.hi}`);
  return bits;
}

const pairs = (body) => {
  for (const [al, ah] of RANGES) for (const [bl, bh] of RANGES) body(al, ah, bl, bh);
};

function exhaust(operations, filter = () => true) {
  let checks = 0;
  pairs((al, ah, bl, bh) => {
    if (!filter(al, ah, bl, bh)) return;
    for (const wide of [false, true]) {
      const circuit = new Circuit();
      const bits = new Bits(circuit);
      const x = bits.unknown(al, ah);
      const y = bits.unknown(bl, bh);
      // The same numbers without their ladders, to exercise the plain circuits.
      const plain = (u) => (wide ? new Num(u.num.bits, u.num.lo, u.num.hi) : u.num);
      const [p, q] = [plain(x), plain(y)];
      const built = operations.map(([name, wired, exact]) => [name, wired(bits, p, q), exact]);
      for (const [, v] of built) if (v instanceof Num) void v.bits;
      for (let a = al; a <= ah; a++) {
        for (let b = bl; b <= bh; b++) {
          const inputs = new Map();
          x.encode(a).forEach((on, i) => inputs.set(x.inputs[i], on));
          y.encode(b).forEach((on, i) => inputs.set(y.inputs[i], on));
          const read = circuit.simulate(inputs);
          assert.equal(x.decode(read), a);
          for (const [name, v, exact] of built) {
            const want = exact(a, b);
            if (want === undefined) continue;
            const got = typeof want === 'boolean' ? Boolean(read(v)) : valueOf(v, read);
            assert.equal(got, want, `${name}(${a}, ${b})`);
            checks++;
          }
        }
      }
    }
  });
  return checks;
}

test('adding, subtracting and multiplying', () => {
  exhaust([
    ['add', (b, x, y) => b.add(x, y), (x, y) => x + y],
    ['sub', (b, x, y) => b.sub(x, y), (x, y) => x - y],
    ['mul', (b, x, y) => b.mul(x, y), (x, y) => x * y + 0],
    ['times five', (b, x) => b.mul(x, 5), (x) => x * 5],
    ['times minus three', (b, x) => b.mul(x, -3), (x) => x * -3 + 0],
    ['neg', (b, x) => b.neg(x), (x) => 0 - x],
    ['sum', (b, x, y) => b.sum([x, y, x, 3, -5, y]), (x, y) => x + y + x + 3 - 5 + y],
  ]);
});

test('dividing rounds down and leaves a matching remainder', () => {
  exhaust([
    ['quotient', (b, x, y) => b.divmod(x, y).quotient, (x, y) => (y === 0 ? undefined : int.div(x, y))],
    ['remainder', (b, x, y) => b.divmod(x, y).rest, (x, y) => (y === 0 ? undefined : int.mod(x, y))],
    ['by three', (b, x) => b.divmod(x, 3).quotient, (x) => int.div(x, 3)],
    ['by minus three', (b, x) => b.divmod(x, -3).rest, (x) => int.mod(x, -3)],
    ['by four', (b, x) => b.divmod(x, 4).quotient, (x) => int.div(x, 4)],
    ['mod four', (b, x) => b.divmod(x, 4).rest, (x) => int.mod(x, 4)],
  ]);
});

test('comparing', () => {
  exhaust([
    ['eq', (b, x, y) => b.eq(x, y), (x, y) => x === y],
    ['lt', (b, x, y) => b.lt(x, y), (x, y) => x < y],
    ['le', (b, x, y) => b.le(x, y), (x, y) => x <= y],
    ['eq 3', (b, x) => b.eq(x, 3), (x) => x === 3],
    ['lt 2', (b, x) => b.lt(x, 2), (x) => x < 2],
  ]);
});

test('bit tricks', () => {
  exhaust([
    ['and', (b, x, y) => b.bitwise('and', x, y), (x, y) => x & y],
    ['or', (b, x, y) => b.bitwise('or', x, y), (x, y) => x | y],
    ['xor', (b, x, y) => b.bitwise('xor', x, y), (x, y) => x ^ y],
    ['not', (b, x) => b.not(x), (x) => ~x],
    ['shift left', (b, x) => b.shl(x, 2), (x) => x * 4 + 0],
    ['shift right', (b, x) => b.shr(x, 1), (x) => x >> 1],
  ]);
});

test('numbers past 2^53 stay exact', () => {
  assert.equal(int.mul(94906267, 94906267), 9007199515875289n);
  assert.equal(int.sub(int.add(2 ** 53 - 1, 5), 5), 2 ** 53 - 1);
  assert.equal(int.mod(int.mul(4294967295, 16777619), 4294967296), 4278189677);
  assert.equal(int.div(-7, 2), -4);
  assert.equal(int.mod(-7, 2), 1);
  assert.equal(int.pow(2, 100), 2n ** 100n);
  assert.equal(int.bitLength(2n ** 70n), 71);
});
