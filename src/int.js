// int.js: whole numbers that never overflow.
//
// Everyday numbers stay as fast JavaScript numbers. Anything past 2^53 quietly
// becomes a BigInt. Every value has exactly one representation, so === works.

const LOW = BigInt(Number.MIN_SAFE_INTEGER);
const HIGH = BigInt(Number.MAX_SAFE_INTEGER);
const settle = (x) => (x >= LOW && x <= HIGH ? Number(x) : x);
const small = (x) => typeof x === 'number' && x >= -0x40000000 && x <= 0x3fffffff;

export const isInt = (x) => typeof x === 'number' || typeof x === 'bigint';

export function add(a, b) {
  if (typeof a === 'number' && typeof b === 'number') {
    const r = a + b;
    if (Number.isSafeInteger(r)) return r;
  }
  return settle(BigInt(a) + BigInt(b));
}

export function sub(a, b) {
  if (typeof a === 'number' && typeof b === 'number') {
    const r = a - b;
    if (Number.isSafeInteger(r)) return r;
  }
  return settle(BigInt(a) - BigInt(b));
}

export function mul(a, b) {
  if (typeof a === 'number' && typeof b === 'number') {
    const r = a * b;
    if (Number.isSafeInteger(r)) return r === 0 ? 0 : r;
  }
  return settle(BigInt(a) * BigInt(b));
}

export const neg = (a) => sub(0, a);
export const abs = (a) => (a < 0 ? neg(a) : a);
export const min = (a, b) => (a < b ? a : b);
export const max = (a, b) => (a > b ? a : b);

/** Division that rounds down, so that a == (a / b) * b + (a mod b) always holds. */
export function div(a, b) {
  if (typeof a === 'number' && typeof b === 'number' && small(a) && small(b)) {
    const q = Math.floor(a / b);
    return q === 0 ? 0 : q;
  }
  const x = BigInt(a);
  const y = BigInt(b);
  let q = x / y;
  if (x % y !== 0n && x < 0n !== y < 0n) q -= 1n;
  return settle(q);
}

/** Remainder that takes the sign of the divisor: -1 mod 7 is 6. */
export const mod = (a, b) => sub(a, mul(div(a, b), b));

export function pow(a, b) {
  return settle(BigInt(a) ** BigInt(b));
}

export function and(a, b) {
  return small(a) && small(b) ? a & b : settle(BigInt(a) & BigInt(b));
}

export function or(a, b) {
  return small(a) && small(b) ? a | b : settle(BigInt(a) | BigInt(b));
}

export function xor(a, b) {
  return small(a) && small(b) ? a ^ b : settle(BigInt(a) ^ BigInt(b));
}

export const not = (a) => sub(-1, a);
export const shl = (a, n) => settle(BigInt(a) << BigInt(n));
export const shr = (a, n) => settle(BigInt(a) >> BigInt(n));

/** How many binary digits a non-negative number needs. */
export function bitLength(a) {
  if (a < 0) a = not(a);
  if (small(a)) return a === 0 ? 0 : 32 - Math.clz32(a);
  return BigInt(a).toString(2).length;
}

/** Width of the two's complement form that can hold everything from lo to hi. */
export const width = (lo, hi) => Math.max(bitLength(lo), bitLength(hi)) + 1;

export function bit(a, i) {
  if (small(a)) return i > 30 ? (a < 0 ? 1 : 0) : (a >> i) & 1;
  return Number((BigInt(a) >> BigInt(i)) & 1n);
}
