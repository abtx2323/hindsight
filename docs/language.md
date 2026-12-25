# The language in ten minutes

Every program on this page is run by the test suite, so what it says is what happens.

## It starts out ordinary

```hind
let total = 0
for i in 1..10 {
  if i mod 2 == 0 { total += i }
}
print "the even ones add up to", total
```
<!-- prints: the even ones add up to 30 -->

A statement ends at the end of its line. A line carries on when a bracket is still open, or when it ends or begins with an operator. Comments start with `//` or `#`.

## Values from the future

`from the future` is a value that arrives before anything has worked it out. You say what it may be, and then you check it.

```hind
let x = from the future in 1..100
assert x * x == 1764
print x
```
<!-- prints: 42 -->

It can be a number from a range, one item from a list, or a letter from some text. Put a size in front to receive many at once, and `by` between two sizes for a grid.

```hind
let door = from the future in ["left", "right"]
let word = 3 from the future in "abc"
let grid = 2 by 3 from the future in 0..9
assert door != "left" and word == "cab"
assert grid == [[1, 2, 3], [4, 5, 6]]
print door, word, grid
```
<!-- prints: right cab [[1, 2, 3], [4, 5, 6]] -->

Without `in`, you get a whole number from 0 to 65535.

## Making timelines impossible

`assert` says something must be true. If it isn't, this timeline never happened. `paradox` rules out getting to a place at all; `assert x` is the same as `if not x { paradox }`.

```hind
let age = from the future in 0..120
if age < 18 { paradox }
assert age mod 7 == 0 and age mod 5 == 0
assert age < 60
print age
```
<!-- prints: 35 -->

When nothing survives, you get a paradox, and the lines that clash. Here they are lines 2, 3 and 4. Line 5 is innocent.

```hind
let x = from the future in 0..100
assert x > 10
assert x mod 2 == 0
assert x < 12
assert x != 50
```
<!-- status: paradox, blame: 2 3 4 -->

A timeline in which the program would crash, by dividing by zero or looking past the end of a list, never happened either.

## Closing the loop

`send ... back to ...` returns a value to the moment it was received. What you send has to be what arrived.

```hind
let vowels = from the future in 0..20
let line = "I will use " + words(vowels) + " vowels"
let found = 0
for ch in "aeiou" { found += count(lower(line), ch) }
send found back to vowels
print line
```
<!-- prints: I will use eight vowels -->

You can change the variable in the meantime. `send` always compares with the value that originally arrived, and it can go back to one item of a list: `send n back to total[i]`.

## Parallel universes

Some loops can't close.

```hind
let light = from the future in ["on", "off"]
send if light == "on" then "off" else "on" back to light
print light
```
<!-- status: paradox -->

Run it with `--universes=2` and what you send arrives in the next universe instead of your own. In one of them the light is on, in the other it is off, and everybody agrees. This never helps a failed `assert`, which has to hold in every universe.

## Proofs

`prove` turns the question around. It hunts for a timeline where the claim is false. If it finds one, it shows you. If there is none, the claim is a theorem.

```hind
let x, y = from the future in 0..65535
prove (x ^ y) + 2 * (x & y) == x + y
```
<!-- status: proved -->

```hind
let n = from the future in 1..100
print n
prove n * n + n + 41 != 41 * 43
```
<!-- status: refuted, prints: 41 -->

Any `assert` in the program is taken as given, so you can say what you assume.

## Inputs

An `input` can be set from outside: a field in the playground, or `--name=Ada` on the command line. The value in the program is used otherwise.

```hind
input name = "World"
input times = 2
print name * times
```
<!-- prints: WorldWorld -->

## Showing things

- `print a, b, c` writes values with spaces between them.
- `draw rows` shows a grid. True and false become dots, and everything else is written out.
- `play pictures` shows a list of grids one after another.

They only speak in the timeline that survives.

## Numbers

Whole numbers only, of any size. They never overflow: the engine works out how large a value could possibly get and makes room. Division rounds down, and `mod` takes the sign of the divisor, so `a == a / b * b + a mod b` always holds.

```hind
print 7 / 2, -7 / 2, -7 mod 2
print 2 ** 100
print 0xff & 0b1010, 6 ^ 3, 1 << 10
print 1 < 2 < 3, 5 in 1..5, 5 in 1..<5
```
<!-- prints: 3 -4 1 | 1267650600228229401496703205376 | 10 5 1024 | true true false -->

`a..b` includes both ends. `a..<b` leaves out the last one.

## Lists and text

Items are numbered from 0. Lists and text are values, so a copy is a copy: changing one never changes another.

```hind
let squares = [n * n for n in 1..6 if n != 3]
let pairs = [x + y for x in "ab" for y in "12"]
let copy = squares
copy[0] = 100
print squares, copy[0..1], pairs
```
<!-- prints: [1, 4, 16, 25, 36] [100, 4] ["a1", "a2", "b1", "b2"] -->

`+` joins lists, joins text, and turns numbers into text when the other side is text. `for i, item in list` counts along.

## Functions

```hind
fn double(n) = n * 2

fn collatz(n) {
  let steps = 0
  while n != 1 {
    n = if n mod 2 == 0 then n / 2 else 3 * n + 1
    steps += 1
  }
  return steps
}

let start = from the future in 1..12
assert collatz(start) == 1 + double(9)
print start
```
<!-- prints: 9 -->

Functions, loops and decisions all work on values from the future. The engine follows both sides of every `if` and merges what changed.

## Built-in functions

| Function | Gives back |
| --- | --- |
| `len(x)` | how many items or letters |
| `sum(list)`, `min(list)`, `max(list)`, `abs(n)` | the usual. `sum` counts `true` as 1 |
| `count(where, what)` | how often an item appears in a list, or a letter in text |
| `any(list)`, `all(list)` | whether some, or all, are true |
| `distinct(list)` | whether no two items are the same |
| `words(n)` | a number in English: `words(42)` is `"forty-two"` |
| `text(x)` | anything as text |
| `code(letter)`, `letter(n)` | a letter's number, and back |
| `upper(text)`, `lower(text)` | capitals and small letters |
| `join(list, between)`, `split(text, by)` | text from a list, and back |
| `reverse(x)`, `columns(grid)` | a list or text backwards, a grid on its side |
| `pixels(text, gap, margin)` | text drawn as a grid of dots |

`alphabet` is `"abcdefghijklmnopqrstuvwxyz"`.

## Limits

- How *many* values arrive has to be known in advance, and so does what they may be.
- A loop that depends on the future is followed for up to 256 rounds, and a function may call itself up to 200 deep. Timelines that need more are dropped, and the answer then says "within the loop limit".
- `split`, `pixels` and picking part of a list need values that are already known.
- Hard questions take time. Smaller ranges make them easier.
