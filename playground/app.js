// app.js: runs the station.

import { Crew } from '../src/crew.js';
import { outline, parse } from '../src/parser.js';
import { Searcher } from '../src/searcher.js';
import { show } from '../src/values.js';
import { Board, Clatter } from './board.js';
import { CATALOG } from './catalog.js';
import { Listing } from './listing.js';
import { SOURCES } from './sources.js';

const $ = (id) => document.getElementById(id);
const number = (n) => Number(n).toLocaleString('en-US');
const many = (n, one, more = `${one}s`) => `${number(n)} ${Number(n) === 1 ? one : more}`;
const calm = window.matchMedia('(prefers-reduced-motion: reduce)');

// ------------------------------------------------------------- who does the work

// Background workers keep the page smooth and use several cores. Some places a page can
// be shown are picky about them, so there is a second way to start one, and if that
// fails too the search runs right here in small slices.
const SCRIPT = new URL('../src/worker.js', import.meta.url).href;
const WRAPPER = `const early = [];
self.onmessage = (event) => early.push(event);
import(${JSON.stringify(SCRIPT)}).then(() => early.forEach((event) => self.onmessage(event)));`;
const WAYS = [
  () => new Worker(SCRIPT, { type: 'module' }),
  () => new Worker(URL.createObjectURL(new Blob([WRAPPER], { type: 'text/javascript' }))),
];
let way = 0;
let alive = false; // has any worker ever answered?

function webWorker() {
  const mine = way;
  const worker = WAYS[mine]();
  worker.onerror = () => tryNextWay(mine);
  return {
    post: (m) => worker.postMessage(m),
    onMessage: (f) => {
      worker.onmessage = ({ data }) => (data.type === 'hello' ? (alive = true) : f(data));
    },
    end: () => worker.terminate(),
  };
}

function localWorker() {
  let listen = () => {};
  const searcher = new Searcher((m) => setTimeout(() => listen(m), 0));
  return { post: (m) => void searcher.receive(m), onMessage: (f) => (listen = f), end: () => searcher.stop() };
}

function tryNextWay(failed) {
  if (alive || way !== failed) return;
  way++;
  if (searching) run({ universes: worlds });
}

let crew = null;
function newCrew(seed) {
  while (!alive && way < WAYS.length) {
    try {
      webWorker().end();
      setTimeout(tryNextWay, 3000, way); // in case nobody ever answers
      break;
    } catch {
      way++;
    }
  }
  if (way === WAYS.length) return new Crew(localWorker, { size: 1, seed, slice: 12, show: 110 });
  const cores = navigator.hardwareConcurrency || 4;
  return new Crew(webWorker, { size: Math.max(2, Math.min(6, cores - 1)), seed });
}

// ------------------------------------------------------------------------ state

const saved = (() => {
  try {
    const data = JSON.parse(localStorage.getItem('hindsight') || '{}');
    return { inputs: Object(data.inputs), edits: Object(data.edits) };
  } catch {
    return { inputs: {}, edits: {} };
  }
})();
const save = () => {
  try {
    localStorage.setItem('hindsight', JSON.stringify(saved));
  } catch {
    // Private browsing. Nothing depends on this.
  }
};

const board = new Board($('board'), { still: calm.matches });
const listing = new Listing($('listing'), (source) => {
  if (source === SOURCES[current.id]) delete saved.edits[current.id];
  else saved.edits[current.id] = source;
  save();
  $('reset').hidden = source === SOURCES[current.id];
  drawInputs();
  idle();
});
let current = CATALOG[0];
let searching = false;
let seed = 0;
let worlds = 1;
let counted = null; // how many timelines there are, when that is known
let visited = 1;
let film = null; // { frames, at, timer }
let clatter = null;

const source = () => listing.editor.value;

// ------------------------------------------------------------------- choosing

function choose(id, { start = true } = {}) {
  current = CATALOG.find((p) => p.id === id) || CATALOG[0];
  for (const b of $('stops').querySelectorAll('button')) {
    const here = b.dataset.id === current.id;
    if (here) b.setAttribute('aria-current', 'true');
    else b.removeAttribute('aria-current');
    if (here) {
      const line = $('stops');
      line.scrollTo({ left: b.offsetLeft - (line.clientWidth - b.offsetWidth) / 2, behavior: calm.matches ? 'auto' : 'smooth' });
    }
  }
  $('title').textContent = current.title;
  $('blurb').textContent = current.blurb;
  const text = typeof saved.edits[current.id] === 'string' ? saved.edits[current.id] : SOURCES[current.id];
  $('reset').hidden = text === SOURCES[current.id];
  listing.show(text);
  drawInputs();
  board.clear();
  seed = 0;
  worlds = 1;
  if (start) run();
  else idle();
}

function drawInputs() {
  let inputs;
  try {
    inputs = outline(parse(source())).inputs;
  } catch {
    return; // halfway through typing
  }
  const kept = Object(saved.inputs[current.id]);
  const shape = inputs.map((i) => `${i.name}:${typeof i.value}`).join();
  const box = $('inputs');
  if (box.dataset.shape === `${current.id}|${shape}`) return;
  box.dataset.shape = `${current.id}|${shape}`;
  box.replaceChildren(
    ...inputs.map((input) => {
      const label = document.createElement('label');
      const field = document.createElement('input');
      const numeric = typeof input.value === 'number' || typeof input.value === 'bigint';
      label.textContent = input.name[0].toUpperCase() + input.name.slice(1).replaceAll('_', ' ');
      field.id = `input-${input.name}`;
      field.name = input.name;
      field.autocomplete = 'off';
      field.spellcheck = false;
      field.maxLength = numeric ? 20 : current.id === 'life' ? 9 : 40;
      if (numeric) field.inputMode = 'numeric';
      field.className = numeric ? 'short' : '';
      field.value = typeof kept[input.name] === 'string' ? kept[input.name] : String(input.value ?? '');
      field.addEventListener('input', () => {
        saved.inputs[current.id] = { ...Object(saved.inputs[current.id]), [input.name]: field.value };
        save();
      });
      label.append(field);
      return label;
    }),
  );
}

const values = () => Object.fromEntries([...$('inputs').querySelectorAll('input')].map((f) => [f.name, f.value]));

// -------------------------------------------------------------------- running

function idle() {
  crew?.dismiss();
  searching = false;
  buttons({});
  listing.state('idle');
}

function run({ universes = 1, reseed = false, edited = false } = {}) {
  crew?.dismiss();
  stopFilm();
  if (reseed) seed++;
  worlds = universes;
  counted = null;
  visited = 1;
  searching = true;
  listing.state('searching');
  buttons({ stop: true });
  status('wait', 'Asking the future');
  $('under').textContent = '';
  $('notes').textContent = '';
  $('scrub').hidden = true;
  let shown = 0;
  let voice = Infinity; // follow one searcher's hunches, so the board can settle

  crew = newCrew(seed);
  crew.start(source(), { inputs: values(), worlds }, {
    ready: ({ stats }) => {
      $('under').textContent = became(stats);
      if (edited) $('title').scrollIntoView({ block: 'start', behavior: calm.matches ? 'auto' : 'smooth' });
    },
    progress: ({ collapsed, ghost, member }) => {
      status('wait', `Delayed. ${many(collapsed, 'timeline')} collapsed so far.`);
      voice = Math.min(voice, member);
      if (member !== voice || !ghost) return;
      const now = performance.now();
      if (now - shown < 100) return;
      shown = now;
      display(ghost, true);
      listing.arrive(ghost, true);
      listing.flag(ghost.flatMap((w) => w.broken.map((b) => b.line)), 'broken');
    },
    done: finish,
    last: () => {
      buttons({ again: false });
      status('good', `On time. That was the last one of ${number(visited)}.`);
    },
    count: (message) => {
      counted = message;
      tellCount();
    },
    blame: ({ lines }) => {
      if (!lines?.length) return;
      listing.flag(lines.map((l) => l.line), 'blame');
      if (lines.length <= 8) status('bad', `Cancelled. No consistent timeline exists. The marked ${lines.length === 1 ? 'line is impossible by itself' : "lines can't all be true"}.`);
    },
    error: (error) => {
      searching = false;
      buttons({});
      listing.state('idle');
      if (error.line) listing.flag([error.line], 'blame');
      const text = `${error.line ? `Line ${error.line}: ` : ''}${error.message} ${error.hint || ''}`.trim();
      status('bad', text);
      $('under').textContent = text;
      board.text([error.internal ? 'Out of service' : "This program can't start"], {});
    },
  });
}

function became({ wires, clauses, kernelClauses }) {
  const left = kernelClauses ? `Simplifying left ${number(kernelClauses)}.` : 'Simplifying alone settled it.';
  return `This program became ${many(wires, 'wire')} and ${many(clauses, 'true-or-false rule')}. ${left}`;
}

let lastStatus = '';
function finish({ status: outcome, worlds: runs, collapsed, stats, time, cut, again }) {
  searching = false;
  lastStatus = outcome;
  if (again) visited++;
  const hasLoops = (listing.plan?.loops.length ?? 0) > 0;
  const seconds = (time.build + time.solve) / 1000;
  $('under').textContent = `${became(stats)} It took ${seconds < 0.1 ? 'under a tenth of a second' : `${seconds.toFixed(1)} seconds`}.`;

  if (outcome === 'consistent' || outcome === 'refuted') {
    listing.state(outcome === 'consistent' ? 'good' : 'bad');
    listing.flag([], 'broken');
    listing.arrive(runs, false);
    display(runs, false);
    buttons({ again: true });
    if (outcome === 'refuted') {
      listing.flag(runs.flatMap((w) => w.failed), 'blame');
      status('bad', 'Disproved. In this timeline the marked line is false.');
      return;
    }
    status('good', collapsed ? `On time. ${many(collapsed, 'other timeline')} collapsed.` : 'On time, at the first attempt.');
    if (counted) tellCount();
    else crew.ask({ type: 'count', ms: 350, limit: 1000 });
    return;
  }
  stopFilm();
  if (outcome === 'proved') {
    listing.state('good');
    buttons({});
    board.text(['Proved', cut ? 'True within the loop limit' : 'True in every timeline'], {});
    say('Proved. True in every possible timeline.');
    status('good', cut ? 'Proved, for every timeline that fits the loop limit.' : 'Proved. No timeline exists where it fails.');
    return;
  }
  listing.state('bad');
  buttons({ universes: hasLoops && worlds < 8 ? worlds + 1 : 0 });
  const across = worlds > 1 ? ` across ${worlds} universes` : '';
  board.text(['Cancelled', `Paradox${across}`], {});
  say(`Paradox. No consistent timeline exists${across}.`);
  status('bad', cut ? 'Cancelled. No timeline works within the loop limit.' : `Cancelled. No consistent timeline exists${across}.`);
  crew.ask({ type: 'blame', ms: 2500 });
}

function tellCount() {
  if (!counted?.exact || lastStatus !== 'consistent') return;
  const n = BigInt(counted.count);
  if (n === 1n) {
    status('good', 'On time. This is the only possible timeline.');
    buttons({ again: false });
  } else status('good', `On time. One of ${n.toLocaleString('en-US')} possible timelines.`);
}

function another() {
  if (counted?.exact && BigInt(counted.count) <= 1000n) crew.ask({ type: 'next' });
  else run({ universes: worlds, reseed: true });
}

function buttons({ stop = false, again = false, universes = 0 }) {
  $('run').textContent = stop ? 'Stop' : 'Run';
  $('run').classList.toggle('stop', stop);
  $('again').hidden = !again;
  $('universes').hidden = !universes;
  $('universes').textContent = `Try ${universes} universes`;
  $('universes').dataset.count = universes;
}

function status(kind, text) {
  $('status').dataset.kind = kind;
  $('status').textContent = text;
}

const say = (text) => ($('result').textContent = text);

// ------------------------------------------------------------------ the board

function display(runs, tentative) {
  const several = runs.length > 1;
  const output = runs.flatMap((w) => w.output);
  const films = output.filter((o) => o.type === 'play' && o.frames.length);
  const pictures = output.filter((o) => o.type === 'draw');
  const lines = runs.flatMap((w, i) => {
    const text = w.output.filter((o) => o.type === 'print').flatMap((o) => o.text.split('\n'));
    return several && text.length ? [`Universe ${i + 1}`, ...text.map((t) => `  ${t}`)] : text;
  });

  if (films.length) {
    const { frames } = films[films.length - 1];
    if (tentative) board.dots(frames[0], { tentative: true });
    else startFilm(frames);
    if (!tentative) say(`An animation of ${frames.length} steps. ${lines.join(' ')}`);
  } else if (pictures.length) {
    const { grid } = pictures[pictures.length - 1];
    if (grid.every((row) => row.every((cell) => typeof cell === 'boolean'))) board.dots(grid, { tentative });
    else board.text(table(grid), { tentative, wide: true });
    if (!tentative) say(grid.map((row) => row.map((c) => (c === true ? 'on' : c === false ? 'off' : show(c))).join(' ')).join('\n'));
  } else {
    board.text(lines.length ? lines : [tentative ? '' : 'It printed nothing'], { tentative });
    if (!tentative) say(lines.join('\n'));
  }
  $('notes').textContent = !tentative && (films.length || pictures.length) ? lines.join('\n') : '';
}

/** A grid of values as evenly spaced text. */
function table(grid) {
  const cells = grid.map((row) => row.map((c) => (typeof c === 'boolean' ? (c ? '#' : '.') : show(c))));
  const width = Math.max(...cells.flat().map((c) => c.length));
  return cells.map((row) => row.map((c) => c.padStart(width)).join(' '));
}

function startFilm(frames) {
  stopFilm();
  film = { frames, at: calm.matches ? frames.length - 1 : 0, timer: 0 };
  $('scrub').hidden = frames.length < 2;
  $('frame').max = frames.length - 1;
  const turn = () => {
    showFrame();
    if (calm.matches) return;
    const last = film.at === frames.length - 1;
    film.timer = setTimeout(() => {
      film.at = last ? 0 : film.at + 1;
      turn();
    }, last ? 3200 : film.at === 0 ? 1500 : 1000);
  };
  turn();
}

function showFrame() {
  board.dots(film.frames[film.at]);
  const before = film.frames.length - 1 - film.at;
  $('frame').value = film.at;
  $('when').textContent = before === 0 ? 'Now' : `${before} step${before === 1 ? '' : 's'} earlier`;
  $('frame').setAttribute('aria-valuetext', $('when').textContent);
}

function stopFilm() {
  if (film) clearTimeout(film.timer);
  film = null;
}

// ------------------------------------------------------------------- controls

$('stops').append(
  ...CATALOG.map((p) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.id = p.id;
    b.textContent = p.stop;
    b.addEventListener('click', () => {
      if (location.hash === `#${p.id}`) choose(p.id);
      else location.hash = p.id;
    });
    return b;
  }),
);
$('controls').addEventListener('submit', (event) => {
  event.preventDefault();
  if (searching) {
    idle();
    status('wait', 'Stopped.');
  } else run();
  document.activeElement?.blur?.();
});
$('again').addEventListener('click', another);
$('universes').addEventListener('click', () => run({ universes: Number($('universes').dataset.count) }));
$('frame').addEventListener('input', () => {
  if (!film) return;
  clearTimeout(film.timer);
  film.at = Number($('frame').value);
  showFrame();
});
$('reset').addEventListener('click', () => {
  delete saved.edits[current.id];
  save();
  choose(current.id);
});
$('edit').addEventListener('click', () => {
  const on = $('listing').classList.toggle('editing');
  $('edit').textContent = on ? 'Done' : 'Edit';
  $('edit').setAttribute('aria-pressed', on);
  if (on) listing.editor.focus();
  else {
    listing.editor.blur();
    run({ edited: true });
  }
});
$('sound').addEventListener('click', () => {
  if (clatter) {
    clatter.close();
    clatter = null;
    board.onFlip = null;
  } else {
    clatter = new Clatter();
    board.onFlip = (n) => clatter?.play(n);
    clatter.play(40);
  }
  $('sound').setAttribute('aria-pressed', Boolean(clatter));
  $('sound').textContent = clatter ? 'Sound on' : 'Sound off';
});
listing.editor.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    run();
  }
});

const fromAddress = () => CATALOG.find((p) => `#${p.id}` === location.hash)?.id;
window.addEventListener('hashchange', () => choose(fromAddress() || CATALOG[0].id));
document.fonts.ready.then(() => {
  board.relayout();
  listing.drawLoops();
});
choose(fromAddress() || CATALOG[0].id);
