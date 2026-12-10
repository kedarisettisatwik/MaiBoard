// Functions fast-formula-parser leaves unimplemented (or lacks) that managers use every day.
// Written on the engine's own argument helpers so they behave like its built-ins.
import FormulaParser from 'fast-formula-parser';

const { FormulaHelpers: H, Types, Criteria, FormulaError } = FormulaParser;
const flat = p => (p == null ? [] : [H.accept(p, null, null, true)].flat(Infinity));
const values = params => params.flatMap(flat);
const nums = params => params.flatMap(p => { const v = flat(p); return p?.isArray || p?.isRangeRef || v.length > 1 ? v.filter(x => typeof x === 'number') : v.map(x => (typeof x === 'number' ? x : Number(x))).filter(Number.isFinite); });
const one = (p, type = null) => H.accept(p, type);
const grid = p => { const v = H.accept(p, Types.ARRAY, undefined, false, true); return Array.isArray(v[0]) ? v : [v]; };
const need = list => { if (!list.length) throw FormulaError.DIV0; return list; };
const sorted = list => [...list].sort((a, b) => a - b);
const blank = v => v == null || v === '';

// Same matching as the engine's COUNTIF: comparisons, wildcards, case-insensitive text.
function matches(value, criteria) {
  const c = Criteria.parse(one(criteria));
  if (c.op === 'wc') return c.match === c.value.test(value ?? '');
  const a = typeof value === 'string' && value.trim() !== '' && !isNaN(value) ? Number(value) : value, b = c.value;
  const cmp = typeof a === 'number' && typeof b === 'number' ? a - b : String(a ?? '').toLowerCase().localeCompare(String(b ?? '').toLowerCase());
  return { '=': cmp === 0, '<>': cmp !== 0, '>': cmp > 0, '<': cmp < 0, '>=': cmp >= 0, '<=': cmp <= 0 }[c.op];
}
// Rows where every (range, criteria) pair matches; ranges are read flat and must line up.
function where(pairs) {
  const ranges = [];
  for (let i = 0; i < pairs.length; i += 2) ranges.push([grid(pairs[i]).flat(), pairs[i + 1]]);
  const size = ranges[0]?.[0].length || 0;
  if (ranges.some(([r]) => r.length !== size)) throw FormulaError.VALUE;
  return Array.from({ length: size }, (_, i) => i).filter(i => ranges.every(([r, c]) => matches(r[i], c)));
}
const pick = (p, rows) => { const v = grid(p).flat(); return rows.map(i => v[i]).filter(x => typeof x === 'number'); };
const percentile = (list, k) => { const s = sorted(need(list)), x = (s.length - 1) * k, lo = Math.floor(x); return s[lo] + (s[Math.ceil(x)] - s[lo]) * (x - lo); };
const variance = (list, sample) => { need(list); if (sample && list.length < 2) throw FormulaError.DIV0; const m = list.reduce((a, b) => a + b, 0) / list.length; return list.reduce((a, b) => a + (b - m) ** 2, 0) / (list.length - (sample ? 1 : 0)); };
const rank = (n, ref, order) => { const v = nums([ref]), x = one(n, Types.NUMBER); if (!v.includes(x)) throw FormulaError.NA; return 1 + v.filter(y => (one(order ?? { value: 0 }, Types.NUMBER) ? y < x : y > x)).length; };
const mode = params => { const counts = new Map(); for (const n of nums(params)) counts.set(n, (counts.get(n) || 0) + 1); let best = null, top = 1; for (const [n, c] of counts) if (c > top) { best = n; top = c; } if (best === null) throw FormulaError.NA; return best; };
const stdev = sample => (...p) => Math.sqrt(variance(nums(p), sample));
const vari = sample => (...p) => variance(nums(p), sample);

export const EXTRA_FUNCTIONS = {
  MIN: (...p) => { const v = nums(p); return v.length ? Math.min(...v) : 0; },
  MAX: (...p) => { const v = nums(p); return v.length ? Math.max(...v) : 0; },
  MEDIAN: (...p) => percentile(nums(p), 0.5),
  LARGE: (r, k) => { const s = sorted(nums([r])).reverse(), i = one(k, Types.NUMBER); if (i < 1 || i > s.length) throw FormulaError.NUM; return s[i - 1]; },
  SMALL: (r, k) => { const s = sorted(nums([r])), i = one(k, Types.NUMBER); if (i < 1 || i > s.length) throw FormulaError.NUM; return s[i - 1]; },
  RANK: rank, 'RANK.EQ': rank,
  PERCENTILE: (r, k) => percentile(nums([r]), one(k, Types.NUMBER)), 'PERCENTILE.INC': (r, k) => percentile(nums([r]), one(k, Types.NUMBER)),
  QUARTILE: (r, q) => percentile(nums([r]), one(q, Types.NUMBER) / 4), 'QUARTILE.INC': (r, q) => percentile(nums([r]), one(q, Types.NUMBER) / 4),
  MODE: (...p) => mode(p), 'MODE.SNGL': (...p) => mode(p),
  STDEV: stdev(true), 'STDEV.S': stdev(true), 'STDEV.P': stdev(false), STDEVP: stdev(false),
  VAR: vari(true), 'VAR.S': vari(true), 'VAR.P': vari(false), VARP: vari(false),
  COUNTA: (...p) => values(p).filter(v => !blank(v)).length,
  COUNTBLANK: r => values([r]).filter(blank).length,
  COUNTIFS: (...p) => where(p).length,
  SUMIFS: (sum, ...p) => pick(sum, where(p)).reduce((a, b) => a + b, 0),
  AVERAGEIFS: (avg, ...p) => { const v = need(pick(avg, where(p))); return v.reduce((a, b) => a + b, 0) / v.length; },
  MAXIFS: (r, ...p) => { const v = pick(r, where(p)); return v.length ? Math.max(...v) : 0; },
  MINIFS: (r, ...p) => { const v = pick(r, where(p)); return v.length ? Math.min(...v) : 0; },
  UPPER: t => String(one(t, Types.STRING)).toUpperCase(),
  VALUE: t => { const v = one(t); if (typeof v === 'number') return v; const n = Number(String(v).replace(/[,\s₹$€£]/g, '').replace(/%$/, '')); if (!Number.isFinite(n) || String(v).trim() === '') throw FormulaError.VALUE; return String(v).trim().endsWith('%') ? n / 100 : n; },
  SUBSTITUTE: (t, from, to, nth) => { const s = String(one(t, Types.STRING)), a = String(one(from, Types.STRING)), b = String(one(to, Types.STRING)); if (!a) return s; if (nth == null) return s.split(a).join(b); let n = one(nth, Types.NUMBER), i = -1; while (n-- > 0) { i = s.indexOf(a, i + 1); if (i < 0) return s; } return s.slice(0, i) + b + s.slice(i + a.length); },
  TEXTJOIN: (sep, skip, ...p) => { const ignore = one(skip, Types.BOOLEAN); return values(p).filter(v => !(ignore && blank(v))).map(v => (typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : v ?? '')).join(one(sep, Types.STRING)); },
  // The engine passes CHOOSE its context first.
  CHOOSE: (context, i, ...p) => { const n = Math.trunc(one(i, Types.NUMBER)); if (n < 1 || n > p.length) throw FormulaError.VALUE; return one(p[n - 1]); },
  // The engine's SEARCH fails on capital letters, and its TRIM keeps inner runs of spaces.
  SEARCH: (find, text, start) => { const f = String(one(find, Types.STRING)), t = String(one(text, Types.STRING)), from = start == null ? 1 : one(start, Types.NUMBER); if (from < 1 || from > t.length + 1) throw FormulaError.VALUE; const re = new RegExp(f.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/~?\*/g, m => (m === '*' ? '.*' : '\\*')).replace(/~?\?/g, m => (m === '?' ? '.' : '\\?')), 'i'), i = t.slice(from - 1).search(re); if (i < 0) throw FormulaError.VALUE; return i + from; },
  TRIM: t => String(one(t, Types.STRING)).replace(/ +/g, ' ').trim(),
  SWITCH: (v, ...p) => { const x = one(v); for (let i = 0; i + 1 < p.length; i += 2) if (String(one(p[i])).toLowerCase() === String(x).toLowerCase()) return one(p[i + 1]); if (p.length % 2) return one(p.at(-1)); throw FormulaError.NA; },
  MATCH: (v, r, type) => {
    const x = one(v), list = grid(r).flat(), t = type == null ? 1 : one(type, Types.NUMBER), same = y => (typeof x === 'number' ? y === x : String(y ?? '').toLowerCase() === String(x).toLowerCase());
    if (t === 0) { const i = list.findIndex(same); if (i < 0) throw FormulaError.NA; return i + 1; }
    let found = -1;
    list.forEach((y, i) => { if (t > 0 ? y <= x : y >= x) found = i; });
    if (found < 0) throw FormulaError.NA;
    return found + 1;
  },
  // XLOOKUP(lookup, lookup_range, return_range, [if_not_found]); exact match only.
  XLOOKUP: (v, look, ret, missing) => { const x = one(v), keys = grid(look).flat(), out = grid(ret).flat(), i = keys.findIndex(y => (typeof x === 'number' ? y === x : String(y ?? '').toLowerCase() === String(x).toLowerCase())); if (i < 0) { if (missing != null) return one(missing); throw FormulaError.NA; } return out[i] ?? ''; },
};
