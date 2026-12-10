// Starter dashboards, built through the same import path as real uploads.
import { blankWorkbook, readCSV, sheetFromUpload, blankSheet, cleanPeople, textBlock, tableBlock, reportBlock, activityBlock, sectionBlock, newTab } from './workbook.js';

const col = (sheet, name) => sheet.columns.find(c => c.name === name);
const daysAgo = n => new Date(Date.now() - n * 864e5).toISOString();
// Sample rows look like they were added by different people over the last few days.
const stamp = (sheet, people) => { sheet.meta = sheet.rows.map((_, i) => ({ id: null, by: people[i % people.length].name, byEmail: people[i % people.length].email, at: daysAgo(i % 9) })); return sheet; };
const section = (title, children, patch = {}) => ({ ...sectionBlock(), title, children, ...patch });

const builders = {
  sales: () => {
    const people = cleanPeople([
      { name: 'Priya Nair', email: 'priya@example.com', roles: 'Sales, Lead' }, { name: 'Arjun Mehta', email: 'arjun@example.com', roles: 'Sales, Lead' },
      { name: 'Asha Rao', email: 'asha@example.com', roles: 'Sales' }, { name: 'Ravi Kumar', email: 'ravi@example.com', roles: 'Sales' },
      { name: 'Meena Iyer', email: 'meena@example.com', roles: 'Sales' }, { name: 'Kiran Shah', email: 'kiran@example.com', roles: 'Sales' },
      { name: 'Hema Das', email: 'hema@example.com', roles: 'HR' },
    ]);
    const wb = blankWorkbook('Monthly sales targets', people);
    const t = stamp(sheetFromUpload(readCSV('Targets', `Name,Email,Manager Email,Region,Target,Achieved
Asha Rao,asha@example.com,priya@example.com,North,500000,420000
Ravi Kumar,ravi@example.com,priya@example.com,North,450000,510000
Meena Iyer,meena@example.com,arjun@example.com,South,400000,380000
Kiran Shah,kiran@example.com,arjun@example.com,South,350000,365000`)), people.slice(0, 2));
    for (const name of ['Target', 'Achieved']) col(t, name).format = { type: 'currency', currency: 'INR', decimals: 0 };
    t.columns.push({ id: crypto.randomUUID(), name: 'Attainment', formula: '=F2/E2', format: { type: 'percent' }, rules: [{ op: '>=', value: '1', color: 'green' }, { op: '<', value: '0.8', color: 'red' }, { op: '<', value: '1', color: 'amber' }] });
    t.rows.forEach(r => r.push(''));
    const v = stamp(sheetFromUpload(readCSV('Visit log', `Date,Client,Outcome,Notes
${daysAgo(0).slice(0, 10)},Lotus Foods,Order placed,Repeat order for Q1
${daysAgo(1).slice(0, 10)},Bright Pharma,Follow-up,Wants pricing for 3 sites
${daysAgo(2).slice(0, 10)},Nova Textiles,Order placed,
${daysAgo(3).slice(0, 10)},Sunrise Hotels,Lost,Chose a local vendor
${daysAgo(4).slice(0, 10)},Lotus Foods,Follow-up,`)), people.slice(2, 6));
    col(v, 'Date').format = { type: 'date' };
    col(v, 'Outcome').rules = [{ op: '=', value: 'Order placed', color: 'green' }, { op: '=', value: 'Lost', color: 'red' }];
    wb.sheets = [t, v];
    const achieved = col(t, 'Achieved').id;
    wb.tabs = [
      { ...newTab('Overview'), blocks: [
        textBlock('<h2>Your sales this month</h2><p>Achieved so far: {{=SUM(Targets!F2:F500) | currency}} against a target of {{=SUM(Targets!E2:E500) | currency}}. Team leads see their whole team.</p>'),
        section('Numbers', [
          reportBlock(t, { title: 'Achieved', metric: 'sum', columnId: achieved }),
          reportBlock(t, { title: 'Attainment', metric: 'average', columnId: t.columns.at(-1).id }),
          reportBlock(t, { title: 'Whole team achieved', metric: 'sum', columnId: achieved, scope: 'team' }),
        ]),
        section('For team leads', [reportBlock(t, { title: 'Achieved by person', chart: 'bar', metric: 'sum', columnId: achieved, groupById: col(t, 'Name').id, width: 'half' }), activityBlock(v)], { readRoles: ['Lead'] }),
      ] },
      { ...newTab('Targets'), blocks: [{ ...tableBlock(t), writeRoles: ['Lead'] }] },
      { ...newTab('Visit log'), blocks: [{ ...tableBlock(v), writeRoles: ['Sales'] }, activityBlock(v)] },
    ];
    return wb;
  },
  tickets: () => {
    const people = cleanPeople([
      { name: 'Priya Nair', email: 'priya@example.com', roles: 'Support, Lead' }, { name: 'Asha Rao', email: 'asha@example.com', roles: 'Support' },
      { name: 'Ravi Kumar', email: 'ravi@example.com', roles: 'Support' }, { name: 'Meena Iyer', email: 'meena@example.com', roles: 'Support' },
    ]);
    const wb = blankWorkbook('Support tickets', people);
    const s = stamp(sheetFromUpload(readCSV('Tickets', `Ticket,Title,Owner Email,Team Lead,Priority,Status,Days Open
T-101,Login fails on mobile,asha@example.com,priya@example.com,High,Open,9
T-102,Export is slow,ravi@example.com,priya@example.com,Medium,In progress,7
T-103,Typo on invoice,asha@example.com,priya@example.com,Low,Done,0
T-104,Password reset email missing,meena@example.com,priya@example.com,High,Open,2`)), people);
    col(s, 'Status').rules = [{ op: '=', value: 'Done', color: 'green' }, { op: '=', value: 'Open', color: 'red' }, { op: 'contains', value: 'progress', color: 'amber' }];
    col(s, 'Days Open').rules = [{ op: '>', value: '7', color: 'red' }];
    wb.sheets = [s];
    wb.tabs = [
      { ...newTab('My tickets'), blocks: [textBlock('<p>You have {{=COUNTIF(Tickets!F2:F500,"Open")}} open tickets.</p>'), { ...tableBlock(s), writeRoles: ['Support'] }] },
      { ...newTab('Overview'), blocks: [
        reportBlock(s, { title: 'By status', chart: 'pie', groupById: col(s, 'Status').id, width: 'half' }),
        reportBlock(s, { title: 'By priority', chart: 'bar', groupById: col(s, 'Priority').id, width: 'half' }),
        section('Lead view', [activityBlock(s)], { readRoles: ['Lead'] }),
      ] },
    ];
    return wb;
  },
  leave: () => {
    const people = cleanPeople([
      { name: 'Hema Das', email: 'hema@example.com', roles: 'HR' }, { name: 'Priya Nair', email: 'priya@example.com', roles: 'Manager' },
      { name: 'Asha Rao', email: 'asha@example.com', roles: '' }, { name: 'Ravi Kumar', email: 'ravi@example.com', roles: '' },
    ]);
    const wb = blankWorkbook('Leave requests', people);
    const s = blankSheet('Leave requests', ['Email', 'Manager Email', 'From', 'To', 'Days', 'Reason', 'Status']);
    s.access = { identityColumnId: col(s, 'Email').id, managerColumnId: col(s, 'Manager Email').id };
    for (const name of ['From', 'To']) col(s, name).format = { type: 'date' };
    col(s, 'Status').rules = [{ op: '=', value: 'Approved', color: 'green' }, { op: '=', value: 'Rejected', color: 'red' }, { op: 'empty', value: '', color: 'amber' }];
    wb.sheets = [s];
    wb.tabs = [
      { ...newTab('My leave'), blocks: [textBlock('<h2>Leave requests</h2><p>Press New to request leave. Your manager sees your requests and fills in Status.</p>'), { ...tableBlock(s), writeRoles: ['everyone'] }] },
      { ...newTab('HR'), blocks: [section('Requests this month', [{ ...activityBlock(s), title: 'Requests per person' }, reportBlock(s, { title: 'Days requested', metric: 'sum', columnId: col(s, 'Days').id, period: { range: 'month' } })], { readRoles: ['HR'] })] },
    ];
    return wb;
  },
};
export const workbookTemplates = [
  { id: 'sales', name: 'Sales targets and visit log', icon: 'BarChart3', text: 'Reps log visits and see their own targets; leads see their team and who logged what.' },
  { id: 'tickets', name: 'Ticket tracker', icon: 'ListTodo', text: 'Each agent sees and updates their tickets; the lead sees status and activity.' },
  { id: 'leave', name: 'Leave requests', icon: 'CheckCircle2', text: 'Staff request leave with a form; managers approve; HR sees the monthly totals.' },
];
export const createWorkbookTemplate = id => builders[id]();
