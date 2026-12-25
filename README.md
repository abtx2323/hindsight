# Hindsight

*A programming language with time travel.*

A Hindsight program receives answers from its own future. You never write the search, only the check. Timelines where the check fails never happened. If no timeline holds together, that is a paradox, and a paradox is a compile error.

**Try it:** https://abtx2323.github.io/hindsight/

![A split-flap board flickering through wrong guesses until it locks on a sentence that correctly counts its own letters](docs/sentence.gif)

That sentence is true. Count the letters if you like. To write it you would have to know every total before you start, so the program asks its future for them, writes the sentence, counts, and sends the counts back:

```
let total = 26 from the future in 0..40

// ... write the sentence using those totals ...

for i, letter in alphabet {
  let n = count(lower(sentence), letter)
  send n back to total[i]
}
```

There is no search in that program. The flicker on the board is the engine trying real timelines, tens of thousands of them, until one agrees with itself.

## Things it can do

| Run | What arrives from the future | Time |
| --- | --- | --- |
| `hindsight sentence --name=Ada` | A sentence, with your name in it, that counts its own letters | 2.6 s |
| `hindsight life --name=HELLO` | Noise that turns into your name after three generations of Conway's Game of Life | 2.2 s |
| `hindsight quine` | A program that prints itself, written by nobody | 2.6 s |
| `hindsight quine --size=9` | Proof that nine characters are not enough for one | 5.4 s |
| `hindsight bug` | Two numbers that break the binary search that shipped with Java for nine years | 0.1 s |
| `hindsight tdd` | Code that passes your tests. Time-travel driven development | 0.3 s |
| `hindsight password` | The word behind a scrambled number | 0.6 s |
| `hindsight sudoku` | A solved sudoku, from a program that only knows how to check one | 0.2 s |

There are fifteen programs in [`examples/`](examples). Times are medians of five runs, start to finish, on a two-core cloud machine.

![Noise on a flip-dot display settling into the word HELLO in three steps](docs/life.gif)

## Paradoxes are compile errors

```
let grandpa = from the future in
              ["alive", "dead"]

if grandpa == "alive" {
  send "dead" back to grandpa
} else {
  send "alive" back to grandpa
}
```

```
✗ paradox  no consistent timeline exists

  These lines cannot all be true in any universe:

  11 |   send "dead" back to grandpa
  13 |   send "alive" back to grandpa

  A paradox in one universe can still work across several: try --universes=2
```

With `--universes=2`, messages arrive in the *next* universe instead, and the loop closes: he is alive in one and dead in the other. That is David Deutsch's way out of the paradox, and here it is a command line flag.

![The playground, with the two clashing lines marked and their time loop drawn in red beside the code](docs/playground.png)

## Run it

You need [Node.js](https://nodejs.org) 20 or newer. There is nothing to install and nothing to build.

```sh
git clone https://github.com/abtx2323/hindsight
cd hindsight
node bin/hindsight.js sentence --name=Ada
```

In the table above, `hindsight` is short for `node bin/hindsight.js`. Run `npm link` once and the short form works too.

Write your own in a file ending in `.hind`:

```
let x = from the future in 1..100
assert x * x == 1764
print "x is", x
```

It also works as a library:

```js
import { run } from './src/hindsight.js';

const { status, output } = run('let x = from the future in 1..100\nassert x * x == 1764\nprint x');
// status: 'consistent', output: [{ type: 'print', line: 3, text: '42' }]
```

[The language in ten minutes](docs/language.md) covers the rest, including `prove`, which looks for a timeline where a claim fails and calls it a theorem when there is none.

## How it works without a time machine

1. **Every future runs at once.** A value nobody knows yet is a bundle of wires. The interpreter runs the program on wires instead of numbers and takes both sides of every `if`. Out comes one logic circuit that describes every history the program could have.
2. **The circuit becomes a puzzle.** Tens of thousands of true-or-false rules. A simplifier argues most of the easy ones away and splits the rest into independent parts.
3. **Bad timelines collapse.** A solver guesses, follows the consequences to a contradiction, learns a new rule from it and jumps back. Several searchers with different habits race each other.
4. **Then it really runs.** The answer goes back through the same interpreter with ordinary numbers, and every rule is checked again.

The solver, the circuits, the arithmetic and the language are written from scratch in plain JavaScript with no dependencies. [How it works](docs/how-it-works.md) explains each step, including what brought the self-counting sentence down from minutes to a couple of seconds.

## Why believe it

- **When it finds a timeline**, it replays the program for real and checks every rule before showing you anything.
- **When it says something is impossible**, it can write down why. `--certify` hands that proof to a separate checker that shares no code with the solver.
- **The tests compare it with brute force.** Thousands of random programs are run in every possible future, and the engine has to find exactly the same set. Every example is also checked by code written separately: the Life example against another implementation of Life on an endless plane, the quine by another interpreter, the sentence by counting.

Run them with `npm test`.

## What it can't do

It is not magic, and a hard question is still hard. It can undo a small hash of a five-letter word, but real cryptography is safe from it. Values from the future need a range or a list to choose from, and loops that depend on them are followed for a limited number of rounds. When that limit cuts something off, the answer says so.

## Privacy

Everything runs on your own device. There is no server, no account and no analytics, and the page's security policy blocks every outgoing connection from its code. What you type is remembered only in your own browser, so your changes are still there when you come back.

## Standing on

- Hans Moravec's [Time Travel and Computing](https://frc.ri.cmu.edu/~hpm/project.archive/general.articles/1991/TempComp.html) (1991) and Todd Brun's [Computers with closed timelike curves can solve hard problems](https://arxiv.org/abs/gr-qc/0209061) (2002) for the central idea: send back a different answer whenever the answer is wrong, and only the right one is consistent.
- David Deutsch for the parallel universes, and Scott Aaronson and John Watrous for working out [exactly how powerful](https://arxiv.org/abs/0808.2669) such a computer would be.
- Lee Sallows, who invented self-counting sentences and built an [electronic machine](https://www.wordways.com/inquest.html) to hunt for one in the early 1980s.
- Chris Patuzzo's Sentient, an earlier language that also turns programs into puzzles for a solver. He built it [after hunting self-counting sentences that way](https://whyarecomputers.com/4).
- Joshua Bloch's account of [the binary search bug](https://research.google/blog/extra-extra-read-all-about-it-nearly-all-binary-searches-and-mergesorts-are-broken/), and [Underload](https://esolangs.org/wiki/Underload), whose smallest corner is the language the quine is written in.
- Other languages have travelled in time in other ways. [Mariposa](https://stackoverflow.blog/2024/02/12/can-a-programming-language-implement-time-travel/) goes back to change a variable, and [emiT](https://github.com/nimrag-b/emiT-C) starts a new timeline each time it does.

## Security

The page is static, collects nothing, and locks itself down with a Content Security Policy. See [SECURITY.md](SECURITY.md) for details and for how to report a problem privately.

## License

MIT. See [LICENSE](LICENSE). The typefaces in `playground/fonts/` (Hind and Overpass Mono) are under the SIL Open Font License. See [playground/fonts/LICENSE.txt](playground/fonts/LICENSE.txt).

Created with Claude.
