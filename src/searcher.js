// searcher.js: one member of the search crew.
//
// Owns a Session and works on it in short slices, so it can hear news from the others
// in between. It behaves the same inside a web worker, a Node worker thread, or (when
// neither is allowed) on the main thread.
//
// In:   start, part, next, blame, count
// Out:  ready, progress, part, done, blame, count, error

import { Session } from './engine.js';

const now = typeof performance !== 'undefined' ? () => performance.now() : () => Date.now();
const pause = () => new Promise((resolve) => setTimeout(resolve, 0));

export class Searcher {
  constructor(post) {
    this.post = post;
    this.session = null;
    this.stopped = false;
    this.inbox = [];
  }

  async receive(message) {
    try {
      await this[message.type]?.(message);
    } catch (error) {
      this.post({ type: 'error', message: error.message, line: error.line || 0, column: error.column || 0, hint: error.hint || '', internal: error.name !== 'HindsightError' });
    }
  }

  async start({ source, options = {}, first = 0, slice = 50, show = 90 }) {
    const session = new Session(source, options);
    this.session = session;
    this.slice = slice;
    this.show = show;
    // Everybody starts somewhere else, so independent parts get solved side by side.
    const n = session.parts.length;
    if (n > 1) session.parts.forEach((p, i) => (p.turn = (i - first + n) % n));
    this.post({ type: 'ready', stats: session.stats, parts: n, time: session.time });
    await this.search();
  }

  /** Good news from a colleague: this part is solved. */
  part({ index, model }) {
    const part = this.session?.parts[index];
    if (part && part.found.length === 0) this.inbox.push({ index, model });
  }

  async search() {
    const { session } = this;
    let shown = now();
    let cost = 0;
    const solved = new Set();
    while (!this.stopped) {
      for (const { index, model } of this.inbox.splice(0)) {
        solved.add(index);
        session.absorb(index, model);
      }
      session.step(this.slice);
      session.parts.forEach((p, i) => {
        if (p.found.length && !solved.has(i)) {
          solved.add(i);
          this.post({ type: 'part', index: i, model: p.found[0] });
        }
      });
      if (session.settled) return this.finish();
      const t = now();
      if (t - shown > Math.max(this.show, cost * 12)) {
        const ghost = session.ghost();
        cost = now() - t;
        shown = now();
        this.post({ type: 'progress', collapsed: session.stats.collapsed, solved: solved.size, ghost });
      }
      await pause();
    }
  }

  finish() {
    const { session } = this;
    const { status, stats, time, cut } = session;
    const worlds = status === 'consistent' || status === 'refuted' ? session.replay() : [];
    this.post({ type: 'done', status, worlds, stats, time, cut });
  }

  /** Is there another way it could have gone? */
  async next() {
    const { session } = this;
    if (!session || (session.status !== 'consistent' && session.status !== 'refuted')) return;
    let more;
    do {
      more = session.next(this.slice);
      if (more === null) await pause();
    } while (more === null && !this.stopped);
    if (more) this.post({ type: 'done', status: session.status, worlds: session.replay(), stats: session.stats, time: session.time, cut: session.cut, again: true });
    else this.post({ type: 'last' });
  }

  blame({ ms = 3000 }) {
    this.post({ type: 'blame', lines: this.session?.blame(ms) ?? null });
  }

  count({ ms = 1500, limit = 5000 }) {
    const { count, exact } = this.session.countTimelines({ ms, limit });
    this.post({ type: 'count', count: String(count), exact });
  }

  stop() {
    this.stopped = true;
  }
}
