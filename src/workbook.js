// Team dashboards: people with roles, tabs of blocks (sections nest), sheets from CSV/XLSX
// with Excel-style formulas, and the access rules that decide what each email sees and edits.
// Pure, so "Preview as", publishing and the live viewer all share the same decisions.
import Papa from 'papaparse';
import FormulaParser from 'fast-formula-parser';
import { uid, numeric, boardBytes } from './model.js';
import { emailKey, emailList } from './collaboration.js';
import { EXTRA_FUNCTIONS } from './formulaExtras.js';

export const isWorkbook = board => board?.kind === 'workbook';
export const EVERYONE = 'everyone';
export const FORMATS = { auto: 'Automatic', text: 'Text', number: 'Number', currency: 'Currency', percent: 'Percent', date: 'Date', datetime: 'Date and time' };
export const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD'];
export const RULE_OPS = { '>': 'greater than', '<': 'less than', '>=': 'at least', '<=': 'at most', '=': 'equals', '!=': 'not equal to', contains: 'contains', empty: 'is empty' };
export const RULE_COLORS = ['green', 'amber', 'red', 'blue', 'grey'];
export const METRICS = { count: 'Count rows', sum: 'Sum', average: 'Average', min: 'Minimum', max: 'Maximum', distinct: 'Distinct values' };
export const CHARTS = { card: 'Number card', gauge: 'Gauge', bar: 'Bar chart', pie: 'Pie chart', table: 'Summary table' };
export const CELL_DISPLAYS = { text: 'Value', bar: 'Value with bar', pill: 'Pill coloured by rules' };
export const PERIODS = { all: 'All time', today: 'Today', '7d': 'Last 7 days', '30d': 'Last 30 days', month: 'This month', custom: 'Custom dates' };
export const WIDTHS = { full: 'Full width', half: 'Half', third: 'One third' };
export const SYSTEM_COLUMNS = [
  { id: '__by', name: 'Added by', format: { type: 'text' }, rules: [], system: true },
  { id: '__on', name: 'Added on', format: { type: 'datetime' }, rules: [], system: true },
];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LIMIT = 800000;
const looksEmail = v => EMAIL.test(emailKey(v));

// ---------- Blocks ----------
const base = (type, patch) => ({ id: uid(), type, width: 'full', readRoles: [EVERYONE], style: {}, ...patch });
// Every block can be styled; empty values fall back to the theme.
export const STYLE_FIELDS = { background: 'Background', color: 'Text colour', borderColor: 'Border colour', accent: 'Chart and highlight colour' };
export function blockStyle(style = {}) {
  const css = {}, n = v => (v === '' || v == null ? null : Number(v));
  if (style.background) css.background = style.background;
  if (style.color) css.color = style.color;
  if (style.borderColor) css.borderColor = style.borderColor;
  if (n(style.borderWidth) !== null) { css.borderWidth = n(style.borderWidth); css.borderStyle = 'solid'; }
  if (n(style.radius) !== null) css.borderRadius = n(style.radius);
  if (n(style.padding) !== null) css.padding = n(style.padding);
  if (n(style.fontSize) !== null) css.fontSize = n(style.fontSize);
  if (style.align) css.textAlign = style.align;
  if (style.shadow === 'none') css.boxShadow = 'none';
  if (style.shadow === 'lifted') css.boxShadow = 'var(--shadow-lift)';
  if (style.accent) css['--block-accent'] = style.accent;
  return css;
}
export const textBlock = (html = '<p>Write something for your team</p>') => base('text', { html });
export const imageBlock = () => base('image', { src: '', alt: '', width: 'half' });
export const sectionBlock = () => base('section', { title: 'New section', children: [] });
export const tableBlock = sheet => base('table', { title: sheet?.name || 'Table', sheetId: sheet?.id || '', columnIds: [], writeRoles: [] });
export const reportBlock = (sheet, patch = {}) => base('report', { title: 'New report', sheetId: sheet?.id || '', chart: 'card', metric: 'count', columnId: '', groupById: '', scope: 'mine', period: { range: 'all' }, width: 'third', ...patch });
export const activityBlock = sheet => reportBlock(sheet, { title: 'Rows added per person', chart: 'bar', groupById: '__by', period: { range: 'month' }, width: 'half' });
export const newTab = name => ({ id: uid(), name, blocks: [] });

export function blankWorkbook(name = 'Untitled dashboard', people = []) {
  return { kind: 'workbook', version: 2, name, blocks: [], people, sheets: [], tabs: [{ ...newTab('Overview'), blocks: [textBlock('<h2>Team dashboard</h2><p>Upload data under Data, then add tables and reports here.</p>')] }] };
}
// v1 dashboards had one page and one tab per sheet; keep their content and order.
export function upgradeWorkbook(wb) {
  if (wb.version === 2) return { ...wb, sheets: wb.sheets.map(s => ({ ...s, rows: s.rows || [], meta: s.meta || (s.rows || []).map(() => ({ id: null })) })) };
  const sheets = wb.sheets.map(s => ({ id: s.id, name: s.name, columns: s.columns, rows: s.rows || [], meta: (s.rows || []).map(() => ({ id: null })), access: { identityColumnId: s.access?.identityColumnId || '', managerColumnId: s.access?.managerColumnId || '' } }));
  const page = (wb.page || []).map(b => ({ ...b, readRoles: [EVERYONE], width: b.type === 'report' ? 'third' : 'full', ...(b.type === 'report' ? { period: { range: 'all' } } : {}) }));
  return { kind: 'workbook', version: 2, name: wb.name, blocks: [], people: [], sheets, tabs: [{ ...newTab('Overview'), blocks: page }, ...sheets.map(s => ({ ...newTab(s.name), blocks: [tableBlock(s)] }))] };
}
// What is stored in the project document: rows live in their own Firestore records.
export const layoutOnly = wb => ({ ...wb, sheets: wb.sheets.map(({ rows, meta, ...s }) => s) });

// ---------- Block tree ----------
export function walk(blocks, fn, parents = []) {
  for (const b of blocks) { fn(b, parents); if (b.children) walk(b.children, fn, [...parents, b]); }
}
export function allBlocks(wb) {
  const out = [];
  for (const t of wb.tabs) walk(t.blocks, (b, parents) => out.push({ block: b, parents, tab: t }));
  return out;
}
const mapTree = (blocks, fn) => blocks.flatMap(b => { const r = fn(b); return r === null ? [] : [r.children ? { ...r, children: mapTree(r.children, fn) } : r]; });
export const updateBlock = (wb, id, patch) => ({ ...wb, tabs: wb.tabs.map(t => ({ ...t, blocks: mapTree(t.blocks, b => (b.id === id ? { ...b, ...patch } : b)) })) });
export const removeBlock = (wb, id) => ({ ...wb, tabs: wb.tabs.map(t => ({ ...t, blocks: mapTree(t.blocks, b => (b.id === id ? null : b)) })) });
export const findBlock = (wb, id) => allBlocks(wb).find(x => x.block.id === id);
// Insert into a tab (parentId null) or a section, before `beforeId` or at the end.
export function insertBlock(wb, block, { tabId, parentId = null, beforeId = null }) {
  const place = list => { const i = beforeId ? list.findIndex(b => b.id === beforeId) : -1; return i < 0 ? [...list, block] : [...list.slice(0, i), block, ...list.slice(i)]; };
  return { ...wb, tabs: wb.tabs.map(t => (t.id !== tabId ? t : { ...t, blocks: parentId ? mapTree(t.blocks, b => (b.id === parentId ? { ...b, children: place(b.children) } : b)) : place(t.blocks) })) };
}
export function moveBlock(wb, id, target) {
  const found = findBlock(wb, id);
  if (!found || target.beforeId === id || target.parentId === id) return wb;
  if (target.parentId) { let inside = false; walk(found.block.children || [], b => { if (b.id === target.parentId) inside = true; }); if (inside) return wb; }
  return insertBlock(removeBlock(wb, id), found.block, target);
}
export function shiftBlock(wb, id, by) {
  const found = findBlock(wb, id), list = found.parents.length ? found.parents.at(-1).children : found.tab.blocks, i = list.findIndex(b => b.id === id), j = i + by;
  if (j < 0 || j >= list.length) return wb;
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  const setList = blocks => (found.parents.length ? mapTree(blocks, b => (b.id === found.parents.at(-1).id ? { ...b, children: next } : b)) : next);
  return { ...wb, tabs: wb.tabs.map(t => (t.id === found.tab.id ? { ...t, blocks: setList(t.blocks) } : t)) };
}
export function blockLabel(b, wb) {
  if (b.type === 'text') return (b.html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || 'Text';
  if (b.type === 'image') return b.alt || 'Image';
  return b.title || wb?.sheets.find(s => s.id === b.sheetId)?.name || b.type;
}

// ---------- People and roles ----------
export function cleanPeople(list) {
  const seen = new Set();
  return list.map(p => ({ id: p.id || uid(), name: String(p.name || '').trim().slice(0, 100), email: emailKey(p.email), roles: [...new Set((Array.isArray(p.roles) ? p.roles : String(p.roles || '').split(',')).map(r => r.trim()).filter(r => r && r.toLowerCase() !== EVERYONE))].slice(0, 20), admin: !!p.admin }))
    .filter(p => { if (!p.email || seen.has(p.email)) return false; seen.add(p.email); return true; });
}
export function validatePeople(list) {
  const bad = list.find(p => !looksEmail(p.email));
  if (bad) throw Error(`“${bad.email || bad.name || 'A person'}” needs a valid email.`);
  if (list.length > 80) throw Error('Up to 80 people per dashboard.');
  return list;
}
export const peopleFromUpload = upload => {
  const h = upload.header.map(x => String(x).toLowerCase()), col = word => h.findIndex(x => x.includes(word));
  const n = col('name'), e = col('mail'), r = col('role'), a = col('admin');
  if (e < 0) throw Error('The file needs an Email column (and optionally Name, Roles, Admin).');
  return cleanPeople(upload.rows.map(row => ({ name: row[n] ?? '', email: row[e], roles: row[r] ?? '', admin: /^(y|yes|true|1)$/i.test(String(row[a] ?? '').trim()) })));
};
export const allRoles = wb => [...new Set(wb.people.flatMap(p => p.roles))].sort((a, b) => a.localeCompare(b));
export const sharingFromPeople = people => ({ audience: 'emails', viewerEmails: people.filter(p => !p.admin).map(p => p.email), editorEmails: people.filter(p => p.admin).map(p => p.email) });
export function rolesOf(wb, email) {
  const person = wb.people.find(p => p.email === emailKey(email));
  return person ? [EVERYONE, ...person.roles] : [];
}
const hasAny = (list = [], roles = []) => list.some(r => roles.includes(r));
// A block inside a section needs a role allowed by both. Rules check one list, so the lists
// are combined into one: "everyone" defers to the other list, otherwise only shared roles stay.
export function combineRoles(own = [], parent = null) {
  if (!parent) return own;
  if (parent.includes(EVERYONE)) return own;
  if (own.includes(EVERYONE)) return parent;
  return own.filter(r => parent.includes(r));
}
export function effectiveAccess(parents, block) {
  let read = null;
  for (const p of parents) read = combineRoles(p.readRoles, read);
  const myRead = combineRoles(block.readRoles, read);
  return { read: block.type === 'table' ? [...new Set([...myRead, ...combineRoles(block.writeRoles || [], read)])] : myRead, write: block.type === 'table' ? combineRoles(block.writeRoles || [], read) : [] };
}

// ---------- Uploads ----------
const uniqueName = (name, taken) => {
  const b = String(name || 'Sheet').trim().slice(0, 60) || 'Sheet', used = new Set(taken.map(n => n.toLowerCase()));
  let next = b, i = 2;
  while (used.has(next.toLowerCase())) next = `${b} (${i++})`;
  return next;
};
export function colLetter(index) {
  let s = '', n = index + 1;
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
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
const newMeta = by => ({ id: null, by: by?.name || '', byEmail: emailKey(by?.email), at: new Date().toISOString() });
function guessColumn(columns, rows, test) {
  return columns.find((c, i) => test(c.name) && rows.length && rows.filter(r => looksEmail(r[i])).length >= rows.length * 0.6)?.id || '';
}
export function sheetFromUpload(upload, takenNames = [], by = null) {
  const width = Math.max(upload.header.length, ...upload.rows.map(r => r.length), 1);
  const columns = Array.from({ length: width }, (_, i) => ({ id: uid(), name: String(upload.header[i] ?? '').trim() || `Column ${i + 1}`, format: { type: 'auto' }, rules: [] }));
  const rows = upload.rows.map(r => Array.from({ length: width }, (_, i) => String(r[i] ?? '')));
  columns.forEach((column, c) => {
    // A column filled down with one relative formula becomes a calculated column, so it survives re-uploads.
    const cells = rows.map(r => r[c]);
    if (cells.length > 1 && cells.every((v, r) => v.startsWith('=') && v === shiftFormula(cells[0], r))) { column.formula = cells[0]; rows.forEach(r => { r[c] = ''; }); }
  });
  const isManager = name => /manager|lead|head|reporting|supervisor/i.test(name);
  const identity = guessColumn(columns, rows, name => /mail/i.test(name) && !isManager(name));
  const manager = guessColumn(columns, rows, isManager);
  return { id: uid(), name: uniqueName(upload.name, takenNames), columns, rows, meta: rows.map(() => newMeta(by)), access: { identityColumnId: identity, managerColumnId: manager } };
}
export const blankSheet = (name, columnNames, takenNames = []) => sheetFromUpload({ name, header: columnNames, rows: [] }, takenNames);
export function addUploads(wb, uploads, by) {
  const next = { ...wb, sheets: [...wb.sheets] };
  for (const upload of uploads) next.sheets.push(sheetFromUpload(upload, next.sheets.map(s => s.name), by));
  return next;
}
export const layoutTooLarge = wb => boardBytes(layoutOnly(wb)) > LIMIT;
export function refreshSheet(sheet, upload, by) {
  const key = name => String(name ?? '').trim().toLowerCase();
  const columns = sheet.columns.map(c => ({ ...c })), source = columns.map(() => -1), newColumns = [];
  upload.header.forEach((h, j) => {
    const name = String(h ?? '').trim() || `Column ${j + 1}`, i = columns.findIndex((c, k) => key(c.name) === key(name) && source[k] < 0 && !c.formula);
    if (i >= 0) source[i] = j; else { columns.push({ id: uid(), name, format: { type: 'auto' }, rules: [] }); source.push(j); newColumns.push(name); }
  });
  const rows = upload.rows.map(r => columns.map((c, i) => (source[i] >= 0 ? String(r[source[i]] ?? '') : '')));
  const missingColumns = columns.filter((c, i) => source[i] < 0 && !c.formula).map(c => c.name);
  // Rows are matched by their first column to describe the change, and to keep who added them.
  const shared = columns.map((_, i) => i).filter(i => i < sheet.columns.length && source[i] >= 0);
  const firstKey = r => String(r[0] ?? '').trim();
  const before = new Map();
  sheet.rows.forEach((r, i) => { const k = firstKey(r); if (k && !before.has(k)) before.set(k, { sig: JSON.stringify(shared.map(c => r[c] ?? '')), meta: sheet.meta?.[i] }); });
  let added = 0, changed = 0;
  const after = new Set();
  const meta = rows.map(r => {
    const k = firstKey(r), old = before.get(k);
    after.add(k);
    if (!old) { added++; return newMeta(by); }
    if (old.sig !== JSON.stringify(shared.map(c => r[c] ?? ''))) changed++;
    return old.meta || newMeta(by);
  });
  const removed = [...before.keys()].filter(k => !after.has(k)).length;
  return { sheet: { ...sheet, columns, rows, meta }, summary: { before: sheet.rows.length, after: rows.length, added, removed, changed, newColumns, missingColumns } };
}

// ---------- Formulas ----------
// Moves relative row references, like Excel's fill-down: =B2*C2 shifted by 3 becomes =B5*C5.
const REF = /"(?:[^"]|"")*"|'(?:[^']|'')*'!|(?<![A-Za-z0-9_$.])(\$?)([A-Za-z]{1,3})(\$?)(\d+)(?![\w(.!])/g;
export function shiftFormula(formula, rows) {
  if (!rows) return formula;
  return formula.replace(REF, (m, d1, col, d2, row) => (col === undefined || d2 ? m : `${d1}${col}${Number(row) + rows}`));
}
export const isFormula = v => typeof v === 'string' && v.startsWith('=') && v.length > 1;
const literal = raw => {
  const v = String(raw ?? '').trim();
  if (!v) return null;
  if (/^(true|false)$/i.test(v)) return v.toLowerCase() === 'true';
  const n = numeric(v);
  return n !== null && /\d/.test(v) && !/^0\d/.test(v.replace(/^[-+]/, '')) ? (v.endsWith('%') ? n / 100 : n) : v;
};
export const allColumns = sheet => [...sheet.columns, ...SYSTEM_COLUMNS];
export function rawCell(sheet, r, c) {
  const n = sheet.columns.length;
  if (c >= n) { const m = sheet.meta?.[r]; return c === n ? m?.by || '' : m?.at || ''; }
  return sheet.columns[c]?.formula ? shiftFormula(sheet.columns[c].formula, r) : sheet.rows[r]?.[c] ?? '';
}
function plain(v) {
  if (v instanceof FormulaParser.FormulaError || v?._error) return String(v._error || v);
  if (Array.isArray(v)) return plain(v[0]?.[0]);
  if (typeof v === 'number' && !Number.isFinite(v)) return '#NUM!';
  return v ?? '';
}
// Returns {sheetId: rows of computed values}, including Added by / Added on at the end.
// Row 1 of each sheet is its header, data starts at row 2.
export const computeWorkbook = wb => engine(wb).computed;
function engine(wb) {
  const byName = new Map(wb.sheets.map(s => [s.name.toLowerCase(), s])), memo = new Map(), ranges = new Map(), busy = new Set();
  const width = s => s.columns.length + SYSTEM_COLUMNS.length;
  const valueAt = (sheet, row, col) => {
    if (!sheet || col < 1 || col > width(sheet)) return null;
    if (row === 1) return allColumns(sheet)[col - 1].name;
    const r = row - 2, c = col - 1;
    if (r >= sheet.rows.length) return null;
    const raw = rawCell(sheet, r, c);
    if (c >= sheet.columns.length) return raw || null;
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
    functions: EXTRA_FUNCTIONS,
    onCell: ({ sheet, row, col }) => { const v = valueAt(byName.get(String(sheet).toLowerCase()), row, col); return v === '' ? null : v; },
    onRange: ({ sheet, from, to }) => {
      const s = byName.get(String(sheet).toLowerCase()), key = `${sheet}!${from.row}:${from.col}:${to.row}:${to.col}`;
      if (!s) return [[]];
      if (ranges.has(key)) return ranges.get(key);
      const out = [];
      for (let row = from.row; row <= Math.min(to.row, s.rows.length + 1); row++) {
        const line = [];
        for (let col = from.col; col <= Math.min(to.col, width(s)); col++) { const v = valueAt(s, row, col); line.push(v === '' ? null : v); }
        out.push(line);
      }
      ranges.set(key, out);
      return out;
    },
  });
  const computed = Object.fromEntries(wb.sheets.map(s => [s.id, s.rows.map((_, r) => allColumns(s).map((_, c) => valueAt(s, r + 2, c + 1) ?? ''))]));
  const evaluate = formula => {
    if (!wb.sheets.length) return '#REF!';
    try { return plain(parser.parse(formula.replace(/^=/, ''), { sheet: wb.sheets[0].name, row: 1, col: 1 })); } catch (e) { return String(e?._error || '#ERROR!'); }
  };
  return { computed, evaluate };
}
// Text blocks can hold {{=SUM(Sales!E:E) | currency}}; each viewer's numbers come from the rows they can read.
const TOKEN = /\{\{\s*(=[^{}]+?)\s*(?:\|\s*(auto|text|number|currency|percent|date)\s*)?\}\}/g;
const decode = t => t.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const escapeHTML = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export function fillFormulas(html, wb) {
  if (!html || !html.includes('{{')) return html;
  const { evaluate } = engine(wb);
  return html.replace(TOKEN, (_, f, type) => `<span class="wb-live">${escapeHTML(formatCell(evaluate(decode(f)), { type: type || 'auto' }))}</span>`);
}

// ---------- Display ----------
const excelDate = n => new Date(Date.UTC(1899, 11, 30) + n * 864e5);
export function formatCell(value, format = {}) {
  if (value === '' || value == null) return '';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  const type = format.type || 'auto', d = Number.isInteger(format.decimals) ? format.decimals : null;
  const n = typeof value === 'number' ? value : ['auto', 'text', 'datetime'].includes(type) ? null : numeric(value);
  try {
    if (type === 'text') return String(value);
    if (type === 'datetime') { const t = new Date(value); return isNaN(t) ? String(value) : t.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }); }
    if (type === 'date') {
      const date = typeof value === 'number' && value > 0 && value < 2958466 ? excelDate(value) : /^\d{4}-\d{2}-\d{2}/.test(value) ? new Date(String(value).slice(0, 10) + 'T00:00:00Z') : null;
      return date && !isNaN(date) ? date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : String(value);
    }
    if (n === null) return String(value);
    if (type === 'currency') return new Intl.NumberFormat(undefined, { style: 'currency', currency: format.currency || 'INR', minimumFractionDigits: d ?? 0, maximumFractionDigits: d ?? 2 }).format(n);
    if (type === 'percent') return new Intl.NumberFormat(undefined, { style: 'percent', minimumFractionDigits: d ?? 0, maximumFractionDigits: d ?? 1 }).format(typeof value === 'string' && value.trim().endsWith('%') ? n / 100 : n);
    // Automatic works like Excel's General: no thousands separators, up to 4 decimals.
    return new Intl.NumberFormat(undefined, { minimumFractionDigits: d ?? 0, maximumFractionDigits: d ?? (type === 'number' ? 2 : 4), useGrouping: type === 'number' }).format(n);
  } catch { return String(value); }
}
// Returns a colour name; CSS maps it to a token.
export function cellColor(value, rules = []) {
  for (const rule of rules) {
    const a = numeric(value), b = numeric(rule.value), text = String(value ?? '').toLowerCase(), target = String(rule.value ?? '').toLowerCase();
    const both = a !== null && b !== null;
    const hit = rule.op === 'empty' ? text.trim() === ''
      : rule.op === 'contains' ? target !== '' && text.includes(target)
      : rule.op === '=' ? (both ? a === b : text === target)
      : rule.op === '!=' ? (both ? a !== b : text !== target)
      : both && { '>': a > b, '<': a < b, '>=': a >= b, '<=': a <= b }[rule.op];
    if (hit) return rule.color;
  }
  return '';
}

// ---------- Row access ----------
const indexOf = (sheet, id) => sheet.columns.findIndex(c => c.id === id);
export const isPersonal = sheet => indexOf(sheet, sheet.access?.identityColumnId) >= 0;
export function rowOwners(sheet, values) {
  const a = sheet.access || {}, i = indexOf(sheet, a.identityColumnId), m = indexOf(sheet, a.managerColumnId);
  return [...new Set([...(i >= 0 ? emailList(values[i]) : []), ...(m >= 0 ? emailList(values[m]) : [])])].filter(looksEmail);
}
// Who may read a stored row; '*' means everyone who can read the sheet.
export const ownersFor = (sheet, values) => (isPersonal(sheet) ? rowOwners(sheet, values) : ['*']);
export const canSeeRow = (sheet, values, email) => !isPersonal(sheet) || rowOwners(sheet, values).includes(emailKey(email));
export function accessSummary(sheet) {
  if (!isPersonal(sheet)) return { mode: 'everyone', people: 0, orphanRows: 0 };
  const people = new Set();
  let orphanRows = 0;
  sheet.rows.forEach(r => { const o = rowOwners(sheet, r); if (!o.length) orphanRows++; o.forEach(e => people.add(e)); });
  return { mode: 'personal', people: people.size, orphanRows };
}

// ---------- Reports ----------
export function periodRange(period = {}, now = new Date()) {
  const day = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const today = day(now), add = (d, n) => new Date(d.getTime() + n * 864e5);
  switch (period.range) {
    case 'today': return [today, add(today, 1)];
    case '7d': return [add(today, -6), add(today, 1)];
    case '30d': return [add(today, -29), add(today, 1)];
    case 'month': return [new Date(now.getFullYear(), now.getMonth(), 1), new Date(now.getFullYear(), now.getMonth() + 1, 1)];
    case 'custom': return [period.from ? new Date(period.from + 'T00:00:00') : null, period.to ? add(new Date(period.to + 'T00:00:00'), 1) : null];
    default: return [null, null];
  }
}
export function reportResult(block, wb, computed, now = new Date()) {
  const sheet = wb.sheets.find(s => s.id === block.sheetId);
  if (!sheet) return { error: 'Choose a sheet for this report.' };
  const cols = allColumns(sheet), on = cols.length - 1, [from, to] = periodRange(block.period, now);
  const rows = (computed[sheet.id] || []).filter(r => { if (!from && !to) return true; const t = new Date(r[on]); return !isNaN(t) && (!from || t >= from) && (!to || t < to); });
  const c = cols.findIndex(x => x.id === block.columnId), g = cols.findIndex(x => x.id === block.groupById), column = cols[c];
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
  const target = numeric(block.target);
  if (['card', 'gauge'].includes(block.chart) || g < 0) return { value: calc(rows), format, rows: rows.length, target };
  const groups = new Map();
  for (const r of rows) { const k = String(r[g] ?? '').trim() || '(blank)'; groups.set(k, [...(groups.get(k) || []), r]); }
  let list = [...groups].map(([label, items]) => ({ label, value: calc(items) ?? 0 })).sort((a, b) => b.value - a.value);
  if (list.length > 12) { const rest = list.slice(11); list = [...list.slice(0, 11), { label: `Other (${rest.length})`, value: rest.reduce((a, b) => a + b.value, 0) }]; }
  return { groups: list, format, rows: rows.length };
}

// ---------- What one person sees ----------
// Each sheet's policy is what the security rules enforce on its rows.
export function sheetPolicies(wb) {
  const out = Object.fromEntries(wb.sheets.map(s => [s.id, { readRoles: new Set(), writeRoles: new Set(), personal: isPersonal(s), identityIndex: indexOf(s, s.access?.identityColumnId), managerIndex: indexOf(s, s.access?.managerColumnId) }]));
  for (const { block, parents } of allBlocks(wb)) {
    const p = out[block.sheetId];
    if (!p || !['table', 'report'].includes(block.type) || (block.type === 'report' && block.scope === 'team')) continue;
    const access = effectiveAccess(parents, block);
    access.read.forEach(r => p.readRoles.add(r));
    access.write.forEach(r => p.writeRoles.add(r));
  }
  return Object.fromEntries(Object.entries(out).map(([id, p]) => [id, { ...p, readRoles: [...p.readRoles].sort(), writeRoles: [...p.writeRoles].sort() }]));
}
// full: owner and admins see and edit everything. Whole-team reports are worked out here,
// over every row, so people see the total without receiving the rows.
export function recipientLayout(wb, email, { full = false, computed = computeWorkbook(wb), now = new Date() } = {}) {
  const roles = rolesOf(wb, email), policies = sheetPolicies(wb);
  const keep = (blocks, parents) => blocks.flatMap(b => {
    const access = effectiveAccess(parents, b);
    if (!full && !hasAny(access.read, roles)) return [];
    const out = { ...b };
    if (b.children) out.children = keep(b.children, [...parents, b]);
    if (b.type === 'table') out.canWrite = full || hasAny(access.write, roles);
    if (b.type === 'report' && b.scope === 'team') out.teamResult = reportResult(b, wb, computed, now);
    return [out];
  });
  const tabs = wb.tabs.map(t => ({ id: t.id, name: t.name, blocks: keep(t.blocks, []) })).filter(t => t.blocks.length);
  const sheets = wb.sheets.filter(s => full || hasAny(policies[s.id].readRoles, roles)).map(s => ({ id: s.id, name: s.name, columns: s.columns, access: s.access }));
  return { kind: 'workbook', version: 2, name: wb.name, viewer: emailKey(email), full, blocks: [], tabs, sheets };
}
// Rows a person would receive from Firestore, used by "Preview as".
export function previewRows(wb, layout) {
  return Object.fromEntries(layout.sheets.map(meta => {
    const s = wb.sheets.find(x => x.id === meta.id);
    return [s.id, s.rows.map((values, pos) => ({ id: s.meta[pos]?.id || `new-${pos}`, values, pos, by: s.meta[pos]?.by || '', at: s.meta[pos]?.at || '' })).filter(r => layout.full || canSeeRow(s, r.values, layout.viewer))];
  }));
}
// Turns a layout plus the rows a person can read into sheets ready to compute.
export function assembleSheets(layout, rowsBySheet) {
  return layout.sheets.map(s => {
    const list = [...(rowsBySheet[s.id] || [])].sort((a, b) => a.pos - b.pos || String(a.id).localeCompare(String(b.id)));
    // Cell formulas were written at their original row; shift them to where this person sees the row.
    return { ...s, rows: list.map((r, d) => s.columns.map((_, i) => { const v = String(r.values[i] ?? ''); return isFormula(v) ? shiftFormula(v, d - r.pos) : v; })), meta: list.map(r => ({ id: r.id, by: r.by, byEmail: r.byEmail, at: r.at, pos: r.pos, raw: r.values })) };
  });
}

// ---------- Export ----------
export function sheetCSV(columns, rows) {
  const quote = v => '"' + String(v ?? '').replaceAll('"', '""') + '"';
  return '﻿' + [columns.map(c => c.name), ...rows].map(r => r.map(quote).join(',')).join('\r\n');
}
export function downloadText(name, text, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type })), a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
