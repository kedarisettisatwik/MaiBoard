// Team dashboard workbooks: sheets from CSV/XLSX, Excel-style formulas, and per-email views.
// Everything here is pure so publishing and "Preview as…" share exactly the same rules.
import Papa from 'papaparse';
import FormulaParser from 'fast-formula-parser';
import { uid, numeric, boardBytes } from './model.js';
import { emailKey, emailList } from './collaboration.js';

export const isWorkbook = board => board?.kind === 'workbook';
export const FORMATS = { auto: 'Automatic', text: 'Text', number: 'Number', currency: 'Currency', percent: 'Percent', date: 'Date' };
export const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD'];
export const RULE_OPS = { '>': 'greater than', '<': 'less than', '>=': 'at least', '<=': 'at most', '=': 'equals', '!=': 'not equal to', contains: 'contains', empty: 'is empty' };
export const RULE_COLORS = { green: '#dcfce7', amber: '#fef3c7', red: '#fee2e2', blue: '#dbeafe', grey: '#f1f5f9' };
export const METRICS = { count: 'Count rows', sum: 'Sum', average: 'Average', min: 'Minimum', max: 'Maximum', distinct: 'Distinct values' };
export const CHARTS = { card: 'Number card', bar: 'Bar chart', pie: 'Pie chart', table: 'Summary table' };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LIMIT = 800000;

export function blankWorkbook(name = 'Untitled dashboard') {
  return { kind: 'workbook', version: 1, name, blocks: [], sheets: [], page: [textBlock('<h2>Team dashboard</h2><p>Upload CSV or Excel files to add sheets. Choose an identity column so each person sees only their own rows.</p>')] };
}
export const textBlock = (html = '<p>Write something for your team…</p>') => ({ id: uid(), type: 'text', html });
export const reportBlock = sheet => ({ id: uid(), type: 'report', title: 'New report', sheetId: sheet?.id || '', chart: 'card', metric: 'count', columnId: '', groupById: '', scope: 'mine' });

export function colLetter(index) {
  let s = '', n = index + 1;
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
const uniqueName = (name, taken) => {
  const base = String(name || 'Sheet').trim().slice(0, 60) || 'Sheet', used = new Set(taken.map(n => n.toLowerCase()));
  let next = base, i = 2;
  while (used.has(next.toLowerCase())) next = `${base} (${i++})`;
  return next;
};

// ---------- Reading uploads ----------
export function readCSV(name, text) {
  const result = Papa.parse(String(text).replace(/^﻿/, ''), { skipEmptyLines: 'greedy' });
  if (!result.data.length) throw Error(`“${name}” is empty.`);
  const [header, ...rows] = result.data;
  return { name, header, rows };
}
const cellText = value => {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if (value.richText) return value.richText.map(p => p.text).join('');
    if (value.text != null) return String(value.text?.richText ? value.text.richText.map(p => p.text).join('') : value.text);
    if (value.error) return value.error;
    if ('result' in value) return cellText(value.result);
    return '';
  }
  return String(value);
};
export async function readXLSX(buffer) {
  const ExcelJS = (await import('exceljs')).default;
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(buffer);
  return book.worksheets.filter(ws => ws.state === 'visible' && ws.actualRowCount).map(ws => {
    const grid = [];
    // Row positions are kept (blank rows included) so imported formulas still point at the right cells.
    ws.eachRow({ includeEmpty: true }, (row, r) => {
      const out = [];
      row.eachCell({ includeEmpty: true }, (cell, c) => { out[c - 1] = cell.formula ? '=' + cell.formula : cellText(cell.value); });
      grid[r - 1] = out;
    });
    const rows = Array.from(grid, r => Array.from(r || [], v => v ?? ''));
    return { name: ws.name, header: rows[0] || [], rows: rows.slice(1) };
  });
}
export async function readUpload(file) {
  const buffer = await file.arrayBuffer(), name = file.name.replace(/\.(csv|tsv|txt|xlsx)$/i, '');
  if (/\.xlsx$/i.test(file.name)) return readXLSX(buffer);
  if (/\.xls$/i.test(file.name)) throw Error(`“${file.name}” is an old .xls file. Save it as .xlsx or CSV first.`);
  return [readCSV(name, new TextDecoder().decode(buffer))];
}

// ---------- Sheets ----------
const looksEmail = v => EMAIL.test(emailKey(v));
function guessColumn(columns, rows, test) {
  return columns.find((c, i) => test(c.name) && rows.length && rows.filter(r => looksEmail(r[i])).length >= rows.length * 0.6)?.id || '';
}
export function sheetFromUpload(upload, takenNames = []) {
  const width = Math.max(upload.header.length, ...upload.rows.map(r => r.length), 1);
  const columns = Array.from({ length: width }, (_, i) => ({ id: uid(), name: String(upload.header[i] ?? '').trim() || `Column ${i + 1}`, format: { type: 'auto' }, rules: [] }));
  const rows = upload.rows.map(r => Array.from({ length: width }, (_, i) => String(r[i] ?? '')));
  columns.forEach((column, c) => {
    // A column filled down with the same relative formula becomes a calculated column, so it survives re-uploads.
    const cells = rows.map(r => r[c]);
    if (cells.length > 1 && cells.every((v, r) => v.startsWith('=') && v === shiftFormula(cells[0], r))) { column.formula = cells[0]; rows.forEach(r => { r[c] = ''; }); }
  });
  const isManager = name => /manager|lead|head|reporting|supervisor/i.test(name);
  const identity = guessColumn(columns, rows, name => /mail/i.test(name) && !isManager(name));
  const manager = guessColumn(columns, rows, isManager);
  return { id: uid(), name: uniqueName(upload.name, takenNames), columns, rows, access: { identityColumnId: identity, managerColumnId: manager, hiddenColumnIds: [], hideSheet: false }, source: { updatedAt: new Date().toISOString(), rows: rows.length } };
}
export function addUploads(workbook, uploads) {
  const next = structuredClone(workbook);
  for (const upload of uploads) next.sheets.push(sheetFromUpload(upload, next.sheets.map(s => s.name)));
  if (boardBytes(next) > LIMIT) throw Error('These files make the dashboard larger than 800 KB. Upload fewer rows or remove a sheet.');
  return next;
}
export function refreshSheet(sheet, upload) {
  const key = name => String(name ?? '').trim().toLowerCase();
  const columns = sheet.columns.map(c => ({ ...c })), source = columns.map(() => -1), newColumns = [];
  upload.header.forEach((h, j) => {
    const name = String(h ?? '').trim() || `Column ${j + 1}`, i = columns.findIndex((c, k) => key(c.name) === key(name) && source[k] < 0 && !c.formula);
    if (i >= 0) source[i] = j; else { columns.push({ id: uid(), name, format: { type: 'auto' }, rules: [] }); source.push(j); newColumns.push(name); }
  });
  const rows = upload.rows.map(r => columns.map((c, i) => (source[i] >= 0 ? String(r[source[i]] ?? '') : '')));
  const missingColumns = columns.filter((c, i) => source[i] < 0 && !c.formula).map(c => c.name);
  // Rows are matched by their first column to describe the change, like a manager would eyeball it.
  const keyed = (list, cols) => { const m = new Map(); list.forEach(r => { const k = String(r[0] ?? '').trim(); if (k && !m.has(k)) m.set(k, JSON.stringify(cols.map(i => r[i] ?? ''))); }); return m; };
  const shared = columns.map((_, i) => i).filter(i => i < sheet.columns.length && source[i] >= 0);
  const before = keyed(sheet.rows, shared), after = keyed(rows, shared);
  let added = 0, removed = 0, changed = 0;
  for (const [k, v] of after) if (!before.has(k)) added++; else if (before.get(k) !== v) changed++;
  for (const k of before.keys()) if (!after.has(k)) removed++;
  return { sheet: { ...sheet, columns, rows, source: { updatedAt: new Date().toISOString(), rows: rows.length } }, summary: { before: sheet.rows.length, after: rows.length, added, removed, changed, newColumns, missingColumns } };
}

// ---------- Formulas ----------
// Moves relative row references, like Excel's fill-down: =B2*C2 shifted by 3 becomes =B5*C5.
const REF = /"(?:[^"]|"")*"|'(?:[^']|'')*'!|(?<![A-Za-z0-9_$.])(\$?)([A-Za-z]{1,3})(\$?)(\d+)(?![\w(.!])/g;
export function shiftFormula(formula, rows) {
  if (!rows) return formula;
  return formula.replace(REF, (m, d1, col, d2, row) => (col === undefined || d2 ? m : `${d1}${col}${Number(row) + rows}`));
}
const literal = raw => {
  const v = String(raw ?? '').trim();
  if (!v) return null;
  if (/^(true|false)$/i.test(v)) return v.toLowerCase() === 'true';
  const n = numeric(v);
  return n !== null && /\d/.test(v) && !/^0\d/.test(v.replace(/^[-+]/, '')) ? (v.endsWith('%') ? n / 100 : n) : v;
};
export const rawCell = (sheet, r, c) => (sheet.columns[c]?.formula ? shiftFormula(sheet.columns[c].formula, r) : sheet.rows[r]?.[c] ?? '');
const isFormula = v => typeof v === 'string' && v.startsWith('=') && v.length > 1;
function plain(v) {
  if (v instanceof FormulaParser.FormulaError || v?._error) return String(v._error || v);
  if (Array.isArray(v)) return plain(v[0]?.[0]);
  if (typeof v === 'number' && !Number.isFinite(v)) return '#NUM!';
  return v ?? '';
}
// Returns {sheetId: rows of computed values}. Row 1 of each sheet is its header, data starts at row 2.
export function computeWorkbook(workbook) {
  const byName = new Map(workbook.sheets.map(s => [s.name.toLowerCase(), s])), memo = new Map(), ranges = new Map(), busy = new Set();
  const valueAt = (sheet, row, col) => {
    if (!sheet || col < 1 || col > sheet.columns.length) return null;
    if (row === 1) return sheet.columns[col - 1].name;
    const r = row - 2, c = col - 1, raw = rawCell(sheet, r, c);
    if (r >= sheet.rows.length) return null;
    if (!isFormula(raw)) return literal(raw);
    const key = `${sheet.id}:${r}:${c}`;
    if (memo.has(key)) return memo.get(key);
    if (busy.has(key)) return '#CYCLE!';
    busy.add(key);
    let value;
    try { value = plain(parser.parse(raw.slice(1), { sheet: sheet.name, row, col })); } catch (e) { value = String(e?._error || '#ERROR!'); }
    busy.delete(key);
    memo.set(key, value);
    return value;
  };
  const parser = new FormulaParser({
    onCell: ({ sheet, row, col }) => { const v = valueAt(byName.get(String(sheet).toLowerCase()), row, col); return v === '' ? null : v; },
    onRange: ({ sheet, from, to }) => {
      const s = byName.get(String(sheet).toLowerCase()), key = `${sheet}!${from.row}:${from.col}:${to.row}:${to.col}`;
      if (!s) return [[]];
      if (ranges.has(key)) return ranges.get(key);
      const out = [];
      for (let row = from.row; row <= Math.min(to.row, s.rows.length + 1); row++) {
        const line = [];
        for (let col = from.col; col <= Math.min(to.col, s.columns.length); col++) { const v = valueAt(s, row, col); line.push(v === '' ? null : v); }
        out.push(line);
      }
      ranges.set(key, out);
      return out;
    },
  });
  return Object.fromEntries(workbook.sheets.map(s => [s.id, s.rows.map((_, r) => s.columns.map((_, c) => { const v = valueAt(s, r + 2, c + 1); return v ?? ''; }))]));
}

// ---------- Display ----------
const excelDate = n => new Date(Date.UTC(1899, 11, 30) + n * 864e5);
export function formatCell(value, format = {}) {
  if (value === '' || value == null) return '';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  const type = format.type || 'auto', d = Number.isInteger(format.decimals) ? format.decimals : null;
  const n = typeof value === 'number' ? value : type === 'auto' || type === 'text' ? null : numeric(value);
  try {
    if (type === 'text') return String(value);
    if (type === 'date') {
      const date = typeof value === 'number' && value > 0 && value < 2958466 ? excelDate(value) : /^\d{4}-\d{2}-\d{2}/.test(value) ? new Date(String(value).slice(0, 10) + 'T00:00:00Z') : null;
      return date && !isNaN(date) ? date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : String(value);
    }
    if (n === null) return String(value);
    if (type === 'currency') return new Intl.NumberFormat(undefined, { style: 'currency', currency: format.currency || 'INR', minimumFractionDigits: d ?? 0, maximumFractionDigits: d ?? 2 }).format(n);
    if (type === 'percent') return new Intl.NumberFormat(undefined, { style: 'percent', minimumFractionDigits: d ?? 0, maximumFractionDigits: d ?? 1 }).format(typeof value === 'string' && value.trim().endsWith('%') ? n / 100 : n);
    return new Intl.NumberFormat(undefined, { minimumFractionDigits: d ?? 0, maximumFractionDigits: d ?? (type === 'number' ? 2 : 4) }).format(n);
  } catch { return String(value); }
}
export function cellColor(value, rules = []) {
  for (const rule of rules) {
    const a = numeric(value), b = numeric(rule.value), text = String(value ?? '').toLowerCase(), target = String(rule.value ?? '').toLowerCase();
    const both = a !== null && b !== null;
    const hit = rule.op === 'empty' ? text.trim() === ''
      : rule.op === 'contains' ? target !== '' && text.includes(target)
      : rule.op === '=' ? (both ? a === b : text === target)
      : rule.op === '!=' ? (both ? a !== b : text !== target)
      : both && { '>': a > b, '<': a < b, '>=': a >= b, '<=': a <= b }[rule.op];
    if (hit) return RULE_COLORS[rule.color] || rule.color;
  }
  return '';
}

// ---------- Access ----------
const indexOf = (sheet, id) => sheet.columns.findIndex(c => c.id === id);
export function rowOwners(sheet, values) {
  const a = sheet.access || {}, i = indexOf(sheet, a.identityColumnId), m = indexOf(sheet, a.managerColumnId);
  return [...(i >= 0 ? emailList(values[i]) : []), ...(m >= 0 ? emailList(values[m]) : [])].filter(looksEmail);
}
export function canSeeRow(sheet, values, email) {
  if (!sheet.access?.identityColumnId || indexOf(sheet, sheet.access.identityColumnId) < 0) return true;
  return rowOwners(sheet, values).includes(emailKey(email));
}
// Everyone named in identity/manager columns: the people a manager most likely wants to invite.
export function peopleInWorkbook(workbook, computed = computeWorkbook(workbook)) {
  const people = new Set();
  for (const s of workbook.sheets) if (s.access?.identityColumnId) computed[s.id].forEach(r => rowOwners(s, r).forEach(e => people.add(e)));
  return [...people].sort();
}
export function accessSummary(sheet, computed) {
  if (!sheet.access?.identityColumnId) return { mode: 'everyone', people: 0, orphanRows: 0 };
  const people = new Set();
  let orphanRows = 0;
  computed.forEach(r => { const owners = rowOwners(sheet, r); if (!owners.length) orphanRows++; owners.forEach(e => people.add(e)); });
  return { mode: 'personal', people: people.size, orphanRows };
}

// ---------- Reports ----------
export function reportResult(block, workbook, computed, rowIndexes) {
  const sheet = workbook.sheets.find(s => s.id === block.sheetId);
  if (!sheet) return { error: 'Choose a sheet for this report.' };
  const rows = (rowIndexes || computed[sheet.id].map((_, i) => i)).map(i => computed[sheet.id][i]);
  const c = indexOf(sheet, block.columnId), g = indexOf(sheet, block.groupById), column = sheet.columns[c];
  if (block.metric !== 'count' && c < 0) return { error: 'Choose a column to calculate.' };
  const format = ['count', 'distinct'].includes(block.metric) ? { type: 'number', decimals: 0 } : block.metric === 'average' && column?.format?.type === 'auto' ? { type: 'number' } : column?.format || {};
  const calc = list => {
    if (block.metric === 'count') return list.length;
    if (block.metric === 'distinct') return new Set(list.map(r => String(r[c]).trim()).filter(Boolean)).size;
    const nums = list.map(r => (typeof r[c] === 'number' ? r[c] : numeric(r[c]))).filter(n => n !== null);
    if (!nums.length) return null;
    if (block.metric === 'sum') return nums.reduce((a, b) => a + b, 0);
    if (block.metric === 'average') return nums.reduce((a, b) => a + b, 0) / nums.length;
    return Math[block.metric](...nums);
  };
  if (block.chart === 'card' || g < 0) return { value: calc(rows), format, rows: rows.length };
  const groups = new Map();
  for (const r of rows) { const k = String(r[g] ?? '').trim() || '(blank)'; groups.set(k, [...(groups.get(k) || []), r]); }
  let list = [...groups].map(([label, items]) => ({ label, value: calc(items) ?? 0 })).sort((a, b) => b.value - a.value);
  if (list.length > 12) { const rest = list.slice(11); list = [...list.slice(0, 11), { label: `Other (${rest.length})`, value: rest.reduce((a, b) => a + b.value, 0) }]; }
  return { groups: list, format, rows: rows.length };
}

// ---------- What one person sees ----------
// full: owner/editors see every row, column and sheet. Everyone else gets only their rows,
// with hidden columns and hidden sheets removed. "Team" reports publish totals over all rows.
export function recipientView(workbook, email, { full = false, computed = computeWorkbook(workbook) } = {}) {
  const viewer = emailKey(email), visible = new Map();
  for (const s of workbook.sheets) visible.set(s.id, computed[s.id].map((_, i) => i).filter(i => full || canSeeRow(s, computed[s.id][i], viewer)));
  const sheets = workbook.sheets.filter(s => full || !s.access?.hideSheet).map(s => {
    const hidden = new Set(full ? [] : s.access?.hiddenColumnIds || []), keep = s.columns.map((c, i) => [c, i]).filter(([c]) => !hidden.has(c.id));
    return { id: s.id, name: s.name, personal: !!s.access?.identityColumnId, columns: keep.map(([c]) => ({ id: c.id, name: c.name, format: c.format || {}, rules: c.rules || [] })), rows: visible.get(s.id).map(r => keep.map(([, i]) => computed[s.id][r][i])) };
  });
  const page = workbook.page.map(b => (b.type === 'report' ? { ...b, result: reportResult(b, workbook, computed, b.scope === 'team' ? null : visible.get(b.sheetId)) } : b));
  return { kind: 'workbook', version: 1, name: workbook.name, viewer, full, blocks: [], sheets, page };
}
export function sheetCSV(sheet) {
  const quote = v => '"' + String(v ?? '').replaceAll('"', '""') + '"';
  return '﻿' + [sheet.columns.map(c => c.name), ...sheet.rows].map(r => r.map(quote).join(',')).join('\r\n');
}
export function downloadText(name, text, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type })), a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
