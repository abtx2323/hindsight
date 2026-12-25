// catalog.js: the stops on the line, in order.

export const CATALOG = [
  {
    id: 'life',
    stop: 'Life',
    title: 'What chaos becomes your name?',
    blurb: "Conway's Game of Life only runs forwards. So this asks the future for a past: noise that turns into your name by the ordinary rules.",
  },
  {
    id: 'sentence',
    stop: 'Sentence',
    title: 'A sentence that counts itself',
    blurb: 'To write it, you must already know how many of each letter it will contain. So the counts arrive first. Put your own name in. A hard one: it can take a few seconds.',
  },
  {
    id: 'quine',
    stop: 'Quine',
    title: 'The program nobody wrote',
    blurb: 'Ten characters arrive from the future. Run as a program, they print themselves, and that is what gets sent back. Ask for 9 and you get proof that none exists.',
  },
  {
    id: 'grandfather',
    stop: 'Grandfather',
    title: 'The grandfather paradox',
    blurb: 'If he is alive, you kill him. If he is dead, you were never born, so nobody does. One universe cannot hold that. Two can.',
  },
  {
    id: 'bug',
    stop: 'Java bug',
    title: 'The bug that hid in Java for nine years',
    blurb: 'A line from binary search that looks obviously right. This asks for any pair of 32-bit positions, out of quintillions, where it goes wrong.',
  },
  {
    id: 'tdd',
    stop: 'Tests first',
    title: 'Time-travel driven development',
    blurb: 'Write the tests, receive the code: absolute value in three steps without a single "if". Change the tests and see what arrives.',
  },
  {
    id: 'magic',
    stop: 'Magic number',
    title: 'Where magic numbers come from',
    blurb: 'Compilers replace a slow division with a multiplication by some baffling constant. Here the constant simply arrives.',
  },
  {
    id: 'sudoku',
    stop: 'Sudoku',
    title: 'Sudoku, by checking the answer',
    blurb: 'Nothing in this program knows how to solve a sudoku. It receives a full board and checks that it is right.',
  },
  {
    id: 'quiz',
    stop: 'Quiz',
    title: 'A quiz about its own answers',
    blurb: "Every question is about the answer key, so you can't start until you have finished. Exactly one key works.",
  },
  {
    id: 'river',
    stop: 'River',
    title: 'A wolf, a goat and a cabbage',
    blurb: 'The program never plans the crossing. It remembers how it will have gone.',
  },
  {
    id: 'money',
    stop: 'Money',
    title: 'SEND + MORE = MONEY',
    blurb: 'Every letter stands for a different digit. Try your own words in capitals. Most sums are impossible, and it will say so.',
  },
  {
    id: 'password',
    stop: 'Password',
    title: 'A scrambler, run backwards',
    blurb: 'A hash turns a word into a number and is built to be hard to undo. All that was kept is the number.',
  },
  {
    id: 'factor',
    stop: 'Factors',
    title: 'Factors, found by multiplying',
    blurb: 'No clever algorithm: multiply the answer and see if it was right. Give it a prime and it proves there are no factors.',
  },
  {
    id: 'queens',
    stop: 'Queens',
    title: 'Eight queens, no quarrels',
    blurb: 'Eight queens on a board, none attacking another. Keep asking for another timeline and you will see every arrangement there is.',
  },
  {
    id: 'bootstrap',
    stop: 'Melody',
    title: 'The melody nobody composed',
    blurb: 'You receive a tune, play it all your life, then send it back to yourself. Perfectly consistent. So who wrote it?',
  },
];
