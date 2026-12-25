// Made by tools/build.js from the files in examples/. Edit those instead.

export const SOURCES = {
  "bootstrap": `// The bootstrap paradox.
//
// You receive a melody from the future, play it all
// your life, and finally send it back to yourself.
// Perfectly consistent. So who composed it?

let melody = 12 from the future in "CDEFGAB"

print "Now playing:", join([note for note in melody], " ")

send melody back to melody
`,
  "bug": `// The bug that hid in Java for nine years.
//
// Binary search needs the middle of two positions.
// This formula looks obviously right.

fn int32(x) = (x + 2 ** 31) mod 2 ** 32 - 2 ** 31

fn middle(low, high) = int32(low + high) / 2

let low = from the future in 0..2 ** 31 - 1
let high = from the future in 0..2 ** 31 - 1
assert low <= high

print "low    =", low
print "high   =", high
print "middle =", middle(low, high)

prove low <= middle(low, high) <= high

// Now try: low + int32(high - low) / 2
`,
  "factor": `// Split a number into its factors.
//
// No clever algorithm. Just multiply the answer
// and see if it was right.

input n = 1022117

let p = from the future in 2..n
let q = from the future in 2..n

assert p * q == n
assert p <= q

print n, "=", p, "x", q
`,
  "grandfather": `// The grandfather paradox.
//
// You go back and visit your grandfather. If he is
// alive, you kill him. If he is dead, you were
// never born, so nobody does.

let grandfather = from the future in ["alive", "dead"]

if grandfather == "alive" {
  send "dead" back to grandfather
} else {
  send "alive" back to grandfather
}

print "Grandfather is", grandfather
`,
  "life": `// What chaos becomes your name?
//
// Conway's Game of Life only runs forwards.
// So ask the future for a past.

input name = "CLAUDE"
input generations = 3

let now = pixels(name, 6, 3)
let rows = 0..<len(now)
let cols = 0..<len(now[0])

// Life may stray at most 2 dots from a letter.
let near = [r in 1..len(now) - 2 and
            any([row[c + d] for row in now
                 for d in -2..2 if c + d in cols])
            for r in rows for c in cols]
fn home(r, c) = near[r * len(cols) + c]

fn alive(world, r, c) =
  r in rows and c in cols and world[r][c]

fn rule(world, r, c) {
  let n = sum([alive(world, r + y, c + x)
               for y in -1..1 for x in -1..1
               if y != 0 or x != 0])
  let next = n == 3 or n == 2 and world[r][c]
  assert home(r, c) or not next
  return next
}

let past = [[home(r, c) and
             from the future in [false, true]
             for c in cols] for r in rows]

let history = [past]
repeat generations {
  let world = history[len(history) - 1]
  history += [[[rule(world, r, c) for c in cols]
               for r in rows]]
}

assert history[generations] == now
play history
`,
  "magic": `// Compilers hate dividing. Instead of x / 10 they
// multiply by a magic number and shift.
//
// Where do magic numbers come from? The future.

input divisor = 10

let magic = from the future in 1..4095
let shift = from the future in 0..16

for x in 0..255 {
  assert (x * magic) >> shift == x / divisor
}

print "For any byte x:"
print "x /", divisor, "== (x *", magic, ") >>", shift
`,
  "money": `// SEND + MORE = MONEY
//
// Every letter is a different digit. Try your own
// words. Most sums are impossible, and it will say so.

input a = "SEND"
input b = "MORE"
input c = "MONEY"

let letters = [ch for ch in upper(alphabet) if ch in a + b + c]
let digit = len(letters) from the future in 0..9
assert distinct(digit)

fn value(word) {
  let n = 0
  for ch in word {
    for i, l in letters {
      if l == ch { n = n * 10 + digit[i] }
    }
  }
  return n
}

for word in [a, b, c] {
  assert value(word) >= 10 ** (len(word) - 1)
}
assert value(a) + value(b) == value(c)

print value(a), "+", value(b), "=", value(c)
`,
  "password": `// Run a scrambler backwards.
//
// This one turns a word into a number and is built to
// be hard to undo. All we kept is the number.

input secret = 1379580329

fn scramble(word) {
  let h = 2166136261
  for ch in word {
    h = h ^ code(ch)
    h = h * 16777619 mod 2 ** 32
  }
  return h
}

let word = 5 from the future in alphabet

assert scramble(word) == secret

print "The word was:", word
`,
  "queens": `// Eight queens, none attacking another.
// Press "another timeline": there are exactly 92.

input n = 8

let queen = n from the future in 0..<n

assert distinct(queen)
assert distinct([q + r for r, q in queen])
assert distinct([q - r for r, q in queen])

draw [[c == queen[r] for c in 0..<n] for r in 0..<n]
`,
  "quine": `// The program nobody wrote.
//
// Receive a program from the future. Run it.
// Send whatever it printed back in time, as the
// program. The only history that holds together
// is a program that prints itself.
//
// The little language it is written in:
//   (...)  put this text on the stack
//   :      copy the top of the stack
//   a      wrap the top in brackets
//   S      print the top and drop it

input size = 10

let program = size from the future in "():aS"

// A text that can grow: how long it is, and room.
let empty = [0, "." * size]
fn add(line, ch) {
  line[1][line[0]] = ch
  line[0] += 1
  return line
}
fn glue(line, more) {
  for i in 0..<size {
    if i < more[0] { line = add(line, more[1][i]) }
  }
  return line
}

let stack = [empty] * 4
let top = 0
let quoting = false
let output = empty

for ch in program {
  if quoting {
    if ch == ")" { quoting = false }
    else { stack[top] = add(stack[top], ch) }
  }
  else if ch == "(" {
    top += 1
    stack[top] = empty
    quoting = true
  }
  else if ch == ":" {
    stack[top + 1] = stack[top]
    top += 1
  }
  else if ch == "a" {
    let inner = glue(add(empty, "("), stack[top])
    stack[top] = add(inner, ")")
  }
  else if ch == "S" {
    output = glue(output, stack[top])
    top -= 1
  }
  else { paradox }
}

assert output[0] == size
send output[1] back to program

print program
`,
  "quiz": `// A quiz about its own answer key.
//
// 1. How many answers are A?    A:0  B:1  C:2  D:3
// 2. How many answers are C?    A:1  B:2  C:3  D:0
// 3. The first D is question:   A:2  B:4  C:5  D:6
// 4. Same answer as this one:   A:1  B:2  C:3  D:5
// 5. The answer to question 1:  A:C  B:D  C:A  D:B
// 6. Answers that are vowels:   A:3  B:0  C:1  D:2
//
// You can't start until you have finished.

let key = 6 from the future in "ABCD"

fn says(q, options) = options[code(key[q - 1]) - 65]
fn first(ch) = min([if k == ch then i + 1 else 7
                    for i, k in key])

assert says(1, [0, 1, 2, 3]) == count(key, "A")
assert says(2, [1, 2, 3, 0]) == count(key, "C")
assert says(3, [2, 4, 5, 6]) == first("D")
assert key[says(4, [1, 2, 3, 5]) - 1] == key[3]
assert says(5, ["C", "D", "A", "B"]) == key[0]
assert says(6, [3, 0, 1, 2]) == count(key, "A")

print "Answer key:", join([k for k in key], " ")
`,
  "river": `// A farmer, a wolf, a goat and a cabbage.
//
// The boat holds the farmer and one other. Left
// alone, the wolf eats the goat and the goat eats
// the cabbage. Remember how you will have done it.

input trips = 7

let things = ["wolf", "goat", "cabbage"]
let cargo = trips from the future in things + ["nothing"]

let across = [false, false, false]
let farmer = false

for t, item in cargo {
  let from_side = farmer
  farmer = not farmer
  for i, thing in things {
    if item == thing {
      assert across[i] == from_side
      across[i] = farmer
    }
  }
  let wolf = across[0]
  let goat = across[1]
  let cabbage = across[2]
  assert goat == farmer or goat != wolf
  assert goat == farmer or goat != cabbage

  print t + 1, if farmer then "->" else "<-", item
}

assert all(across)
`,
  "sentence": `// The sentence that counts itself.
//
// To write it you need to know how many of each
// letter it will contain. So ask the future, write
// the sentence, count, and send the counts back.

input name = "Claude"

let hello = from the future in ["Hey", "Hello", "Dear", "Psst", "Look"]
let thing = from the future in ["sentence", "line", "message", "note", "text"]
let verb = from the future in ["contains", "has", "holds", "uses", "employs"]
let total = 26 from the future in 0..40
assert total[25] > 0

let sentence = hello + " " + name + ", this " + thing + " " + verb + " "
for i, n in total {
  if i == 25 { sentence += "and " }
  if n > 0 {
    sentence += words(n) + " " + alphabet[i]
    if n > 1 { sentence += "'s" }
    sentence += if i < 25 then ", " else "."
  }
}

for i, letter in alphabet {
  send count(lower(sentence), letter) back to total[i]
}

print sentence
`,
  "sudoku": `// Sudoku, solved by checking the answer.

let puzzle = ["53..7....",
              "6..195...",
              ".98....6.",
              "8...6...3",
              "4..8.3..1",
              "7...2...6",
              ".6....28.",
              "...419..5",
              "....8..79"]

let board = 9 by 9 from the future in 1..9

for r in 0..8 {
  for c in 0..8 {
    let clue = puzzle[r][c]
    assert clue == "." or text(board[r][c]) == clue
  }
}
for i in 0..8 {
  assert distinct(board[i])
  assert distinct([row[i] for row in board])
  assert distinct([board[i / 3 * 3 + y][i mod 3 * 3 + x]
                   for y in 0..2 for x in 0..2])
}

draw board
`,
  "tdd": `// Time-travel driven development.
//
// Write the tests. Receive the code.
// This asks for |x| without a single "if", in three
// steps, the way a compiler would do it.

let tests = [[5, 5], [-5, 5], [0, 0], [-128, 128],
             [127, 127], [-1, 1], [64, 64], [-77, 77]]
input steps = 3

let ops = ["+", "-", "^", "&", ">>"]
let names = ["x", "7", "a", "b", "c", "d"]

// Each step: which operation, on which two values.
let op = steps from the future in 0..4
let left = steps from the future in 0..steps
let right = steps from the future in 0..steps

fn compute(op, p, q) =
  if op == 0 then p + q else
  if op == 1 then p - q else
  if op == 2 then p ^ q else
  if op == 3 then p & q else
  p >> 7

for test in tests {
  let known = [test[0], 7]
  for i in 0..<steps {
    assert left[i] < i + 2 and right[i] < i + 2
    assert (op[i] == 4) == (right[i] == 1)
    known += [compute(op[i], known[left[i]], known[right[i]])]
  }
  assert known[steps + 1] == test[1]
}

for i in 0..<steps {
  print names[i + 2], "=", names[left[i]], ops[op[i]], names[right[i]]
}
`,
};
