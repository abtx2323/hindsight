// language.test.js: what programs mean, and what they say when they are wrong.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HindsightError, run } from '../src/hindsight.js';

const printed = (source, options) => {
  const result = run(source, options);
  assert.equal(result.status, 'consistent', `expected a consistent timeline, got ${result.status}`);
  return result.output.map((o) => o.text).join('\n');
};
const status = (source, options) => run(source, options).status;
const fails = (source, pattern) =>
  assert.throws(
    () => run(source),
    (error) => {
      assert.ok(error instanceof HindsightError, `${error.name}: ${error.stack}`);
      assert.match(`${error.message} ${error.hint}`, pattern);
      return true;
    },
  );

test('an ordinary program is just a program', () => {
  assert.equal(printed('print "hello", 1 + 2 * 3'), 'hello 7');
  assert.equal(printed('let x = 7\nx -= 2\nx *= 3\nprint x, x / 4, x mod 4, -x / 4, 2 ** 10'), '15 3 3 -4 1024');
  assert.equal(printed('print [i * i for i in 1..5 if i != 3]'), '[1, 4, 16, 25]');
  assert.equal(printed('print [x + y for x in 0..1 for y in 10..11]'), '[10, 11, 11, 12]');
  assert.equal(printed('for i, ch in "abc" { if i == 1 { continue }\nprint i, ch }'), '0 a\n2 c');
  assert.equal(printed('fn fact(n) = if n < 2 then 1 else n * fact(n - 1)\nprint fact(25)'), '15511210043330985984000000');
  assert.equal(printed('let a = [1, 2]\nlet b = a\nb[0] = 9\nprint a, b'), '[1, 2] [9, 2]');
  assert.equal(printed('print words(0), words(42), words(100), words(1999)'), 'zero forty-two one hundred one thousand nine hundred and ninety-nine');
  assert.equal(printed('print 1 < 2 < 3, 3 > 2 > 2, 5 in 1..5, 5 in 1..<5, "b" in "abc"'), 'true false true false true');
  assert.equal(printed('let n = 0\nwhile true { n += 1\nif n == 5 { break } }\nprint n'), '5');
  assert.equal(printed('print reverse("abc"), join(reverse([1, 2, 3]), "-"), upper("hey"), len("four")'), 'cba 3-2-1 HEY 4');
});

test('long lines can be wrapped', () => {
  assert.equal(printed('let x = 1\n  + 2\n  + 3\nlet y = x *\n  2\nlet z = [\n  1,\n  2\n]\nprint x, y, z'), '6 12 [1, 2]');
  assert.equal(printed('let ok = 1 < 2\n  and 2 < 3\nlet n = if ok\n  then "yes"\n  else "no"\nprint n'), 'yes');
  assert.equal(printed('let x = 3 from the future\n  in 7..7\nprint x'), '[7, 7, 7]');
});

test('values arrive from the future', () => {
  assert.equal(printed('let x = from the future in 1..100\nassert x * x == 1764\nprint x'), '42');
  assert.equal(printed('let x, y = from the future in 0..20\nassert x + y == 20 and x - y == 6\nprint x, y'), '13 7');
  assert.equal(printed('let word = 3 from the future in "abc"\nassert word == "cab"\nprint word'), 'cab');
  assert.equal(printed('let g = 2 by 3 from the future in 5..6\nassert sum([sum(r) for r in g]) == 36\nprint g'), '[[6, 6, 6], [6, 6, 6]]');
  assert.equal(printed('let pick = from the future in ["rock", "paper", "scissors"]\nassert len(pick) == 5\nprint pick'), 'paper');
  assert.equal(printed('let x = from the future\nassert x > 65534\nprint x'), '65535');
});

test('sending something back closes the loop', () => {
  assert.equal(printed('let n = from the future in 0..30\nsend count("the end is near", "e") back to n\nprint n'), '3');
  assert.equal(printed('let n = from the future in 0..99\nn = n / 2 + 10\nsend n back to n\nprint n') === '', false);
  assert.equal(status('let n = from the future in 0..9\nsend n + 1 back to n'), 'paradox');
  assert.equal(printed('let xs = 3 from the future in 0..9\nfor i in 0..2 { send i * i back to xs[i] }\nprint xs'), '[0, 1, 4]');
});

test('paradoxes name the lines that clash, and no others', () => {
  const { status: s, blame } = run('let x = from the future in 0..100\nassert x > 10\nassert x mod 2 == 0\nassert x != 50\nassert x < 12');
  assert.equal(s, 'paradox');
  assert.deepEqual(blame.map((b) => b.line), [2, 3, 5]);
  assert.equal(status('paradox'), 'paradox');
  assert.equal(status('let x = from the future in [true, false]\nif x { paradox }\nassert x'), 'paradox');
});

test('parallel universes settle loops that one universe cannot', () => {
  const loop = 'let x = from the future in 0..4\nsend (x + 1) mod 5 back to x\nprint x';
  for (const worlds of [1, 2, 3, 4]) assert.equal(status(loop, { worlds }), 'paradox');
  const five = run(loop, { worlds: 5 });
  assert.equal(five.status, 'consistent');
  assert.deepEqual(five.worlds.map((w) => Number(w.output[0].text)).sort(), [0, 1, 2, 3, 4]);
});

test('prove means every timeline', () => {
  assert.equal(status('let x, y = from the future in 0..255\nprove (x ^ y) + 2 * (x & y) == x + y'), 'proved');
  assert.equal(status('let x = from the future in 0..1000\nassert x mod 3 == 0\nprove x mod 6 in [0, 3]'), 'proved');
  const { status: s, output } = run('let x = from the future in 0..1000\nprint x\nprove x * x != 1369');
  assert.equal(s, 'refuted');
  assert.equal(output[0].text, '37');
});

test('decisions on the unknown are followed both ways', () => {
  assert.equal(printed('let x = from the future in 0..9\nlet y = 0\nif x > 4 { y = x * 2 } else { y = x + 100 }\nassert y == 14\nprint x'), '7');
  assert.equal(printed('let k = from the future in 0..4\nlet a = [5, 3, 8, 1, 9]\na[k] = 0\nassert sum(a) == 18\nprint k'), '2');
  assert.equal(
    printed('fn collatz(n) {\n let steps = 0\n while n != 1 {\n n = if n mod 2 == 0 then n / 2 else 3 * n + 1\n steps += 1\n }\n return steps\n}\nlet n = from the future in 1..12\nassert collatz(n) == 19\nprint n'),
    '9',
  );
  assert.equal(printed('fn first(xs, want) {\n for i, x in xs { if x == want { return i } }\n return -1\n}\nlet w = from the future in 0..9\nassert first([4, 7, 2, 7], w) == 1\nprint w'), '7');
  assert.equal(printed('let n = from the future in 0..10\nlet total = 0\nfor i in 1..n { total += i }\nassert total == 21\nprint n'), '6');
});

test('a timeline that would crash never happened', () => {
  assert.equal(printed('let d = from the future in 0..3\nassert 12 / d != 12\nassert 12 / d != 6\nprint d'), '3');
  assert.equal(printed('let i = from the future in 0..5\nlet a = [1, 2, 3]\nassert a[i] == 3\nprint i'), '2');
});

test('every timeline can be visited once', () => {
  const { session } = run('let x, y = from the future in 1..12\nassert x * y == 12');
  const seen = new Set();
  do seen.add(session.replay()[0].arrivals.map((a) => a.value).join());
  while (session.next());
  assert.deepEqual([...seen].sort(), ['1,12', '12,1', '2,6', '3,4', '4,3', '6,2']);
});

test('numbers never overflow', () => {
  assert.equal(printed('let x = from the future in 1..2 ** 40\nassert x * x == 10 ** 24\nprint x'), '1000000000000');
});

test('inputs can be set from outside', () => {
  assert.equal(printed('input name = "you"\ninput n = 2\nprint name, n + 1', { inputs: { name: 'Ada', n: '41' } }), 'Ada 42');
  assert.throws(() => run('input n = 2', { inputs: { n: 'two' } }), /whole number/);
});

test('mistakes are explained', () => {
  fails('print y', /don't know what "y" is/);
  fails('let total = 1\nprint totl', /Did you mean "total"/);
  fails('let x = 3\nsend 4 back to x', /never came from the future/);
  fails('print 1 / 0', /divide by zero/);
  fails('print [1, 2][5]', /numbered 0 to 1/);
  fails('if 3 { print 1 }', /true or false/);
  fails('print "a" == 3', /can't compare text with a number/);
  fails('fn f(a, b) = a\nprint f(1)', /takes 2 values, not 1/);
  fails('print lenn("a")', /Did you mean "len"/);
  fails('let x = from the future in 5..1', /no number from 5 up to 1/);
  fails('fn f(n) = f(n + 1)\nprint f(1)', /keeps calling itself/);
  fails('for i in 5 { }', /use a range/);
  fails('return 5', /inside a function/);
});

test('long loops are cut off honestly', () => {
  const source = 'let n = from the future in 1..5\nlet i = 0\nwhile i < n * 100 { i += 1 }\nassert i > 100\nprint i';
  const short = run(source, { limits: { unroll: 50 } });
  assert.equal(short.status, 'paradox');
  assert.equal(short.cut, true, 'a timeline was given up on, and the result says so');
  // A loop that ends by itself is followed to its end, however it is written.
  const whole = run('let n = from the future in 1..5\nlet i = 0\nwhile i != n + 1000 { i += 1 }\nassert i == 1003\nprint n');
  assert.equal(whole.output[0].text, '3');
  assert.equal(whole.cut, false);
});
