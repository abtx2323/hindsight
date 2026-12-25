// errors.js: when a program cannot even be started, say why in plain words.

export class HindsightError extends Error {
  constructor(message, at = null, hint = '') {
    super(message);
    this.name = 'HindsightError';
    this.line = at ? at.line : 0;
    this.column = at ? at.column : 0;
    this.hint = hint;
  }
}

/** Thrown while replaying a timeline that turns out to contradict itself. */
export class Collapse extends Error {
  constructor(reason, line) {
    super(reason);
    this.name = 'Collapse';
    this.line = line;
  }
}
