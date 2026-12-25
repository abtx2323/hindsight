// crew.js: several searchers, one future.
//
// Search times are wildly uneven: the same puzzle can take one searcher a second and
// another a minute, depending on luck. So we start a few with different habits and
// take the first answer. When a puzzle falls apart into independent pieces they share
// the pieces instead.

const HABITS = [
  { style: 'auto', seed: 1 },
  { style: 'stable', seed: 2 },
  { style: 'stable', seed: 3 },
  { style: 'focused', seed: 4 },
  { style: 'stable', seed: 5 },
  { style: 'stable', seed: 6 },
  { style: 'auto', seed: 7 },
  { style: 'stable', seed: 8 },
];

/**
 * @param makeWorker  returns { post(message), onMessage(callback), end() }
 * @param handlers    { ready, progress, done, last, blame, count, error }
 */
export class Crew {
  constructor(makeWorker, { size = 4, seed = 0, slice, show } = {}) {
    this.makeWorker = makeWorker;
    this.size = size;
    this.seed = seed;
    this.pace = { slice, show };
    this.members = [];
    this.lead = null;
  }

  start(source, options, handlers) {
    this.dismiss();
    this.handlers = handlers;
    this.collapsed = [];
    let ready = false;
    const roster = Math.max(1, Math.min(this.size, HABITS.length));
    for (let i = 0; i < roster; i++) {
      const worker = this.makeWorker();
      this.members.push(worker);
      this.collapsed.push(0);
      worker.onMessage((m) => {
        if (!this.members.includes(worker)) return;
        switch (m.type) {
          case 'ready':
            if (!ready) handlers.ready?.(m);
            ready = true;
            break;
          case 'progress':
            this.collapsed[i] = m.collapsed;
            handlers.progress?.({ ...m, collapsed: this.total(), member: i });
            break;
          case 'part':
            for (const other of this.members) if (other !== worker) other.post(m);
            break;
          case 'done':
            if (m.again) handlers.done?.({ ...m, collapsed: this.total() });
            else {
              this.collapsed[i] = m.stats.collapsed;
              this.lead = worker;
              for (const other of this.members) if (other !== worker) other.end();
              this.members = [worker];
              handlers.done?.({ ...m, collapsed: this.total() });
            }
            break;
          case 'error':
            this.dismiss();
            handlers.error?.(m);
            break;
          default:
            handlers[m.type]?.(m);
        }
      });
      const habit = HABITS[i];
      worker.post({ type: 'start', source, options: { ...options, style: habit.style, seed: habit.seed + this.seed * 100 }, first: i, ...this.pace });
    }
  }

  total() {
    return this.collapsed.reduce((a, b) => a + b, 0);
  }

  /** Ask the member that found the answer for something more. */
  ask(message) {
    this.lead?.post(message);
  }

  dismiss() {
    for (const w of this.members) w.end();
    this.members = [];
    this.lead = null;
  }
}
