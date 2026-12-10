import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { readCSV, readXLSX, sheetFromUpload, addUploads, refreshSheet, shiftFormula, computeWorkbook, formatCell, cellColor, recipientView, peopleInWorkbook, accessSummary, blankWorkbook, reportBlock } from '../src/workbook.js';

const csv = `Name,Email,Manager Email,Target,Achieved,Salary
Asha,asha@co.com,lead@co.com,100,80,50000
Ravi,ravi@co.com,lead@co.com,200,250,60000
Meena,meena@co.com,other@co.com,150,150,55000
Total,,,=SUM(D2:D4),=SUM(E2:E4),`;
const book = () => {
  const wb = addUploads(blankWorkbook('T'), [readCSV('Sales', csv)]);
  const s = wb.sheets[0];
  s.columns.push({ id: 'pct', name: 'Attainment', formula: '=E2/D2', format: { type: 'percent' }, rules: [{ op: '<', value: '1', color: 'red' }] });
  s.rows.forEach(r => r.push(''));
  s.access.hiddenColumnIds = [s.columns[5].id];
  return wb;
};

test('guesses identity and manager columns from emails', () => {
  const s = book().sheets[0];
  assert.equal(s.columns.find(c => c.id === s.access.identityColumnId).name, 'Email');
  assert.equal(s.columns.find(c => c.id === s.access.managerColumnId).name, 'Manager Email');
});

test('formulas: cell, ranges, calculated columns, cross-sheet, errors and cycles', () => {
  const wb = book();
  wb.sheets.push(sheetFromUpload(readCSV('Lookup', 'Key,Value\nx,=Sales!E3*2\ny,=B3\nz,=1/0'), ['Sales']));
  const sales = wb.sheets[0], lookup = wb.sheets[1], v = computeWorkbook(wb);
  assert.equal(v[sales.id][3][3], 450);
  assert.equal(v[sales.id][3][4], 480);
  assert.equal(v[sales.id][1][6], 1.25);
  assert.equal(v[lookup.id][0][1], 500);
  assert.equal(v[lookup.id][1][1], '#CYCLE!');
  assert.equal(v[lookup.id][2][1], '#DIV/0!');
});

test('shiftFormula moves relative rows only and leaves strings alone', () => {
  assert.equal(shiftFormula('=B2*$C$2+C2&"A2"+LOG10(D2)+Sheet1!A2', 3), '=B5*$C$2+C5&"A2"+LOG10(D5)+Sheet1!A5');
  assert.equal(shiftFormula('=SUM(B:B)', 4), '=SUM(B:B)');
});

test('each person sees own rows, managers see their team, hidden columns removed', () => {
  const wb = book();
  const asha = recipientView(wb, 'ASHA@co.com').sheets[0];
  assert.deepEqual(asha.rows.map(r => r[0]), ['Asha']);
  assert.ok(!asha.columns.some(c => c.name === 'Salary'));
  assert.deepEqual(recipientView(wb, 'lead@co.com').sheets[0].rows.map(r => r[0]), ['Asha', 'Ravi']);
  assert.equal(recipientView(wb, 'nobody@co.com').sheets[0].rows.length, 0);
  const owner = recipientView(wb, 'boss@co.com', { full: true }).sheets[0];
  assert.equal(owner.rows.length, 4);
  assert.ok(owner.columns.some(c => c.name === 'Salary'));
  wb.sheets[0].access.hideSheet = true;
  assert.equal(recipientView(wb, 'asha@co.com').sheets.length, 0);
});

test('reports use only my rows unless scope is team', () => {
  const wb = book(), s = wb.sheets[0];
  wb.page.push({ ...reportBlock(s), metric: 'sum', columnId: s.columns[4].id, scope: 'mine' }, { ...reportBlock(s), metric: 'sum', columnId: s.columns[4].id, scope: 'team' });
  const [, mine, team] = recipientView(wb, 'ravi@co.com').page;
  assert.equal(mine.result.value, 250);
  assert.equal(team.result.value, 960);
  wb.page.push({ ...reportBlock(s), chart: 'bar', groupById: s.columns[2].id });
  assert.deepEqual(recipientView(wb, 'x@co.com', { full: true }).page[3].result.groups, [{ label: 'lead@co.com', value: 2 }, { label: 'other@co.com', value: 1 }, { label: '(blank)', value: 1 }]);
});

test('refresh by re-upload keeps settings and summarises changes', () => {
  const wb = book(), s = wb.sheets[0];
  const { sheet, summary } = refreshSheet(s, readCSV('Sales', 'name,EMAIL,Target,Achieved,Region\nAsha,asha@co.com,100,95,North\nKiran,kiran@co.com,90,10,South'));
  assert.equal(sheet.columns[0].id, s.columns[0].id);
  assert.equal(sheet.access.identityColumnId, s.access.identityColumnId);
  assert.ok(sheet.columns.find(c => c.id === 'pct'));
  assert.deepEqual(summary.newColumns, ['Region']);
  assert.deepEqual(summary.missingColumns, ['Manager Email', 'Salary']);
  assert.deepEqual([summary.added, summary.removed, summary.changed], [1, 3, 1]);
  assert.equal(computeWorkbook({ ...wb, sheets: [sheet] })[sheet.id][1][6], 10 / 90);
});

test('people list, orphan rows, formats and colour rules', () => {
  const wb = book(), v = computeWorkbook(wb);
  assert.deepEqual(peopleInWorkbook(wb, v), ['asha@co.com', 'lead@co.com', 'meena@co.com', 'other@co.com', 'ravi@co.com']);
  assert.deepEqual(accessSummary(wb.sheets[0], v[wb.sheets[0].id]), { mode: 'personal', people: 5, orphanRows: 1 });
  assert.equal(formatCell(0.8, { type: 'percent' }), '80%');
  assert.equal(formatCell('2026-03-05', { type: 'date' }), 'Mar 5, 2026');
  assert.equal(formatCell('007', { type: 'auto' }), '007');
  assert.equal(cellColor(0.8, [{ op: '<', value: '1', color: 'red' }]), '#fee2e2');
  assert.equal(cellColor('Done', [{ op: 'contains', value: 'don', color: 'green' }]), '#dcfce7');
});

test('xlsx import keeps formulas and turns fill-down columns into calculated columns', async () => {
  const x = new ExcelJS.Workbook(), ws = x.addWorksheet('Sales');
  ws.addRow(['Name', 'Qty', 'Price', 'Total', 'Date']);
  ws.addRow(['a', 2, 3, { formula: 'B2*C2', result: 6 }, new Date('2026-01-05')]);
  ws.addRow(['b', 4, 5, { formula: 'B3*C3', result: 20 }, '']);
  ws.addRow(['Sum', { formula: 'SUM(B2:B3)', result: 6 }, '', '', '']);
  const [upload] = await readXLSX(await x.xlsx.writeBuffer());
  const s = sheetFromUpload({ ...upload, rows: upload.rows.slice(0, 2) });
  assert.equal(s.columns[3].formula, '=B2*C2');
  assert.equal(upload.rows[0][4], '2026-01-05');
  const full = sheetFromUpload(upload), v = computeWorkbook({ sheets: [full] })[full.id];
  assert.equal(v[2][1], 6);
  assert.equal(v[1][3], 20);
});

test('templates compute and restrict like real uploads', async () => {
  const { workbookTemplates, createWorkbookTemplate } = await import('../src/workbookTemplates.js');
  for (const t of workbookTemplates) {
    const wb = createWorkbookTemplate(t.id), lead = recipientView(wb, wb.sheets[0].id && 'priya@example.com');
    assert.ok(wb.sheets[0].access.identityColumnId, t.id);
    assert.ok(lead.page.every(b => b.type === 'text' || !b.result.error), t.id);
  }
  const sales = createWorkbookTemplate('sales'), ravi = recipientView(sales, 'ravi@example.com');
  assert.equal(ravi.sheets[0].rows.length, 1);
  assert.equal(ravi.page[2].result.value, 10200);
});
