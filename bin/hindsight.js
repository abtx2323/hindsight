#!/usr/bin/env node
// The hindsight command.

import { readFileSync, readdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { Crew } from '../src/crew.js';
import { Session } from '../src/engine.js';
import { outline, parse } from '../src/parser.js';
import { HindsightError } from '../src/errors.js';
import { show } from '../src/values.js';

const EXAMPLES = join(dirname(fileURLToPath(import.meta.url)), '..', 'examples');

const HELP = `
hindsight: a programming language with time travel

  hindsight <file.hind | example>    run a program
  hindsight examples                 list the built-in programs
  hindsight dimacs <file>            print the puzzle in DIMACS form, for other SAT solvers

Options
  --<input>=<value>    set one of the program's inputs, e.g. --name=Ada
  --universes=<n>      let messages arrive in the next of n parallel universes
  --all[=<n>]          keep going: show up to n different timelines (default 20)
  --time=<seconds>     give up after this long
  --threads=<n>        how many searchers to run side by side
  --seed=<n>           search in a different order
  --certify            on a paradox, check the proof with an independent checker
  --stats              show what happened under the hood
  --quiet              only print what the program prints

Try:  hindsight sentence --name=Ada
      hindsight life --name=HELLO
      hindsight quine
      hindsight grandfather --universes=2
`;

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (text) => (color ? `\x1b[${code}m${text}\x1b[0m` : String(text));
const dim = paint('2');
const bold = paint('1');
const red = paint('31');
const green = paint('32');
const yellow = paint('33');

function parseArgs(argv) {
  const words = [];
  const flags = {};
  for (const arg of argv) {
    const match = /^--([a-z_][\w-]*)(?:=([\s\S]*))?$/i.exec(arg);
    if (match) flags[match[1]] = match[2] ?? true;
    else words.push(arg);
  }
  return { words, flags };
}

function locate(name) {
  for (const path of [name, `${name}.hind`, join(EXAMPLES, basename(name)), join(EXAMPLES, `${basename(name)}.hind`)]) {
    try {
      return { path, source: readFileSync(path, 'utf8') };
    } catch {
      // try the next place
    }
  }
  console.error(red(`I can't find "${name}".`), 'Run "hindsight examples" to see what is built in.');
  process.exit(2);
}

function dots(grid) {
  const flat = grid.every((row) => row.every((c) => typeof c === 'boolean'));
  if (!flat) return grid.map((row) => row.map((c) => (typeof c === 'boolean' ? (c ? '●' : '·') : show(c))).join(' ')).join('\n');
  // Two dots per character, so a picture keeps its shape in a terminal.
  const lines = [];
  for (let r = 0; r < grid.length; r += 2) {
    lines.push(grid[r].map((top, c) => (top ? (grid[r + 1]?.[c] ? '█' : '▀') : grid[r + 1]?.[c] ? '▄' : ' ')).join(''));
  }
  return lines.join('\n');
}

const render = (output) =>
  output
    .map((o) => (o.type === 'print' ? o.text : o.type === 'draw' ? dots(o.grid) : o.frames.map((f, i) => `${dim(i === o.frames.length - 1 ? 'now' : `${o.frames.length - 1 - i} before`)}\n${dots(f)}`).join('\n')))
    .join('\n');

function complain(error, source) {
  console.error(`\n${red('✗')} ${bold(error.message)}`);
  if (error.line) {
    const text = source.split('\n')[error.line - 1] ?? '';
    console.error(`\n  ${dim(`${error.line} |`)} ${text}`);
    console.error(`  ${' '.repeat(String(error.line).length)} ${dim('|')} ${' '.repeat(Math.max(0, error.column - 1))}${red('^')}`);
  }
  if (error.hint) console.error(`\n  ${error.hint}`);
  console.error('');
  process.exit(1);
}

function threadWorker() {
  const code = `
    import { parentPort } from 'node:worker_threads';
    import { Searcher } from ${JSON.stringify(new URL('../src/searcher.js', import.meta.url).href)};
    const s = new Searcher((m) => parentPort.postMessage(m));
    parentPort.on('message', (m) => s.receive(m));`;
  const worker = new Worker(new URL(`data:text/javascript,${encodeURIComponent(code)}`));
  return { post: (m) => worker.postMessage(m), onMessage: (f) => worker.on('message', f), end: () => worker.terminate() };
}

async function main() {
  const { words, flags } = parseArgs(process.argv.slice(2));
  if (words.length === 0 || flags.help) return console.log(HELP);

  if (words[0] === 'examples') {
    for (const file of readdirSync(EXAMPLES).filter((f) => f.endsWith('.hind')).sort()) {
      const first = readFileSync(join(EXAMPLES, file), 'utf8').split('\n')[0].replace(/^\/\/\s*/, '');
      console.log(`  ${bold(basename(file, '.hind').padEnd(12))} ${dim(first)}`);
    }
    return;
  }

  const exporting = words[0] === 'dimacs';
  const { source } = locate(exporting ? words[1] ?? '' : words[0] === 'run' ? words[1] ?? '' : words[0]);
  let program;
  try {
    program = parse(source);
  } catch (error) {
    if (error instanceof HindsightError) complain(error, source);
    throw error;
  }
  const { inputs: declared } = outline(program);
  const known = new Set(['universes', 'all', 'time', 'threads', 'seed', 'certify', 'stats', 'quiet', 'help']);
  const inputs = {};
  for (const [key, value] of Object.entries(flags)) {
    if (declared.some((i) => i.name === key)) inputs[key] = value;
    else if (!known.has(key)) {
      console.error(red(`This program has no input called "${key}".`), declared.length ? `It has: ${declared.map((i) => i.name).join(', ')}.` : '');
      process.exit(2);
    }
  }
  const options = { inputs, worlds: Number(flags.universes || 1) };

  if (exporting) {
    const session = new Session(source, { ...options, certify: true });
    const { variables, original } = session;
    process.stdout.write(`p cnf ${variables} ${original.length}\n${original.map((c) => `${c.map((l) => (l & 1 ? -1 : 1) * ((l >> 1) + 1)).join(' ')} 0`).join('\n')}\n`);
    return;
  }

  const live = process.stderr.isTTY && process.stdout.isTTY && !flags.quiet;
  const note = (text) => !flags.quiet && console.error(text);
  const began = performance.now();
  let drawn = 0;
  const erase = () => {
    if (drawn) process.stderr.write(`\x1b[${drawn}A\x1b[0J`);
    drawn = 0;
  };
  const sketch = (text) => {
    const width = process.stdout.columns || 80;
    const rows = text.split('\n').flatMap((l) => (l.length ? l.match(new RegExp(`.{1,${width}}`, 'gu')) : ['']));
    const visible = rows.slice(0, Math.max(3, (process.stdout.rows || 24) - 4));
    erase();
    process.stderr.write(`${visible.map(dim).join('\n')}\n`);
    drawn = visible.length;
  };

  const threads = Math.max(1, Number(flags.threads || Math.min(6, availableParallelism())));
  const crew = new Crew(threadWorker, { size: threads, seed: Number(flags.seed || 0) });
  const timer = flags.time && setTimeout(() => {
    crew.dismiss();
    erase();
    note(yellow(`Still searching after ${flags.time} seconds, so I stopped.`));
    process.exit(3);
  }, Number(flags.time) * 1000);
  const wanted = flags.all ? (flags.all === true ? 20 : Number(flags.all)) : 1;
  let shown = 0;
  let final = null;

  const end = (code) => {
    clearTimeout(timer);
    crew.dismiss();
    if (flags.stats && final) {
      const { stats, time } = final;
      note(dim(`${stats.wires} wires, ${stats.clauses} rules, ${stats.kernelClauses} after simplifying, ${final.collapsed} timelines collapsed, ${(time.build / 1000).toFixed(2)}s to build, ${((performance.now() - began) / 1000).toFixed(2)}s in all`));
    }
    process.exitCode = code;
  };

  crew.start(source, options, {
    progress: ({ collapsed, ghost }) => {
      if (!live) return;
      const world = ghost?.[0];
      sketch(`${world ? `${render(world.output).slice(0, 4000)}\n` : ''}${collapsed.toLocaleString('en-US')} timelines collapsed...`);
    },
    done: (message) => {
      erase();
      final = message;
      const { status, worlds, collapsed, cut } = message;
      shown++;
      if (status === 'consistent') {
        if (worlds.length > 1) {
          worlds.forEach((w, i) => {
            console.log(dim(`universe ${i + 1}`));
            if (w.output.length) console.log(render(w.output));
          });
        } else if (worlds[0].output.length) console.log(render(worlds[0].output));
        if (shown === 1) note(green(`✓ consistent`) + dim(`  ${collapsed.toLocaleString('en-US')} other timelines collapsed`));
        if (shown < wanted) return crew.ask({ type: 'next' });
        return end(0);
      }
      if (status === 'refuted') {
        if (worlds[0].output.length) console.log(render(worlds[0].output));
        note(`${red('✗ refuted')}  ${dim(`line ${worlds.flatMap((w) => w.failed).join(', ')} does not hold in this timeline`)}`);
        return end(1);
      }
      if (status === 'proved') {
        note(`${green('✓ proved')}  ${dim(cut ? 'in every timeline that fits the loop limit' : 'true in every possible timeline')}`);
        return end(0);
      }
      if (flags.certify) {
        const session = new Session(source, { ...options, certify: true });
        session.step();
        const { ok, steps } = session.certificate();
        note(ok ? green(`✓ paradox certified by an independent checker, ${steps} steps`) : red('✗ the certificate was rejected'));
      }
      return crew.ask({ type: 'blame' });
    },
    blame: ({ lines }) => {
      note(red('✗ paradox') + dim(final.cut ? '  no consistent timeline within the loop limit' : '  no consistent timeline exists'));
      if (lines?.length && lines.length <= 12) {
        note(dim('\n  These lines cannot all be true in any universe:\n'));
        const text = source.split('\n');
        for (const line of new Set(lines.map((l) => l.line))) note(`  ${dim(`${line} |`)} ${text[line - 1]}`);
        note('');
      }
      if (options.worlds === 1 && outline(program).loops.length) note(dim('  A paradox in one universe can still work across several: try --universes=2'));
      end(1);
    },
    last: () => {
      note(green(shown === 1 ? '✓ that is the only possible timeline' : `✓ that is all of them: ${shown} timelines`));
      end(0);
    },
    error: (error) => {
      erase();
      if (error.internal) {
        console.error(red('Hindsight itself went wrong:'), error.message);
        process.exit(70);
      }
      complain(error, source);
    },
  });
}

main();
