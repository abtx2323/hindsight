// listing.js: the program, with its time loops drawn in the margin.
//
// Every message from the future is a line on the map: it leaves at the bottom (or at a
// `send`) and arrives further up, at `from the future`.

import { outline, parse } from '../src/parser.js';
import { show } from '../src/values.js';

const SVG = 'http://www.w3.org/2000/svg';
const TOKENS = /(\/\/.*|#.*)|("(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?)|\b(from the future|back to|send)\b|\b(assert|prove|paradox)\b|\b(let|input|fn|if|else|then|for|in|while|repeat|return|break|continue|and|or|not|mod|by|true|false|print|draw|play)\b|\b(0x[0-9a-f]+|0b[01]+|\d[\d_]*)\b/gi;
const KINDS = ['comment', 'text', 'time', 'rule', 'word', 'number'];

export class Listing {
  constructor(root, onChange) {
    this.root = root;
    this.sheet = root.querySelector('.sheet');
    this.lines = root.querySelector('.lines');
    this.loops = root.querySelector('.loops');
    this.editor = root.querySelector('textarea');
    this.plan = null;
    this.editor.addEventListener('input', () => {
      this.render(this.editor.value);
      onChange(this.editor.value);
    });
    this.editor.addEventListener('keydown', (event) => {
      if (event.key !== 'Tab' || event.shiftKey) return;
      event.preventDefault();
      this.editor.setRangeText('  ', this.editor.selectionStart, this.editor.selectionEnd, 'end');
      this.editor.dispatchEvent(new Event('input'));
    });
    new ResizeObserver(() => this.drawLoops()).observe(this.lines);
  }

  show(source) {
    this.editor.value = source;
    this.root.scrollLeft = 0;
    this.render(source);
  }

  render(source) {
    try {
      this.plan = outline(parse(source));
    } catch {
      // Halfway through typing. Keep the last map until it makes sense again.
    }
    const rows = source.split('\n').map((line) => {
      const row = document.createElement('li');
      const code = document.createElement('code');
      let last = 0;
      for (const match of line.matchAll(TOKENS)) {
        const kind = KINDS[match.slice(1).findIndex((g) => g !== undefined)];
        code.append(line.slice(last, match.index));
        const span = document.createElement('span');
        span.className = kind;
        span.textContent = match[0];
        code.append(span);
        last = match.index + match[0].length;
      }
      code.append(line.slice(last) || (last ? '' : '\u200b'));
      row.append(code);
      return row;
    });
    this.lines.replaceChildren(...rows);
    this.drawLoops();
  }

  // ------------------------------------------------------------------ results

  /** state: idle, searching, good or bad */
  state(name) {
    this.root.dataset.state = name;
    if (name === 'idle' || name === 'searching') this.clear();
  }

  clear() {
    for (const row of this.lines.children) {
      row.className = '';
      row.querySelector('.chip')?.remove();
    }
  }

  flag(lines, name) {
    const wanted = new Set(lines);
    [...this.lines.children].forEach((row, i) => row.classList.toggle(name, wanted.has(i + 1)));
  }

  /** Write what arrived next to the place where it arrived. */
  arrive(worlds, tentative) {
    const byLine = new Map();
    worlds.forEach((w) =>
      w.arrivals.forEach((a) => {
        if (!byLine.has(a.line)) byLine.set(a.line, []);
        byLine.get(a.line).push(brief(a.value));
      }),
    );
    for (const [line, values] of byLine) {
      const row = this.lines.children[line - 1];
      if (!row) continue;
      let chip = row.querySelector('.chip');
      if (!chip) {
        chip = document.createElement('span');
        chip.className = 'chip';
        row.append(chip);
      }
      const many = values.length > 4;
      chip.textContent = many ? `${values.length} values` : values.join(worlds.length > 1 ? ' / ' : ', ');
      chip.classList.toggle('maybe', tentative);
    }
  }

  // ---------------------------------------------------------------- the map

  drawLoops() {
    const { plan, loops } = this;
    const rows = this.lines.children;
    if (!plan || !rows.length) return;
    const y = (line) => {
      const row = rows[Math.min(line, rows.length) - 1];
      return row ? row.offsetTop + row.offsetHeight / 2 : 0;
    };
    const tracks = [];
    const sent = new Set();
    for (const { from, to } of plan.loops) {
      if (!to) continue;
      sent.add(to);
      const track = tracks.find((t) => t.to.includes(to));
      if (track) track.from.push(from);
      else tracks.push({ from: [from], to: [to] });
    }
    // Messages without an explicit "send" come from wherever the program ends.
    const rest = plan.futures.map((f) => f.line).filter((line) => !sent.has(line));
    if (rest.length) tracks.unshift({ from: [], to: rest });
    tracks.sort((a, b) => Math.min(...b.to) - Math.min(...a.to));

    const step = 13;
    const edge = 14 + tracks.length * step;
    this.sheet.style.setProperty('--margin', `${edge + 6}px`);
    const bottom = this.lines.offsetTop + this.lines.offsetHeight;
    loops.setAttribute('width', edge + 4);
    loops.setAttribute('height', bottom + 20);
    loops.replaceChildren();

    const make = (tag, attributes) => {
      const el = document.createElementNS(SVG, tag);
      for (const [k, v] of Object.entries(attributes)) el.setAttribute(k, v);
      loops.append(el);
      return el;
    };
    tracks.forEach((track, i) => {
      const x = edge - (i + 1) * step;
      const r = 9;
      const top = Math.min(...track.to);
      const branch = (start) => {
        const end = y(top);
        const begin = start === null ? `M ${x} ${bottom + 12}` : `M ${edge} ${y(start)} H ${x + r} Q ${x} ${y(start)} ${x} ${y(start) - r}`;
        return `${begin} V ${end + r} Q ${x} ${end} ${x + r} ${end} H ${edge}`;
      };
      const paths = track.from.length ? track.from.map(branch) : [branch(null)];
      for (const line of track.to) if (line !== top) paths.push(`M ${x} ${y(line) + r} Q ${x} ${y(line)} ${x + r} ${y(line)} H ${edge}`);
      for (const d of paths) make('path', { d, class: 'rail' });
      for (const d of paths) make('path', { d, class: 'flow' });
      if (!track.from.length) make('path', { d: `M ${x - 6} ${bottom + 12} H ${x + 6}`, class: 'rail' });
      for (const line of [...track.from, ...track.to]) make('circle', { cx: edge, cy: y(line), r: 4.5, class: 'stop' });
    });
  }
}

/** A value in a few characters. */
function brief(value) {
  if (Array.isArray(value)) {
    const flat = value.flat(3);
    if (flat.length > 8) return Array.isArray(value[0]) ? `${value.length} by ${value[0].length} values` : `${flat.length} values`;
    return flat.map((v) => show(v)).join(' ');
  }
  const text = typeof value === 'string' ? `"${value}"` : show(value);
  return text.length > 22 ? `${text.slice(0, 20)}...` : text;
}
