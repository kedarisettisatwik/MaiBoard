import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {
  readCSV, readXLSX, sheetFromUpload, refreshSheet, shiftFormula, computeWorkbook, formatCell, cellColor, blankWorkbook, upgradeWorkbook,
  reportBlock, activityBlock, tableBlock, sectionBlock, textBlock, cleanPeople, peopleFromUpload, sharingFromPeople, rolesOf, combineRoles,
  sheetPolicies, recipientLayout, previewRows, assembleSheets, ownersFor, fillFormulas, insertBlock, moveBlock, removeBlock, findBlock, shiftBlock,
  periodRange, reportResult, layoutOnly, accessSummary,
} from '../src/workbook.js';
import { workbookTemplates, createWorkbookTemplate } from '../src/workbookTemplates.js';
import { FORMULA_CATEGORIES, FORMULA_GUIDE, GUIDE_SAMPLE } from '../src/formulaList.js';

const csv = `Name,Email,Manager Email,Target,Achieved
Asha,asha@co.com,lead@co.com,100,80
Ravi,ravi@co.com,lead@co.com,200,250
Meena,meena@co.com,other@co.com,150,150
Total,,,=SUM(D2:D4),=SUM(E2:E4)`;
const people = cleanPeople([
  { name: 'Asha', email: 'ASHA@co.com', roles: 'Sales' }, { name: 'Ravi', email: 'ravi@co.com', roles: 'Sales, North' },
  { name: 'Lead', email: 'lead@co.com', roles: 'Sales, Lead' }, { name: 'HR', email: 'hr@co.com', roles: 'HR' }, { name: 'Boss', email: 'boss@co.com', roles: '', admin: true },
]);
function book() {
  const wb = blankWorkbook('T', people), s = sheetFromUpload(readCSV('Sales', csv), [], { name: 'Owner', email: 'boss@co.com' });
  s.columns.push({ id: 'pct', name: 'Attainment', formula: '=E2/D2', format: { type: 'percent' }, rules: [] });
  s.rows.forEach(r => r.push(''));
  wb.sheets = [s];
  const table = { ...tableBlock(s), writeRoles: ['Lead'] };
  const leads = { ...sectionBlock(), title: 'Leads', readRoles: ['Lead'], children: [reportBlock(s, { title: 'Team achieved', metric: 'sum', columnId: s.columns[4].id })] };
  const hr = { ...sectionBlock(), title: 'HR', readRoles: ['HR'], children: [reportBlock(s, { title: 'All achieved', metric: 'sum', columnId: s.columns[4].id, scope: 'team' })] };
  wb.tabs = [{ id: 't1', name: 'Main', blocks: [textBlock('<p>Mine: {{=SUM(Sales!E2:E4) | number}}</p>'), table, leads, hr] }];
  return { wb, s, table, leads, hr };
}

test('people: cleaned, deduped, roles parsed, imported from CSV, mapped to sharing', () => {
  assert.deepEqual(people[0], { id: people[0].id, name: 'Asha', email: 'asha@co.com', roles: ['Sales'], admin: false });
  assert.deepEqual(rolesOf({ people }, 'RAVI@co.com'), ['everyone', 'Sales', 'North']);
  assert.deepEqual(rolesOf({ people }, 'stranger@co.com'), []);
  assert.deepEqual(peopleFromUpload(readCSV('p', 'Employee Name,Email,Roles,Admin\nA,a@x.com,"Sales, Lead",\nB,b@x.com,,yes\nC,a@x.com,HR,')).map(p => [p.email, p.roles.join('|'), p.admin]), [['a@x.com', 'Sales|Lead', false], ['b@x.com', '', true]]);
  assert.deepEqual(sharingFromPeople(people).editorEmails, ['boss@co.com']);
});

test('roles inside sections combine with the section', () => {
  assert.deepEqual(combineRoles(['Sales'], ['everyone']), ['Sales']);
  assert.deepEqual(combineRoles(['everyone'], ['Lead']), ['Lead']);
  assert.deepEqual(combineRoles(['Sales', 'Lead'], ['Lead', 'HR']), ['Lead']);
});

test('sheet policy is the union of blocks that show rows; team reports grant nothing', () => {
  const { wb, s } = book();
  assert.deepEqual(sheetPolicies(wb)[s.id], { readRoles: ['Lead', 'everyone'], writeRoles: ['Lead'], personal: true, identityIndex: 1, managerIndex: 2 });
});

test('layout per person: blocks by role, sections nest, write flag, team totals baked in', () => {
  const { wb } = book(), computed = computeWorkbook(wb);
  const asha = recipientLayout(wb, 'asha@co.com', { computed }), lead = recipientLayout(wb, 'lead@co.com', { computed }), hr = recipientLayout(wb, 'hr@co.com', { computed });
  assert.deepEqual(asha.tabs[0].blocks.map(b => b.type), ['text', 'table']);
  assert.equal(asha.tabs[0].blocks[1].canWrite, false);
  assert.deepEqual(lead.tabs[0].blocks.map(b => b.title || b.type), ['text', 'Sales', 'Leads']);
  assert.equal(lead.tabs[0].blocks[1].canWrite, true);
  assert.deepEqual(hr.tabs[0].blocks.map(b => b.title || b.type), ['text', 'Sales', 'HR']);
  assert.equal(hr.tabs[0].blocks[2].children[0].teamResult.value, 960);
  assert.equal(previewRows(wb, hr)[wb.sheets[0].id].length, 0);
  assert.equal(recipientLayout(wb, 'stranger@co.com', { computed }).tabs.length, 0);
  assert.equal(recipientLayout(wb, 'boss@co.com', { full: true, computed }).tabs[0].blocks.length, 4);
});

test('rows each person receives, and formulas over only those rows', () => {
  const { wb, s } = book();
  const asha = recipientLayout(wb, 'asha@co.com'), rows = previewRows(wb, asha);
  assert.deepEqual(rows[s.id].map(r => r.values[0]), ['Asha']);
  assert.deepEqual(previewRows(wb, recipientLayout(wb, 'lead@co.com'))[s.id].map(r => r.values[0]), ['Asha', 'Ravi']);
  const mine = { ...wb, sheets: assembleSheets(asha, rows) };
  assert.equal(computeWorkbook(mine)[s.id][0][5], 0.8);
  assert.equal(fillFormulas(wb.tabs[0].blocks[0].html, mine), '<p>Mine: <span class="wb-live">80</span></p>');
  assert.equal(fillFormulas(wb.tabs[0].blocks[0].html, wb), '<p>Mine: <span class="wb-live">480</span></p>');
  assert.deepEqual(ownersFor(s, s.rows[1]), ['ravi@co.com', 'lead@co.com']);
  assert.deepEqual(ownersFor({ ...s, access: {} }, s.rows[1]), ['*']);
  assert.deepEqual(accessSummary(s), { mode: 'personal', people: 5, orphanRows: 1 });
});

test('cell formulas follow their row when a person sees a subset', () => {
  const layout = { sheets: [{ id: 'x', name: 'X', columns: [{ id: 'a' }, { id: 'b' }], access: {} }] };
  const [sheet] = assembleSheets(layout, { x: [{ id: 'r', values: ['5', '=A5*2'], pos: 3, by: 'A', at: '' }] });
  assert.deepEqual(sheet.rows, [['5', '=A2*2']]);
  assert.equal(computeWorkbook({ sheets: [sheet] }).x[0][1], 10);
});

test('added by / added on columns, rows-added-per-person report, periods, gauge target', () => {
  const now = new Date('2026-12-10T12:00:00');
  const s = sheetFromUpload(readCSV('Log', 'Client\nA\nB\nC\nD'));
  s.meta = [['Asha', '2026-12-10T09:00:00'], ['Asha', '2026-12-08T09:00:00'], ['Ravi', '2026-12-01T09:00:00'], ['Ravi', '2026-11-20T09:00:00']].map(([by, at]) => ({ id: 'x', by, at }));
  const wb = { sheets: [s] }, computed = computeWorkbook(wb);
  assert.deepEqual(computed[s.id][0].slice(1), ['Asha', '2026-12-10T09:00:00']);
  const act = activityBlock(s);
  assert.deepEqual(reportResult(act, wb, computed, now).groups, [{ label: 'Asha', value: 2 }, { label: 'Ravi', value: 1 }]);
  assert.deepEqual(reportResult({ ...act, period: { range: '7d' } }, wb, computed, now).groups, [{ label: 'Asha', value: 2 }]);
  assert.deepEqual(reportResult({ ...act, period: { range: 'all' } }, wb, computed, now).groups.map(g => g.value), [2, 2]);
  assert.equal(reportResult({ ...act, chart: 'card', period: { range: 'custom', from: '2026-11-15', to: '2026-12-01' } }, wb, computed, now).value, 2);
  assert.deepEqual(reportResult({ ...act, chart: 'gauge', target: '10', period: { range: 'all' } }, wb, computed, now), { value: 4, format: { type: 'number', decimals: 0 }, rows: 4, target: 10 });
  assert.deepEqual(periodRange({ range: 'today' }, now).map(d => d.getDate()), [10, 11]);
});

test('block tree: insert into sections, move, shift, remove, no moving into itself', () => {
  let { wb, leads } = book();
  const t = textBlock('x');
  wb = insertBlock(wb, t, { tabId: 't1', parentId: leads.id });
  assert.equal(findBlock(wb, t.id).parents[0].id, leads.id);
  wb = moveBlock(wb, t.id, { tabId: 't1', beforeId: wb.tabs[0].blocks[0].id });
  assert.equal(wb.tabs[0].blocks[0].id, t.id);
  wb = shiftBlock(wb, t.id, 1);
  assert.equal(wb.tabs[0].blocks[1].id, t.id);
  assert.equal(moveBlock(wb, leads.id, { tabId: 't1', parentId: leads.id }), wb);
  wb = removeBlock(wb, leads.id);
  assert.equal(findBlock(wb, leads.id), undefined);
});

test('formulas: ranges, cross-sheet, calculated columns, errors, cycles, functions the engine lacked', () => {
  const { wb, s } = book();
  wb.sheets.push(sheetFromUpload(readCSV('Lookup', 'Key,Value\nx,=Sales!E3*2\ny,=B3\nz,=1/0\nw,=MAX(Sales!E2:E4)+MIN(Sales!E2:E4)'), ['Sales']));
  const v = computeWorkbook(wb), l = wb.sheets[1].id;
  assert.equal(v[s.id][3][4], 480);
  assert.equal(v[s.id][1][5], 1.25);
  assert.deepEqual([v[l][0][1], v[l][1][1], v[l][2][1], v[l][3][1]], [500, '#CYCLE!', '#DIV/0!', 330]);
  assert.equal(shiftFormula('=B2*$C$2+C2&"A2"+LOG10(D2)+Sheet1!A2', 3), '=B5*$C$2+C5&"A2"+LOG10(D5)+Sheet1!A5');
});

test('formula guide: every listed function exists and every example evaluates', () => {
  const all = new Set(FORMULA_CATEGORIES.flatMap(c => c.functions)), s = sheetFromUpload(readCSV('Sample', GUIDE_SAMPLE)), wb = { sheets: [s] };
  for (const [name, [, example]] of Object.entries(FORMULA_GUIDE)) {
    assert.ok(all.has(name), name);
    assert.doesNotMatch(fillFormulas(`{{${example}}}`, wb), /#[A-Z]/, example);
  }
  const ex = f => fillFormulas(`{{${f}}}`, wb).replace(/<[^>]+>/g, '');
  assert.equal(ex('=SUMIFS(E2:E5,C2:C5,"South",E2:E5,">370")'), '380');
  assert.equal(ex('=COUNTIFS(C2:C5,"N*")'), '2');
  assert.equal(ex('=XLOOKUP("Kiran",A2:A5,E2:E5)'), '365');
  assert.ok(ex('=TODAY() | date').length > 4);
});

test('refresh keeps who added matching rows and counts changes', () => {
  const { s } = book();
  const { sheet, summary } = refreshSheet(s, readCSV('Sales', 'name,EMAIL,Target,Achieved,Region\nAsha,asha@co.com,100,95,North\nKiran,kiran@co.com,90,10,South'), { name: 'New', email: 'n@co.com' });
  assert.equal(sheet.meta[0].by, 'Owner');
  assert.equal(sheet.meta[1].by, 'New');
  assert.deepEqual([summary.added, summary.removed, summary.changed], [1, 3, 1]);
  assert.deepEqual(summary.missingColumns, ['Manager Email']);
});

test('v1 dashboards upgrade without losing content; layout is saved without rows', () => {
  const v1 = { kind: 'workbook', version: 1, name: 'Old', blocks: [], sheets: [{ id: 's', name: 'S', columns: [{ id: 'c', name: 'C' }], rows: [['1']], access: { identityColumnId: '', hiddenColumnIds: ['c'] } }], page: [{ id: 'p', type: 'report', sheetId: 's', metric: 'count', chart: 'card', scope: 'mine' }] };
  const wb = upgradeWorkbook(v1);
  assert.deepEqual(wb.tabs.map(t => t.name), ['Overview', 'S']);
  assert.equal(wb.tabs[1].blocks[0].sheetId, 's');
  assert.deepEqual(wb.sheets[0].rows, [['1']]);
  assert.equal(layoutOnly(wb).sheets[0].rows, undefined);
});

test('formats and colour rules', () => {
  assert.equal(formatCell(0.8, { type: 'percent' }), '80%');
  assert.equal(formatCell('2026-03-05', { type: 'date' }), 'Mar 5, 2026');
  assert.equal(formatCell(2026, {}), '2026');
  assert.equal(formatCell(1234.5, { type: 'number' }), '1,234.5');
  assert.equal(formatCell('007', {}), '007');
  assert.equal(cellColor(0.8, [{ op: '<', value: '1', color: 'red' }]), 'red');
  assert.equal(cellColor('Done', [{ op: 'contains', value: 'don', color: 'green' }]), 'green');
});

test('xlsx import keeps formulas and turns fill-down columns into calculated columns', async () => {
  const x = new ExcelJS.Workbook(), ws = x.addWorksheet('Sales');
  ws.addRow(['Name', 'Qty', 'Price', 'Total', 'Date']);
  ws.addRow(['a', 2, 3, { formula: 'B2*C2', result: 6 }, new Date('2026-01-05')]);
  ws.addRow(['b', 4, 5, { formula: 'B3*C3', result: 20 }, '']);
  ws.addRow(['Sum', { formula: 'SUM(B2:B3)', result: 6 }, '', '', '']);
  const [upload] = await readXLSX(await x.xlsx.writeBuffer());
  assert.equal(sheetFromUpload({ ...upload, rows: upload.rows.slice(0, 2) }).columns[3].formula, '=B2*C2');
  const full = sheetFromUpload(upload), v = computeWorkbook({ sheets: [full] })[full.id];
  assert.deepEqual([v[2][1], v[1][3]], [6, 20]);
});

test('templates: everyone sees something, roles restrict, reports compute', () => {
  for (const t of workbookTemplates) {
    const wb = createWorkbookTemplate(t.id), computed = computeWorkbook(wb);
    for (const p of wb.people) assert.ok(recipientLayout(wb, p.email, { computed }).tabs.length, `${t.id} ${p.email}`);
  }
  const sales = createWorkbookTemplate('sales'), ravi = recipientLayout(sales, 'ravi@example.com');
  assert.ok(!ravi.tabs[0].blocks.some(b => b.title === 'For team leads'));
  assert.equal(previewRows(sales, ravi)[sales.sheets[0].id].length, 1);
  assert.equal(ravi.tabs.find(t => t.name === 'Visit log').blocks[0].canWrite, true);
});
