// Array methods that take a callback, written in the drone JS subset itself and
// compiled once (as "prelude" bytecode: no LINE instructions, hidden from the
// debugger's line stepping, shown as "[C]" frames in the call stack). Because
// they are bytecode, a callback can hit a breakpoint or run out of budget
// mid-loop and resume exactly like player code, and their work counts against
// the instruction budget. arr.map(f) calls map(arr, f); like JS, the callback
// methods visit the indices that exist when they start (an array the callback
// shortens ends the walk early; map then fills undefined where JS leaves a hole).
//
// sort follows V8 (array-sort.tq). undefined is taken out and put last
// without calling the comparator. Under 8 elements V8 does a plain binary
// insertion sort; under 64 its TimSort is one run (CountAndMakeRun) extended
// by BinaryInsertionSort. Both are ported step for step (checked against node
// 26's comparator call sequence), so below 64 elements even an inconsistent
// comparator (NaN, random answers) gives V8's order. From 64 up this is a
// stable bottom-up merge sort, which agrees with V8 whenever the comparator is
// consistent (every stable sort gives the same order then). A comparator's
// result is ToNumber'd and NaN counts as 0, as in V8.

export const PRELUDE_SOURCE = `
function map(a, f) {
  const n = a.length;
  const out = [];
  for (let i = 0; i < n; i++) out.push(i < a.length ? f(a[i], i, a) : undefined);
  return out;
}
function filter(a, f) {
  const n = a.length;
  const out = [];
  for (let i = 0; i < n && i < a.length; i++) { const x = a[i]; if (f(x, i, a)) out.push(x); }
  return out;
}
function find(a, f) {
  const n = a.length;
  for (let i = 0; i < n; i++) { const x = a[i]; if (f(x, i, a)) return x; }
  return undefined;
}
function findIndex(a, f) {
  const n = a.length;
  for (let i = 0; i < n; i++) if (f(a[i], i, a)) return i;
  return -1;
}
function some(a, f) {
  const n = a.length;
  for (let i = 0; i < n && i < a.length; i++) if (f(a[i], i, a)) return true;
  return false;
}
function every(a, f) {
  const n = a.length;
  for (let i = 0; i < n && i < a.length; i++) if (!f(a[i], i, a)) return false;
  return true;
}
function forEach(a, f) {
  const n = a.length;
  for (let i = 0; i < n && i < a.length; i++) f(a[i], i, a);
  return undefined;
}
function reduce(a, f, acc) {
  const n = a.length;
  for (let i = 0; i < n && i < a.length; i++) acc = f(acc, a[i], i, a);
  return acc;
}
function reduce1(a, f) {
  const n = a.length;
  let acc = a[0];
  for (let i = 1; i < n && i < a.length; i++) acc = f(acc, a[i], i, a);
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
  if (m < 64) {
    if (m > 1) {
      let run = 1;
      if (m >= 8) {
        run = 2;
        const desc = (+f(src[1], src[0]) || 0) < 0;
        for (let i = 2; i < m; i++) {
          const o = (+f(src[i], src[i - 1]) || 0);
          if (desc ? o >= 0 : o < 0) break;
          run++;
        }
        if (desc) {
          for (let i = 0; i < run - 1 - i; i++) {
            const t = src[i];
            src[i] = src[run - 1 - i];
            src[run - 1 - i] = t;
          }
        }
      }
      for (let s = run; s < m; s++) {
        let left = 0;
        let right = s;
        const pivot = src[s];
        while (left < right) {
          const mid = left + Math.floor((right - left) / 2);
          if ((+f(pivot, src[mid]) || 0) < 0) right = mid;
          else left = mid + 1;
        }
        for (let p = s; p > left; p--) src[p] = src[p - 1];
        src[left] = pivot;
      }
    }
  } else {
    let dst = [];
    for (let w = 1; w < m; w = w * 2) {
      for (let lo = 0; lo < m; lo = lo + 2 * w) {
        const mid = Math.min(lo + w, m);
        const hi = Math.min(lo + 2 * w, m);
        let i = lo;
        let j = mid;
        let k = lo;
        while (i < mid && j < hi) {
          if ((+f(src[j], src[i]) || 0) < 0) {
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
  }
  for (let i = 0; i < m; i++) a[i] = src[i];
  for (let i = m; i < n; i++) a[i] = undefined;
  return a;
}
`;
