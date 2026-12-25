# How it works

Nothing here travels in time. A program that receives a value from its future is really a question: *which value would make this whole story hold together?* This page follows that question through the engine, file by file. All times were measured on a two-core cloud machine.

```
program ─ parser.js ─ timeline.js ─ circuit.js ─ simplify.js ─ sat.js ─ timeline.js again
          a tree      every future   one puzzle    a smaller     an       a real run that
                      at once                      puzzle        answer   checks everything
```

## 1. Running every future at once

[`timeline.js`](../src/timeline.js) is an ordinary interpreter with one twist: a value may be *open*. An open number is not a number yet. It is a bundle of wires, and arithmetic on it builds circuits instead of computing.

An `if` on an open value can't pick a side, so both sides run. Each side keeps a log of what it changed, and afterwards every changed variable becomes a switch: this value if the wire is on, that value if it is off. The interpreter also carries a wire that says "this code is running at all". An `assert` then turns into a rule: *either this code isn't running, or the condition holds*. `send` turns into another: *what is sent equals what arrived*.

Early returns, `break` and `continue` work the same way. The rest of the block runs under "unless we already left".

Loops are the awkward part, because an open loop could go on forever in theory. Every few rounds the interpreter asks a small solver whether any timeline can still be here. When the last one has left, the loop ends. That is exact, not a guess, and it turned one test program from nine seconds into half a second.

Text is stored as pieces that aren't settled yet. "Psst" or "Pssst", then a comma, then a name, then a number in words. Counting a letter adds up what each piece would contribute. That is why the self-counting sentence can be written the obvious way.

## 2. Numbers as wires

[`bits.js`](../src/bits.js) tracks the smallest and largest value each number could take, so circuits are never wider than they have to be and nothing can overflow.

It can write a number in two ways. **Binary** is compact and good for multiplying and hashing. A **ladder** has one wire per step, "at least 1", "at least 2", "at least 3", so 3 out of 5 is `1 1 1 0 0`. Ladders cost more wires, but a half-finished ladder already says something useful: *at least two, not more than four*. Half a binary number says almost nothing.

That matters enormously for anything that counts, because a solver works by noticing early that a partial guess can't be finished. With ladders turned off, one searcher needed 36, 34 and 63 seconds to write the self-counting sentence for three names. With them, the same three took 4.5, 6.4 and 0.3 seconds.

Two ladders are added with a counting network: if one number is at least *i* and the other at least *j*, the sum is at least *i + j*, and the same downwards.

## 3. From circuit to puzzle

[`circuit.js`](../src/circuit.js) folds constants and shares identical gates while it builds, then writes the circuit as clauses: lists of literals of which at least one must be true.

[`simplify.js`](../src/simplify.js) shrinks the result. It follows forced values, merges variables that must be equal, drops clauses that others already cover, and eliminates helper variables by combining the clauses they appear in. The sudoku disappears completely: there is nothing left to search.

What remains is split into parts that share no unknowns. In the Life example, letters stand six dots apart and nothing may live more than two dots from a letter, so each letter's past is a puzzle of its own.

## 4. Collapsing timelines

[`sat.js`](../src/sat.js) is a conflict-driven clause-learning solver. It guesses, follows the consequences until two rules contradict each other, works out which guesses were to blame, adds that as a new rule, and jumps back to where the rule would have helped. Each contradiction is one collapsed timeline.

Most of the details are standard and listed at the top of the file. The choices were made by measuring how many names the sentence works out for, with a single searcher and a time limit:

| Change | Effect |
| --- | --- |
| Patient search instead of restless search | 6 of 6 names solved in 40 seconds, instead of 0 of 6 |
| Restarting more often | 10 of 10 in 30 seconds, instead of 8 of 10 |
| A random walk between attempts ([`walk.js`](../src/walk.js)) | 19 of 20 in 30 seconds, instead of 16 of 20 |
| Crediting a wider circle of variables after each conflict | 9 of 20 instead of 16 of 20, so it was thrown out |
| "Psssst" and "looong" in the program itself | 20 of 20, typically in 2 seconds, never more than 6 |

The last one is not a solver trick at all. Words that can stretch let the future nudge the number of *s*'s or *o*'s by one without disturbing anything else.

Restless search is still useful, because it is better at proving that there is no answer. Search times are also wildly uneven, so [`crew.js`](../src/crew.js) starts several searchers with different habits and takes whichever finishes first. When a puzzle has independent parts, they share the parts instead.

## 5. Trusting the answer

**A timeline** is easy to check. The values that arrived go back into the same interpreter, this time as ordinary numbers, and the program runs for real. Every `assert` and `send` is checked again before anything is printed.

**A paradox** is harder: the solver claims that something does not exist. With `--certify`, the simplifier and the solver write down every rule they derive. [`certify.js`](../src/certify.js) then goes through the list. It accepts a rule only if assuming the opposite leads straight to a contradiction by following forced values, and it has to end at the empty clause, which nothing satisfies. This is the standard reverse-unit-propagation check, and it shares no code with the solver.

**The whole thing** is tested by [`fuzz.test.js`](../test/fuzz.test.js), which writes random programs with loops, lists, functions, early returns, text and time loops. It runs each one for real in every possible future to find out which ones are consistent, and the engine has to find exactly those.

To name the lines behind a paradox, each line's rules get a switch. The solver reports which switches it needed, and then they are turned off one at a time to see which can be spared.

## 6. Parallel universes

With `--universes=3`, the program is built three times in one circuit. What the first copy sends has to match what the second received, the second feeds the third, and the third feeds the first. A loop that flips a light has no consistent answer with one copy and exactly two with two.

This is a small version of David Deutsch's model of time loops, where what has to be consistent is the whole collection of universes instead of a single history.

## 7. What the board is showing

While it searches, the solver always has a current guess for every wire, finished or not. About ten times a second the playground reads that guess, runs the program with it, ignores the broken rules, and shows what it would have printed. Lines whose rules are broken at that moment light up in the listing. A letter gets brighter the longer it holds still.

So the flicker is not decoration. Those are the timelines that didn't happen.
