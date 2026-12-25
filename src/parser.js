// parser.js: from source text to a tree.
//
// The syntax tries to read like a story told out of order:
//
//     let n = from the future in 2..99
//     send count(text, "e") back to n
//
// Statements end at the end of a line. Lines may be wrapped inside brackets, and before
// or after an operator. Comments start with // or #.

import { HindsightError } from './errors.js';
import * as int from './int.js';

const KEYWORDS = new Set([
  'let', 'input', 'fn', 'if', 'else', 'then', 'for', 'in', 'while', 'repeat', 'send', 'assert', 'prove', 'paradox',
  'print', 'draw', 'play', 'return', 'break', 'continue', 'and', 'or', 'not', 'mod', 'true', 'false',
]);

const SYMBOLS = ['..<', '**', '..', '==', '!=', '<=', '>=', '<<', '>>', '+=', '-=', '*=', '=', '<', '>', '+', '-', '*', '/', '%', '&', '|', '^', '~', '(', ')', '[', ']', '{', '}', ',', ':'];
const CONTINUES = new Set(['..<', '**', '..', '==', '!=', '<=', '>=', '<<', '>>', '+=', '-=', '*=', '=', '<', '>', '+', '-', '*', '/', '%', '&', '|', '^', '~', '(', '[', '{', ',', ':', 'and', 'or', 'not', 'mod', 'in', 'then', 'else']);

// A line that begins with one of these carries on from the line above.
const CARRIES_ON = new Set(['..<', '**', '..', '==', '!=', '<=', '>=', '<<', '>>', '<', '>', '+', '-', '*', '/', '%', '&', '|', '^', 'and', 'or', 'mod', 'in', 'then', 'else']);

// ------------------------------------------------------------------- tokens

export function tokenize(source) {
  const tokens = [];
  let i = 0;
  let line = 1;
  let start = 0;
  let depth = 0;
  const at = (from = i) => ({ line, column: from - start + 1 });
  const push = (type, value, from) => {
    const last = tokens[tokens.length - 1];
    if (type !== 'text' && type !== 'name' && CARRIES_ON.has(value) && last?.type === 'newline' && last.value !== ';') tokens.pop();
    tokens.push({ type, value, ...at(from) });
  };

  const newline = () => {
    const last = tokens[tokens.length - 1];
    if (depth === 0 && last && last.type !== 'newline' && !CONTINUES.has(last.value)) tokens.push({ type: 'newline', value: 'end of line', ...at() });
  };

  while (i < source.length) {
    const ch = source[i];
    if (ch === '\n') {
      newline();
      i++;
      line++;
      start = i;
    } else if (ch === ' ' || ch === '\t' || ch === '\r') {
      i++;
    } else if (ch === '#' || (ch === '/' && source[i + 1] === '/')) {
      while (i < source.length && source[i] !== '\n') i++;
    } else if (ch === ';') {
      tokens.push({ type: 'newline', value: ';', ...at() });
      i++;
    } else if (/[0-9]/.test(ch)) {
      const from = i;
      const match = /^(0x[0-9a-f_]+|0b[01_]+|[0-9][0-9_]*)/i.exec(source.slice(i));
      i += match[0].length;
      if (/[a-z_]/i.test(source[i] || '')) throw new HindsightError(`"${match[0]}${source[i]}" is not a number I can read.`, at(from));
      const digits = BigInt(match[0].replaceAll('_', ''));
      push('int', int.add(digits, 0), from);
    } else if (/[a-z_]/i.test(ch)) {
      const from = i;
      while (i < source.length && /[a-z0-9_]/i.test(source[i])) i++;
      const word = source.slice(from, i);
      push(KEYWORDS.has(word) ? 'keyword' : 'name', word, from);
    } else if (ch === '"' || ch === "'") {
      const from = i++;
      let text = '';
      while (source[i] !== ch) {
        if (i >= source.length || source[i] === '\n') throw new HindsightError('This text never ends. Add a closing quote.', at(from));
        if (source[i] === '\\') {
          i++;
          text += { n: '\n', t: '\t' }[source[i]] ?? source[i];
          i++;
        } else text += source[i++];
      }
      i++;
      push('text', text, from);
    } else {
      const symbol = SYMBOLS.find((s) => source.startsWith(s, i));
      if (!symbol) throw new HindsightError(`I don't know the character "${ch}".`, at());
      const from = i;
      i += symbol.length;
      // Only round and square brackets let a statement run over several lines.
      if (symbol === '(' || symbol === '[') depth++;
      if (symbol === ')' || symbol === ']') depth = Math.max(0, depth - 1);
      if (symbol === '}') newline();
      push('symbol', symbol, from);
    }
  }
  newline();
  tokens.push({ type: 'end', value: 'the end of the program', ...at() });
  return tokens;
}

// ------------------------------------------------------------------- parser

export function parse(source) {
  const tokens = tokenize(source);
  let position = 0;
  let nextId = 1;
  const functions = new Map();

  const peek = (ahead = 0) => tokens[Math.min(position + ahead, tokens.length - 1)];
  const is = (value, ahead = 0) => {
    const t = peek(ahead);
    return (t.type === 'symbol' || t.type === 'keyword') && t.value === value;
  };
  const isWord = (value, ahead = 0) => peek(ahead).type === 'name' && peek(ahead).value === value;
  const take = () => tokens[position++];
  const lines = new Map();
  const node = (type, token, fields) => {
    const id = nextId++;
    lines.set(id, token.line);
    return { type, id, line: token.line, column: token.column, ...fields };
  };
  const describe = (t) => (t.type === 'text' ? `"${t.value}"` : t.type === 'newline' || t.type === 'end' ? t.value : `"${t.value}"`);

  const expect = (value, why = '') => {
    if (is(value)) return take();
    throw new HindsightError(`I expected "${value}"${why ? ` ${why}` : ''} but found ${describe(peek())}.`, peek());
  };
  const name = (what) => {
    if (peek().type === 'name') return take().value;
    if (peek().type === 'keyword') throw new HindsightError(`"${peek().value}" is a word the language already uses, so it can't name ${what}.`, peek());
    throw new HindsightError(`I expected ${what} but found ${describe(peek())}.`, peek());
  };
  const skipNewlines = () => {
    while (peek().type === 'newline') position++;
  };
  const endStatement = () => {
    if (peek().type === 'newline') return void position++;
    if (peek().type === 'end' || is('}')) return;
    throw new HindsightError(`I didn't expect ${describe(peek())} here.`, peek(), 'Each statement goes on its own line.');
  };

  // ------------------------------------------------------------- statements

  const block = (why) => {
    skipNewlines();
    expect('{', why);
    const body = [];
    for (;;) {
      skipNewlines();
      if (is('}')) break;
      if (peek().type === 'end') throw new HindsightError('A "{" was opened but never closed.', peek());
      body.push(statement());
    }
    take();
    return body;
  };

  const ifStatement = () => {
    const token = take();
    const condition = expression();
    if (is('then')) throw new HindsightError('"if ... then ... else" gives back a value. To choose what to do, use "if ... { }".', peek());
    const yes = block('after the condition');
    let no = null;
    let mark = position;
    skipNewlines();
    if (is('else')) {
      take();
      no = is('if') ? [ifStatement()] : block('after "else"');
      mark = position;
    }
    position = mark;
    return node('if', token, { condition, yes, no });
  };

  const statement = () => {
    const token = peek();
    if (token.type === 'keyword') {
      switch (token.value) {
        case 'let': {
          take();
          const names = [];
          do names.push(name('a variable'));
          while (is(',') && take());
          expect('=', `after "let ${names.join(', ')}"`);
          const value = expression();
          endStatement();
          return node('let', token, { names, value });
        }
        case 'input': {
          take();
          const label = name('an input');
          expect('=', 'with a default value');
          const value = expression();
          endStatement();
          return node('input', token, { name: label, value });
        }
        case 'fn': {
          take();
          const label = name('a function');
          if (functions.has(label)) throw new HindsightError(`There are two functions called "${label}".`, token);
          expect('(', 'after the function name');
          const params = [];
          while (!is(')')) {
            params.push(name('a parameter'));
            if (!is(')')) expect(',', 'between parameters');
          }
          take();
          let body;
          if (is('=')) {
            take();
            const at = peek();
            body = [node('return', at, { value: expression() })];
          } else body = block('to start the function');
          const f = node('fn', token, { name: label, params, body });
          functions.set(label, f);
          endStatement();
          return f;
        }
        case 'if': {
          const s = ifStatement();
          endStatement();
          return s;
        }
        case 'for': {
          take();
          let index = null;
          let item = name('a loop variable');
          if (is(',')) {
            take();
            index = item;
            item = name('a loop variable');
          }
          expect('in', 'after the loop variable');
          const list = expression();
          const body = block('to start the loop');
          endStatement();
          return node('for', token, { index, item, list, body });
        }
        case 'while': {
          take();
          const condition = expression();
          const body = block('to start the loop');
          endStatement();
          return node('while', token, { condition, body });
        }
        case 'repeat': {
          take();
          const times = expression();
          const body = block('to start the loop');
          endStatement();
          return node('repeat', token, { times, body });
        }
        case 'send': {
          take();
          const value = expression();
          if (!isWord('back') || !isWord('to', 1)) throw new HindsightError(`I expected "back to" but found ${describe(peek())}.`, peek(), 'It reads: send <value> back to <variable>.');
          position += 2;
          const target = postfix();
          if (!isPlace(target)) throw new HindsightError('You can only send things back to a variable.', target);
          endStatement();
          return node('send', token, { value, target });
        }
        case 'assert':
        case 'prove': {
          take();
          const condition = expression();
          let message = null;
          if (is(',')) {
            take();
            message = expression();
          }
          endStatement();
          return node(token.value, token, { condition, message });
        }
        case 'paradox': {
          take();
          let message = null;
          if (peek().type === 'text') message = take().value;
          endStatement();
          return node('paradox', token, { message });
        }
        case 'print': {
          take();
          const values = [];
          while (peek().type !== 'newline' && peek().type !== 'end' && !is('}')) {
            values.push(expression());
            if (!is(',')) break;
            take();
          }
          endStatement();
          return node('print', token, { values });
        }
        case 'draw':
        case 'play': {
          take();
          const value = expression();
          endStatement();
          return node(token.value, token, { value });
        }
        case 'return': {
          take();
          const value = peek().type === 'newline' || peek().type === 'end' || is('}') ? null : expression();
          endStatement();
          return node('return', token, { value });
        }
        case 'break':
        case 'continue':
          take();
          endStatement();
          return node(token.value, token, {});
        case 'else':
          throw new HindsightError('This "else" does not belong to any "if".', token);
        default:
          break;
      }
    }

    const value = expression();
    if (is('=') || is('+=') || is('-=') || is('*=')) {
      const operator = take();
      if (!isPlace(value)) throw new HindsightError('Only a variable can go on the left of "=".', value, 'To compare two values, use "==".');
      let right = expression();
      if (operator.value !== '=') right = node('binary', operator, { op: operator.value[0], left: value, right });
      endStatement();
      return node('assign', token, { target: value, value: right });
    }
    endStatement();
    return node('do', token, { value });
  };

  const isPlace = (n) => n.type === 'name' || (n.type === 'index' && isPlace(n.list));

  // ------------------------------------------------------------ expressions

  const expression = () => {
    if (is('if')) {
      const token = take();
      const condition = expression();
      expect('then', 'after the condition');
      const yes = expression();
      skipNewlinesBefore('else');
      expect('else', 'with the other value');
      return node('choose', token, { condition, yes, no: expression() });
    }
    return or();
  };
  const skipNewlinesBefore = (word) => {
    let k = 0;
    while (peek(k).type === 'newline') k++;
    if (is(word, k)) position += k;
  };

  const chain = (next, ops) => () => {
    let left = next();
    while (peek().type !== 'newline' && ops.some((o) => is(o))) {
      const token = take();
      left = node('binary', token, { op: token.value === '%' ? 'mod' : token.value, left, right: next() });
    }
    return left;
  };

  const or = () => {
    let left = and();
    while (is('or')) left = node('or', take(), { left, right: and() });
    return left;
  };
  const and = () => {
    let left = not();
    while (is('and')) left = node('and', take(), { left, right: not() });
    return left;
  };
  const not = () => (is('not') ? node('not', take(), { value: not() }) : comparison());

  const COMPARE = ['==', '!=', '<=', '>=', '<', '>', 'in'];
  const comparison = () => {
    const first = range();
    let left = first;
    let result = null;
    for (;;) {
      const negated = is('not') && is('in', 1);
      if (!negated && !COMPARE.some((o) => is(o))) break;
      const token = take();
      if (negated) take();
      const right = range();
      let test = node('compare', token, { op: negated ? 'in' : token.value, left, right });
      if (negated) test = node('not', token, { value: test });
      result = result ? node('and', token, { left: result, right: test }) : test;
      left = right;
    }
    return result || first;
  };

  const range = () => {
    const left = bitOr();
    if (isWord('by') || atFuture()) return future(left);
    if (is('..') || is('..<')) {
      const token = take();
      return node('range', token, { from: left, to: bitOr(), open: token.value === '..<' });
    }
    return left;
  };

  const atFuture = () => isWord('from') && isWord('the', 1) && isWord('future', 2);

  /** <size> by <size> from the future in <choices> */
  const future = (firstSize) => {
    const token = firstSize || peek();
    const sizes = firstSize ? [firstSize] : [];
    while (isWord('by')) {
      take();
      sizes.push(additive());
    }
    if (!atFuture()) throw new HindsightError(`I expected "from the future" but found ${describe(peek())}.`, peek());
    position += 3;
    let choices = null;
    if (is('in')) {
      take();
      choices = range();
    }
    return node('future', token, { sizes, choices });
  };

  const unary = () => {
    if (is('-') || is('~')) {
      const token = take();
      return node('unary', token, { op: token.value, value: unary() });
    }
    const base = postfix();
    if (is('**')) return node('binary', take(), { op: '**', left: base, right: unary() });
    return base;
  };
  const multiply = chain(unary, ['*', '/', '%', 'mod']);
  const additive = chain(multiply, ['+', '-']);
  const shift = chain(additive, ['<<', '>>']);
  const bitAnd = chain(shift, ['&']);
  const bitXor = chain(bitAnd, ['^']);
  const bitOr = chain(bitXor, ['|']);

  const postfix = () => {
    let value = primary();
    for (;;) {
      if (is('[')) {
        const token = take();
        const index = expression();
        expect(']', 'to close the index');
        value = node('index', token, { list: value, index });
      } else if (is('(') && value.type === 'name') {
        const token = take();
        const args = [];
        while (!is(')')) {
          args.push(expression());
          if (!is(')')) expect(',', 'between arguments');
        }
        take();
        value = node('call', value, { name: value.name, args });
        void token;
      } else return value;
    }
  };

  const primary = () => {
    const token = peek();
    if (token.type === 'int') return node('literal', take(), { value: token.value });
    if (token.type === 'text') return node('literal', take(), { value: token.value });
    if (is('true') || is('false')) return node('literal', take(), { value: token.value === 'true' });
    if (atFuture()) return future(null);
    if (token.type === 'name') return node('name', take(), { name: token.value });
    if (is('(')) {
      take();
      const value = expression();
      expect(')', 'to close the bracket');
      return value;
    }
    if (is('[')) {
      take();
      if (is(']')) return node('list', take(), { items: [] });
      const first = expression();
      if (is('for')) {
        const loops = [];
        while (is('for')) {
          take();
          let index = null;
          let item = name('a loop variable');
          if (is(',')) {
            take();
            index = item;
            item = name('a loop variable');
          }
          expect('in', 'after the loop variable');
          const list = expression();
          let condition = null;
          if (is('if')) {
            take();
            condition = or();
          }
          loops.push({ index, item, list, condition });
        }
        expect(']', 'to close the list');
        return node('comprehension', token, { value: first, loops });
      }
      const items = [first];
      while (is(',')) {
        take();
        if (is(']')) break;
        items.push(expression());
      }
      expect(']', 'to close the list');
      return node('list', token, { items });
    }
    if (is('if')) return expression();
    throw new HindsightError(`I expected a value but found ${describe(token)}.`, token);
  };

  const body = [];
  for (;;) {
    skipNewlines();
    if (peek().type === 'end') break;
    if (is('}')) throw new HindsightError('This "}" has no matching "{".', peek());
    body.push(statement());
  }
  return { body, functions, source, lines };
}

/** Visit every node in a tree. */
export function walk(tree, visit) {
  if (Array.isArray(tree)) tree.forEach((n) => walk(n, visit));
  else if (tree && typeof tree === 'object' && !(tree instanceof Map)) {
    if (tree.type) visit(tree);
    for (const key of Object.keys(tree)) if (key !== 'type' && typeof tree[key] === 'object') walk(tree[key], visit);
  }
}

/** What a program asks of its reader and its future, without running it. */
export function outline(program) {
  const inputs = [];
  const futures = [];
  const loops = [];
  const checks = [];
  const names = new Map();
  for (const s of program.body) if (s.type === 'input') inputs.push({ name: s.name, line: s.line, value: s.value.type === 'literal' ? s.value.value : null });
  walk(program.body, (n) => {
    if (n.type === 'let') {
      let found = false;
      walk(n.value, (m) => {
        if (m.type === 'future') found = true;
      });
      if (found) {
        futures.push({ names: n.names, line: n.line });
        for (const label of n.names) if (!names.has(label)) names.set(label, n.line);
      }
    }
    if (n.type === 'assert' || n.type === 'prove' || n.type === 'paradox') checks.push({ line: n.line, kind: n.type });
  });
  walk(program.body, (n) => {
    if (n.type !== 'send') return;
    let place = n.target;
    while (place.type === 'index') place = place.list;
    loops.push({ from: n.line, to: names.get(place.name) ?? null, name: place.name });
  });
  return { inputs, futures, loops, checks };
}
