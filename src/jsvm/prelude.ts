// Array methods that take a callback, written in the drone JS subset itself and
// compiled once (as "prelude" bytecode: no LINE instructions, hidden from the
// debugger's line stepping, shown as "[C]" frames in the call stack). Because
// they are bytecode, a callback can hit a breakpoint or run out of budget
// mid-loop and resume exactly like player code, and their work counts against
// the instruction budget. arr.map(f) calls map(arr, f). sort is a stable
// bottom-up merge sort: with a consistent comparator every stable sort gives
// the same order, so it agrees with V8's TimSort; undefined goes last, without
// calling the comparator, as JS specifies.

export const PRELUDE_SOURCE = `
function map(a, f) {
  const out = [];
  for (let i = 0; i < a.length; i++) out.push(f(a[i], i, a));
  return out;
}
function filter(a, f) {
  const out = [];
  for (let i = 0; i < a.length; i++) { const x = a[i]; if (f(x, i, a)) out.push(x); }
  return out;
}
function find(a, f) {
  for (let i = 0; i < a.length; i++) { const x = a[i]; if (f(x, i, a)) return x; }
  return undefined;
}
function findIndex(a, f) {
  for (let i = 0; i < a.length; i++) if (f(a[i], i, a)) return i;
  return -1;
}
function some(a, f) {
  for (let i = 0; i < a.length; i++) if (f(a[i], i, a)) return true;
  return false;
}
function every(a, f) {
  for (let i = 0; i < a.length; i++) if (!f(a[i], i, a)) return false;
  return true;
}
function forEach(a, f) {
  for (let i = 0; i < a.length; i++) f(a[i], i, a);
  return undefined;
}
function reduce(a, f, acc) {
  for (let i = 0; i < a.length; i++) acc = f(acc, a[i], i, a);
  return acc;
}
function reduce1(a, f) {
  let acc = a[0];
  for (let i = 1; i < a.length; i++) acc = f(acc, a[i], i, a);
  return acc;
}
function sort(a, f) {
  const n = a.length;
  let src = [];
  for (let i = 0; i < n; i++) {
    const x = a[i];
    if (x !== undefined) src.push(x);
  }
  const m = src.length;
  let dst = [];
  for (let w = 1; w < m; w = w * 2) {
    for (let lo = 0; lo < m; lo = lo + 2 * w) {
      const mid = Math.min(lo + w, m);
      const hi = Math.min(lo + 2 * w, m);
      let i = lo;
      let j = mid;
      let k = lo;
      while (i < mid && j < hi) {
        if (f(src[i], src[j]) > 0) {
          dst[k] = src[j];
          j++;
        } else {
          dst[k] = src[i];
          i++;
        }
        k++;
      }
      while (i < mid) {
        dst[k] = src[i];
        i++;
        k++;
      }
      while (j < hi) {
        dst[k] = src[j];
        j++;
        k++;
      }
    }
    const t = src;
    src = dst;
    dst = t;
  }
  for (let i = 0; i < m; i++) a[i] = src[i];
  for (let i = m; i < n; i++) a[i] = undefined;
  return a;
}
`;
