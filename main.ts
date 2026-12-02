// A tiny spreadsheet: an evaluator for the make.fun formula subset (SPEC.md in the kit), with its
// coercions, error values and circular-reference rule. Reads each workbook in the input directory
// and writes every formula cell's value to the output directory, in the stated format.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const IN = process.env.MAKEFUN_INPUT_DIR ?? '/input', OUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const ERR = (c) => ({ e: c }), isErr = (v) => v !== null && typeof v === 'object';
const VE = ERR('#VALUE!'), NA = ERR('#N/A'), NU = ERR('#NUM!');
const fin = (x) => (Number.isFinite(x) ? x : NU);
const whole = (v) => (isErr(v) ? v : Math.trunc(v));
const refCell = (s) => [s.charCodeAt(0) - 64, Number(s.slice(1))];
const constant = (s) => s[0] === "'" ? s.slice(1) : s === 'TRUE' ? true : s === 'FALSE' ? false : /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : s;
const TOK = /\s*(?:(\d+(?:\.\d+)?)|("(?:[^"]|"")*")|(\$?[A-Z]\$?[1-9]\d{0,2}(?::\$?[A-Z]\$?[1-9]\d{0,2})?)(?![A-Za-z0-9_.(])|([A-Za-z_][A-Za-z0-9_.]*)|(<>|<=|>=|[-+*/^&=<>%(),]))/y;

function parse(src) {
  const ts = [];
  let m;
  TOK.lastIndex = 0;
  while ((m = TOK.exec(src)) !== null) ts.push(m);
  let i = 0;
  const sg = [], rc = [];
  const isOp = (v) => ts[i] !== undefined && ts[i][5] === v;
  const level = (next, ops) => () => {
    let a = next();
    while (ts[i] !== undefined && ops.includes(ts[i][5])) { const op = ts[i++][5]; a = ['b', op, a, next()]; }
    return a;
  };
  const cmp = level(level(level(level(level(() => {
    let a = sign();
    while (isOp('%')) { i++; a = ['p', a]; }
    return a;
  }, ['^']), ['*', '/']), ['+', '-']), ['&']), ['=', '<>', '<', '>', '<=', '>=']);
  function sign() {
    if (isOp('-') || isOp('+')) { const op = ts[i++][5]; return ['s', op, sign()]; }
    return prim();
  }
  function prim() {
    const t = ts[i++];
    if (t[1] !== undefined) return ['l', Number(t[1])];
    if (t[2] !== undefined) return ['l', t[2].slice(1, -1).replaceAll('""', '"')];
    if (t[3] !== undefined) {
      const [p, q] = t[3].replaceAll('$', '').split(':');
      const a = refCell(p);
      if (q === undefined) { sg.push(a); return ['r', a[0], a[1]]; }
      const b = refCell(q), g = ['g', Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
      rc.push(g);
      return g;
    }
    if (t[4] !== undefined) {
      const w = t[4].toUpperCase();
      if (isOp('(')) {
        i++;
        const args = [];
        if (!isOp(')')) { args.push(cmp()); while (isOp(',')) { i++; args.push(cmp()); } }
        i++;
        return ['f', w, args];
      }
      return w === 'TRUE' ? ['l', true] : w === 'FALSE' ? ['l', false] : ['w', w];
    }
    const e = cmp();
    i++;
    return e;
  }
  return [cmp(), sg, rc];
}

const NUMTXT = /^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*(%?)\s*$/;
function toNum(v) {
  if (typeof v === 'number') return v;
  if (v === null) return 0;
  if (isErr(v)) return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const m = NUMTXT.exec(v);
  return m ? (m[2] === '%' ? Number(m[1]) / 100 : Number(m[1])) : VE;
}
function toText(v) {
  if (typeof v === 'string') return v;
  if (v === null) return '';
  if (isErr(v)) return v;
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return v === 0 ? '0' : String(Number(v.toPrecision(15)));
}
function toBool(v) {
  if (typeof v === 'boolean') return v;
  if (isErr(v)) return v;
  if (v === null) return false;
  if (typeof v === 'number') return v !== 0;
  const u = v.toUpperCase();
  return u === 'TRUE' ? true : u === 'FALSE' ? false : VE;
}
const rank = (v) => (typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2);
function cmpVal(a, b) {
  if (a === null || b === null) {
    if (a === null && b === null) return 0;
    if (a === null) a = typeof b === 'number' ? 0 : typeof b === 'string' ? '' : false;
    else b = typeof a === 'number' ? 0 : typeof a === 'string' ? '' : false;
  }
  const ra = rank(a), rb = rank(b);
  if (ra !== rb) return ra < rb ? -1 : 1;
  if (ra === 1) { const x = a.toLowerCase(), y = b.toLowerCase(); return x < y ? -1 : x > y ? 1 : 0; }
  const x = Number(a), y = Number(b);
  return x < y ? -1 : x > y ? 1 : 0;
}
function days(y, m, d) {
  const yy = m <= 2 ? y - 1 : y, era = Math.floor(yy / 400), yoe = yy - era * 400, mp = m > 2 ? m - 3 : m + 9;
  return era * 146097 + yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + Math.floor((153 * mp + 2) / 5) + d - 1 - 719468;
}
function civil(z) {
  const zz = z + 719468, era = Math.floor(zz / 146097), doe = zz - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100)), mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1, m = mp < 10 ? mp + 3 : mp - 9;
  return [yoe + era * 400 + (m <= 2 ? 1 : 0), m, d];
}
const EPOCH = days(1899, 12, 30);

function run(text) {
  const grid = new Map(), formulas = [], deps = new Map();
  for (const line of text.split('\n')) {
    if (!line) continue;
    const tab = line.indexOf('\t'), [c, r] = refCell(line.slice(0, tab)), body = line.slice(tab + 1);
    const cell = { f: body[0] === '=' };
    if (cell.f) {
      const [ast, sg, rc] = parse(body.slice(1));
      cell.ast = ast;
      formulas.push([line.slice(0, tab), c, r, sg, rc]);
    } else cell.v = constant(body);
    grid.set(r * 32 + c, cell);
  }
  for (const [, c, r, sg, rc] of formulas) {
    const out = new Set();
    for (const s of sg) { const g = grid.get(s[1] * 32 + s[0]); if (g && g.f) out.add(s[1] * 32 + s[0]); }
    for (const q of rc) for (const [, gc, gr] of formulas) if (gc >= q[1] && gc <= q[3] && gr >= q[2] && gr <= q[4]) out.add(gr * 32 + gc);
    deps.set(r * 32 + c, out);
  }
  const circ = new Set();
  for (const [, c, r] of formulas) {
    const start = r * 32 + c, seen = new Set(), stack = [...deps.get(start)];
    while (stack.length) {
      const k = stack.pop();
      if (k === start) { circ.add(start); break; }
      if (seen.has(k)) continue;
      seen.add(k);
      for (const d of deps.get(k)) stack.push(d);
    }
  }
  const val = (c, r) => {
    const cell = grid.get(r * 32 + c);
    if (!cell) return null;
    if (!cell.f) return cell.v;
    if (circ.has(r * 32 + c)) return ERR('#CIRC!');
    if (cell.v === undefined) { const v = ev(cell.ast); cell.v = v === null ? 0 : v === undefined ? VE : v; }
    return cell.v;
  };
  const rectOf = (n) => n[0] === 'g' ? { c1: n[1], r1: n[2], c2: n[3], r2: n[4] } : n[0] === 'r' ? { c1: n[1], r1: n[2], c2: n[1], r2: n[2] } : null;
  const cellsOf = (q) => {
    const out = [];
    for (let r = q.r1; r <= q.r2; r++) for (let c = q.c1; c <= q.c2; c++) out.push(val(c, r));
    return out;
  };
  const numsOf = (args) => {
    const out = [];
    for (const a of args) {
      const q = rectOf(a);
      if (q) for (const v of cellsOf(q)) { if (isErr(v)) return v; if (typeof v === 'number') out.push(v); }
      else { const v = toNum(ev(a)); if (isErr(v)) return v; out.push(v); }
    }
    return out;
  };
  const agg = (a, f) => { const xs = numsOf(a); return isErr(xs) ? xs : f(xs); };
  const sumOf = (xs) => xs.reduce((s, x) => s + x, 0);
  const lookup = (v, list, t) => {
    let f = -1;
    for (let k = 0; k < list.length; k++) {
      const x = list[k];
      if (x === null || isErr(x) || rank(x) !== rank(v)) continue;
      const o = cmpVal(x, v);
      if (t === 0) { if (o === 0) return k; }
      else if (t === 1 ? o <= 0 : o >= 0) f = k;
      else break;
    }
    return f;
  };
  function ev(n) {
    switch (n[0]) {
      case 'l': return n[1];
      case 'r': return val(n[1], n[2]);
      case 'g': return VE;
      case 'w': return ERR('#NAME?');
      case 's': {
        const v = ev(n[2]);
        if (n[1] === '+') return v;
        const x = toNum(v);
        return isErr(x) ? x : x === 0 ? 0 : -x;
      }
      case 'p': { const x = toNum(ev(n[1])); return isErr(x) ? x : x / 100; }
      case 'f': return Object.hasOwn(FN, n[1]) ? FN[n[1]](n[2]) : ERR('#NAME?');
      case 'b': return binOp(n[1], ev(n[2]), ev(n[3]));
    }
  }
  function binOp(op, a, b) {
    if (op === '&') {
      const s = toText(a);
      if (isErr(s)) return s;
      const t = toText(b);
      return isErr(t) ? t : s + t;
    }
    if (op === '=' || op === '<>' || op === '<' || op === '>' || op === '<=' || op === '>=') {
      if (isErr(a)) return a;
      if (isErr(b)) return b;
      const o = cmpVal(a, b);
      return op === '=' ? o === 0 : op === '<>' ? o !== 0 : op === '<' ? o < 0 : op === '>' ? o > 0 : op === '<=' ? o <= 0 : o >= 0;
    }
    const x = toNum(a);
    if (isErr(x)) return x;
    const y = toNum(b);
    if (isErr(y)) return y;
    switch (op) {
      case '+': return fin(x + y);
      case '-': return fin(x - y);
      case '*': return fin(x * y);
      case '/': return y === 0 ? ERR('#DIV/0!') : fin(x / y);
      case '^': {
        if (x === 0 && y === 0) return NU;
        if (x === 0 && y < 0) return ERR('#DIV/0!');
        const p = Math.pow(x, y);
        return Number.isNaN(p) ? NU : fin(p);
      }
    }
  }
  const side = (args, left) => {
    if (args.length < 1 || args.length > 2) return VE;
    const t = toText(ev(args[0]));
    if (isErr(t)) return t;
    const n = args.length === 2 ? whole(toNum(ev(args[1]))) : 1;
    if (isErr(n)) return n;
    if (n < 0) return VE;
    return left ? t.slice(0, n) : n === 0 ? '' : t.slice(-n);
  };
  const part = (args, k) => {
    if (args.length !== 1) return VE;
    let n = toNum(ev(args[0]));
    if (isErr(n)) return n;
    n = Math.floor(n);
    return n < 61 || n > 2958465 ? NU : civil(n + EPOCH)[k];
  };
  const FN = {
    SUM: (a) => agg(a, (xs) => fin(sumOf(xs))),
    AVERAGE: (a) => agg(a, (xs) => !xs.length ? ERR('#DIV/0!') : fin(sumOf(xs) / xs.length)),
    MIN: (a) => agg(a, (xs) => xs.length ? Math.min(...xs) : 0),
    MAX: (a) => agg(a, (xs) => xs.length ? Math.max(...xs) : 0),
    COUNT: (a) => {
      let n = 0;
      for (const x of a) {
        const q = rectOf(x);
        if (q) { for (const v of cellsOf(q)) if (typeof v === 'number') n++; }
        else { const v = ev(x); if (typeof v === 'number') n++; else if (typeof v === 'boolean' || (typeof v === 'string' && !isErr(toNum(v)))) n++; }
      }
      return n;
    },
    IF: (a) => {
      if (a.length < 2 || a.length > 3) return VE;
      const c = toBool(ev(a[0]));
      return isErr(c) ? c : c ? ev(a[1]) : a.length === 3 ? ev(a[2]) : false;
    },
    VLOOKUP: (a) => {
      if (a.length < 3 || a.length > 4) return VE;
      const v = ev(a[0]);
      if (isErr(v)) return v;
      if (v === null) return NA;
      const q = rectOf(a[1]);
      if (!q) return VE;
      const col = whole(toNum(ev(a[2])));
      if (isErr(col)) return col;
      const ap = a.length === 4 ? toBool(ev(a[3])) : true;
      if (isErr(ap)) return ap;
      if (col < 1) return VE;
      if (col > q.c2 - q.c1 + 1) return ERR('#REF!');
      const k = lookup(v, cellsOf({ c1: q.c1, r1: q.r1, c2: q.c1, r2: q.r2 }), ap ? 1 : 0);
      return k < 0 ? NA : val(q.c1 + col - 1, q.r1 + k);
    },
    INDEX: (a) => {
      if (a.length < 2 || a.length > 3) return VE;
      const q = rectOf(a[0]);
      if (!q) return VE;
      let row = whole(toNum(ev(a[1])));
      if (isErr(row)) return row;
      let col = 1;
      if (a.length === 3) { col = whole(toNum(ev(a[2]))); if (isErr(col)) return col; }
      else if (q.r1 === q.r2 && q.c2 > q.c1) { col = row; row = 1; }
      if (row < 1 || col < 1) return VE;
      if (row > q.r2 - q.r1 + 1 || col > q.c2 - q.c1 + 1) return ERR('#REF!');
      return val(q.c1 + col - 1, q.r1 + row - 1);
    },
    MATCH: (a) => {
      if (a.length < 2 || a.length > 3) return VE;
      const v = ev(a[0]);
      if (isErr(v)) return v;
      if (v === null) return NA;
      const q = rectOf(a[1]);
      if (!q) return VE;
      let t = 1;
      if (a.length === 3) { t = whole(toNum(ev(a[2]))); if (isErr(t)) return t; t = Math.sign(t); }
      if (q.r1 !== q.r2 && q.c1 !== q.c2) return NA;
      const k = lookup(v, cellsOf(q), t);
      return k < 0 ? NA : k + 1;
    },
    CONCAT: (a) => {
      let s = '';
      for (const x of a) {
        const q = rectOf(x);
        for (const v of q ? cellsOf(q) : [ev(x)]) { const t = toText(v); if (isErr(t)) return t; s += t; }
      }
      return s;
    },
    LEFT: (a) => side(a, true),
    RIGHT: (a) => side(a, false),
    LEN: (a) => { if (a.length !== 1) return VE; const t = toText(ev(a[0])); return isErr(t) ? t : t.length; },
    DATE: (a) => {
      if (a.length !== 3) return VE;
      const p = [];
      for (const x of a) { const w = whole(toNum(ev(x))); if (isErr(w)) return w; p.push(w); }
      if (p[0] < 1900 || p[0] > 9999) return NU;
      const mo = p[0] * 12 + (p[1] - 1), yy = Math.floor(mo / 12);
      const s = days(yy, mo - yy * 12 + 1, 1) + (p[2] - 1) - EPOCH;
      return s < 61 || s > 2958465 ? NU : s;
    },
    YEAR: (a) => part(a, 0),
    MONTH: (a) => part(a, 1),
    DAY: (a) => part(a, 2),
  };
  return formulas.map(([ref, c, r]) => ref + '\t' + fmt(val(c, r)) + '\n').join('');
}
const fmt = (v) => isErr(v) ? v.e : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : typeof v === 'string' ? JSON.stringify(v) : v === null ? '0' : String(v === 0 ? 0 : v);
for (const id of readdirSync(IN).sort()) {
  mkdirSync(join(OUT, id), { recursive: true });
  writeFileSync(join(OUT, id, 'values.txt'), run(readFileSync(join(IN, id, 'workbook.txt'), 'utf8')));
}
