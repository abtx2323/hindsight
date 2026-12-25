// board.js: the station hardware. Text arrives on split flaps, pictures on flip dots.
//
// While the solver works, the board shows its real guesses. A guess that keeps changing
// stays dim; the longer it holds, the brighter it gets. When a timeline survives, every
// flap turns once more and locks.

const FLAP_TIME = 130;
const DOT_TIME = 190;
const LEVELS = 4; // brightness steps from "just a hunch" to "settled"

const COLORS = {
  face: '#17181b',
  flap: '#26282d',
  flapLow: '#202227',
  hinge: '#0d0e10',
  letters: ['#77766f', '#a09f96', '#cbc9bd', '#f7f4e8'],
  dotOff: '#2b2d32',
  dots: ['#8a7220', '#b8951c', '#e0b41a', '#ffcf1f'],
};

export class Board {
  constructor(canvas, { still = false } = {}) {
    this.canvas = canvas;
    this.context = canvas.getContext('2d');
    this.still = still; // people who prefer less motion get results without the flipping
    this.kind = 'text';
    this.lines = [];
    this.grid = null;
    this.cells = [];
    this.columns = 0;
    this.rows = 0;
    this.tentative = false;
    this.minimum = 0; // rows, so that the board doesn't jump about during a search
    this.tallest = 380; // pixels, for pictures
    this.atlas = new Map();
    this.running = false;
    this.onFlip = null;
    new ResizeObserver(() => this.relayout()).observe(canvas.parentElement);
  }

  // ------------------------------------------------------------- what to show

  /** Lines of text. */
  text(lines, { tentative = false, wide = false } = {}) {
    if (this.kind !== 'text') this.reset('text');
    this.lines = lines;
    this.spaced = wide;
    this.tentative = tentative;
    this.arrange();
  }

  /** Rows of true and false. */
  dots(grid, { tentative = false } = {}) {
    if (this.kind !== 'dots') this.reset('dots');
    this.grid = grid;
    this.tentative = tentative;
    this.arrange();
  }

  reset(kind) {
    this.kind = kind;
    this.cells = [];
    this.columns = this.rows = 0;
    this.minimum = 0;
    this.atlas.clear();
  }

  /** A new program: forget how tall the last one was. */
  clear() {
    this.minimum = 0;
  }

  relayout() {
    this.columns = 0;
    this.atlas.clear();
    this.arrange();
  }

  // ---------------------------------------------------------------- geometry

  arrange() {
    const width = this.canvas.parentElement.clientWidth;
    if (width < 40) return;
    if (this.kind === 'text') this.arrangeText(width);
    else this.arrangeDots(width);
    this.wake();
  }

  arrangeText(width) {
    const pad = width < 500 ? 8 : 14;
    const room = width - 2 * pad;
    const longest = Math.max(1, ...this.lines.map((l) => l.length));
    const usual = Math.max(18, Math.min(44, Math.round(width / 14)));
    // A short message gets big flaps in the middle of the board. A grid is centred too.
    const short = !this.spaced && this.lines.length <= 3 && longest <= usual * 0.8;
    const centred = short || this.spaced;
    let columns = this.spaced ? Math.max(longest + 2, 11) : short ? Math.max(longest + 2, 14) : usual;
    const size = Math.min(this.spaced ? 34 : short ? 40 : 24, room / columns);
    if (short) columns = Math.floor(room / size + 0.01);
    const height = Math.round(size * (this.spaced ? 1.45 : 1.66));

    const wrapped = centred ? this.lines : this.lines.flatMap((l) => wrap(l, columns));
    let rows = wrapped.length;
    if (short) {
      rows = Math.max(rows, Math.floor(200 / height));
      if ((rows - wrapped.length) % 2) rows++;
    } else if (!this.spaced) rows = this.minimum = Math.min(18, Math.max(this.minimum, rows, 7));
    const shown = wrapped.slice(0, rows);
    if (wrapped.length > rows) shown[rows - 1] = `${shown[rows - 1].slice(0, columns - 3)}...`;

    this.frame(width, rows * height + 2 * pad, columns, rows, { size, height, left: (width - columns * size) / 2, top: pad });
    const values = new Array(columns * rows).fill(' ');
    const down = short ? (rows - shown.length) / 2 : 0;
    const across = centred ? Math.floor((columns - longest) / 2) : 0;
    shown.forEach((line, r) => {
      for (let c = 0; c < line.length && c + across < columns; c++) values[(r + down) * columns + c + across] = line[c];
    });
    this.apply(values);
  }

  arrangeDots(width) {
    const rowsNeeded = this.grid.length;
    const columnsNeeded = Math.max(1, ...this.grid.map((r) => r.length));
    const small = columnsNeeded < 28;
    const columns = small ? columnsNeeded : columnsNeeded + 2;
    const tall = Math.min(this.tallest, Math.max(190, width * 0.6));
    const size = small ? Math.min(38, (width - 24) / columns, (tall + 60) / rowsNeeded) : (width - 8) / columns;
    // A wide picture sits in the middle of a full display, the way real ones look.
    let rows = small ? rowsNeeded : Math.max(rowsNeeded + 2, Math.floor(tall / size));
    if ((rows - rowsNeeded) % 2) rows++;
    const pad = small ? 14 : 4;
    this.frame(width, rows * size + 2 * pad, columns, rows, { size, height: size, left: (width - columns * size) / 2, top: pad });
    const values = new Array(columns * rows).fill(false);
    const down = (rows - rowsNeeded) / 2;
    const across = Math.floor((columns - columnsNeeded) / 2);
    this.grid.forEach((row, r) => row.forEach((on, c) => (values[(r + down) * columns + c + across] = Boolean(on))));
    this.apply(values);
  }

  frame(width, height, columns, rows, place) {
    const ratio = Math.min(3, window.devicePixelRatio || 1);
    this.place = place;
    const w = Math.round(width * ratio);
    const h = Math.round(height * ratio);
    if (this.canvas.width !== w || this.canvas.height !== h || this.ratio !== ratio) {
      if (this.ratio !== ratio || this.size !== place.size) this.atlas.clear();
      this.canvas.width = w;
      this.canvas.height = h;
      this.canvas.style.height = `${height}px`;
    }
    if (this.size !== place.size) this.atlas.clear();
    this.size = place.size;
    this.ratio = ratio;
    if (columns !== this.columns || rows !== this.rows) {
      const blank = this.kind === 'text' ? ' ' : false;
      this.cells = Array.from({ length: columns * rows }, () => ({ now: blank, next: blank, start: 0, since: 0, level: 0 }));
      this.columns = columns;
      this.rows = rows;
    }
  }

  apply(values) {
    const now = performance.now();
    const settled = !this.tentative;
    let flips = 0;
    values.forEach((value, i) => {
      const cell = this.cells[i];
      const changed = cell.next !== value;
      const locking = settled && cell.level < LEVELS - 1 && (value !== ' ' && value !== false);
      if (changed || locking) {
        if (cell.start) cell.now = cell.next;
        cell.next = value;
        cell.level = settled ? LEVELS - 1 : 0;
        cell.since = now;
        // A finished answer sweeps across the board instead of blinking on.
        const wave = settled ? ((i % this.columns) * 5 + Math.floor(i / this.columns) * 9) * (this.kind === 'dots' ? 0.4 : 1) : 0;
        cell.start = this.still ? 0 : now + wave + 0.01;
        if (this.still) cell.now = value;
        flips++;
      }
      if (settled) cell.level = LEVELS - 1;
    });
    if (flips) this.onFlip?.(flips);
  }

  // ----------------------------------------------------------------- drawing

  wake() {
    if (this.running) return;
    this.running = true;
    const tick = () => {
      this.running = this.draw(performance.now());
      if (this.running) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  draw(now) {
    const { context: g, ratio, place, columns } = this;
    if (!place) return false;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = COLORS.face;
    g.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const w = place.size * ratio;
    const h = place.height * ratio;
    let busy = this.tentative;
    const time = this.kind === 'text' ? FLAP_TIME : DOT_TIME;
    this.cells.forEach((cell, i) => {
      const x = Math.round((place.left * ratio) + (i % columns) * w);
      const y = Math.round((place.top * ratio) + Math.floor(i / columns) * h);
      if (this.tentative && cell.level < LEVELS - 1) cell.level = Math.min(LEVELS - 1, Math.floor((now - cell.since) / 260));
      let progress = 1;
      if (cell.start) {
        progress = (now - cell.start) / time;
        if (progress >= 1) {
          cell.now = cell.next;
          cell.start = 0;
        } else busy = true;
      }
      if (this.kind === 'text') this.drawFlap(g, cell, x, y, w, h, progress);
      else this.drawDot(g, cell, x, y, w, progress);
    });
    return busy;
  }

  sprite(key, w, h, paint) {
    let s = this.atlas.get(key);
    if (!s) {
      s = document.createElement('canvas');
      s.width = Math.max(1, Math.ceil(w));
      s.height = Math.max(1, Math.ceil(h));
      paint(s.getContext('2d'), s.width, s.height);
      this.atlas.set(key, s);
    }
    return s;
  }

  flap(ch, level, w, h) {
    return this.sprite(`${ch}${level}`, w, h, (g, sw, sh) => {
      const gap = Math.max(1, Math.round(sw * 0.07));
      const r = Math.max(1, sw * 0.12);
      const middle = Math.round(sh / 2);
      g.beginPath();
      g.roundRect(gap / 2, gap / 2, sw - gap, sh - gap, r);
      g.clip();
      g.fillStyle = COLORS.flap;
      g.fillRect(0, 0, sw, middle);
      g.fillStyle = COLORS.flapLow;
      g.fillRect(0, middle, sw, sh);
      if (ch !== ' ') {
        g.fillStyle = COLORS.letters[level];
        g.font = `600 ${Math.min(sh * 0.74, sw * 1.32)}px "Overpass Mono", ui-monospace, Menlo, monospace`;
        g.textAlign = 'center';
        g.textBaseline = 'alphabetic';
        g.fillText(ch, sw / 2, sh * 0.74);
      }
      g.fillStyle = COLORS.hinge;
      g.fillRect(0, middle - Math.max(0.5, sh * 0.012), sw, Math.max(1, sh * 0.03));
    });
  }

  drawFlap(g, cell, x, y, w, h, progress) {
    const next = this.flap(cell.next, cell.level, w, h);
    if (progress >= 1) return void g.drawImage(next, x, y);
    const now = this.flap(cell.now, Math.max(0, cell.level - 1), w, h);
    if (progress <= 0) return void g.drawImage(now, x, y);
    const sw = next.width;
    const sh = next.height;
    const half = Math.round(sh / 2);
    g.drawImage(next, 0, 0, sw, half, x, y, sw, half);
    g.drawImage(now, 0, half, sw, sh - half, x, y + half, sw, sh - half);
    if (progress < 0.5) {
      const size = half * (1 - progress * 2);
      g.drawImage(now, 0, 0, sw, half, x, y + half - size, sw, size);
    } else {
      const size = (sh - half) * (progress * 2 - 1);
      g.drawImage(next, 0, half, sw, sh - half, x, y + half, sw, size);
    }
  }

  drawDot(g, cell, x, y, w, progress) {
    const disc = (on, level) =>
      this.sprite(on ? `on${level}` : 'off', w, w, (c, sw) => {
        c.fillStyle = on ? COLORS.dots[level] : COLORS.dotOff;
        c.beginPath();
        c.arc(sw / 2, sw / 2, sw * 0.42, 0, Math.PI * 2);
        c.fill();
      });
    if (progress >= 1 || cell.now === cell.next) return void g.drawImage(disc(cell.next, cell.level), x, y);
    const first = progress < 0.5;
    const s = disc(first ? cell.now : cell.next, cell.level);
    if (progress <= 0) return void g.drawImage(s, x, y);
    const squeeze = Math.abs(Math.cos(progress * Math.PI));
    g.drawImage(s, x + (s.width * (1 - squeeze)) / 2, y, Math.max(1, s.width * squeeze), s.height);
  }
}

/** Break at spaces, and inside a word only when it is longer than a whole row. */
export function wrap(line, columns) {
  const out = [];
  let row = '';
  for (const word of line.split(/(?<= )/)) {
    let rest = word;
    if ((row + rest).trimEnd().length > columns) {
      if (row) out.push(row.trimEnd());
      row = '';
      while (rest.trimEnd().length > columns) {
        out.push(rest.slice(0, columns));
        rest = rest.slice(columns);
      }
    }
    row += rest;
  }
  out.push(row.trimEnd());
  return out;
}

/** The clatter of flaps. Only ever created after somebody asks for it. */
export class Clatter {
  constructor() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    this.context = Audio ? new Audio() : null;
    this.last = 0;
    if (!this.context) return;
    const { sampleRate } = this.context;
    this.click = this.context.createBuffer(1, Math.floor(sampleRate * 0.03), sampleRate);
    const data = this.click.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.exp((-i / data.length) * 9);
  }

  /** Louder and denser when more flaps turn at once. */
  play(flips) {
    const { context } = this;
    if (!context || context.state !== 'running') return;
    const now = context.currentTime;
    if (now - this.last < 0.03) return;
    this.last = now;
    const clicks = Math.min(7, 1 + Math.floor(flips / 12));
    for (let i = 0; i < clicks; i++) {
      const source = context.createBufferSource();
      const filter = context.createBiquadFilter();
      const gain = context.createGain();
      source.buffer = this.click;
      filter.type = 'bandpass';
      filter.frequency.value = 1500 + Math.random() * 2200;
      filter.Q.value = 1.1;
      gain.gain.value = 0.05 + 0.05 * Math.random();
      source.connect(filter).connect(gain).connect(context.destination);
      source.start(now + i * 0.013 + Math.random() * 0.02);
    }
  }

  close() {
    this.context?.close();
  }
}
