// Starter dashboards. Built through the same import path as real uploads.
import { blankWorkbook, readCSV, sheetFromUpload, textBlock, reportBlock } from './workbook.js';

const col = (sheet, name) => sheet.columns.find(c => c.name === name);
const report = (sheet, patch) => ({ ...reportBlock(sheet), ...patch });

const builders = {
  sales: () => {
    const wb = blankWorkbook('Monthly sales targets');
    const s = sheetFromUpload(readCSV('Targets', `Name,Email,Manager Email,Region,Target,Achieved,Incentive Rate
Asha Rao,asha@example.com,priya@example.com,North,500000,420000,0.02
Ravi Kumar,ravi@example.com,priya@example.com,North,450000,510000,0.02
Meena Iyer,meena@example.com,arjun@example.com,South,400000,380000,0.025
Kiran Shah,kiran@example.com,arjun@example.com,South,350000,365000,0.025
Farah Khan,farah@example.com,arjun@example.com,West,300000,210000,0.02`));
    for (const name of ['Target', 'Achieved']) col(s, name).format = { type: 'currency', currency: 'INR', decimals: 0 };
    col(s, 'Incentive Rate').format = { type: 'percent', decimals: 1 };
    s.columns.push({ id: crypto.randomUUID(), name: 'Attainment', formula: '=F2/E2', format: { type: 'percent' }, rules: [{ op: '>=', value: '1', color: 'green' }, { op: '<', value: '0.8', color: 'red' }, { op: '<', value: '1', color: 'amber' }] });
    s.columns.push({ id: crypto.randomUUID(), name: 'Incentive', formula: '=IF(F2>=E2,F2*G2,0)', format: { type: 'currency', currency: 'INR', decimals: 0 }, rules: [] });
    s.rows.forEach(r => r.push('', ''));
    s.access.hiddenColumnIds = [col(s, 'Incentive Rate').id];
    wb.sheets = [s];
    wb.page = [
      textBlock('<h2>Your sales this month</h2><p>You see only your own row. Team leads see everyone who reports to them.</p>'),
      report(s, { title: 'My achieved', metric: 'sum', columnId: col(s, 'Achieved').id }),
      report(s, { title: 'My incentive', metric: 'sum', columnId: col(s, 'Incentive').id }),
      report(s, { title: 'Team total achieved', metric: 'sum', columnId: col(s, 'Achieved').id, scope: 'team' }),
      report(s, { title: 'Achieved by region', chart: 'bar', metric: 'sum', columnId: col(s, 'Achieved').id, groupById: col(s, 'Region').id, scope: 'team' }),
    ];
    return wb;
  },
  tickets: () => {
    const wb = blankWorkbook('Support tickets');
    const s = sheetFromUpload(readCSV('Tickets', `Ticket,Title,Owner Email,Team Lead,Priority,Status,Opened,Days Open
T-101,Login fails on mobile,asha@example.com,priya@example.com,High,Open,2026-12-01,9
T-102,Export is slow,ravi@example.com,priya@example.com,Medium,In progress,2026-12-03,7
T-103,Typo on invoice,asha@example.com,priya@example.com,Low,Done,2026-11-28,0
T-104,Password reset email missing,meena@example.com,arjun@example.com,High,Open,2026-12-08,2
T-105,Dashboard chart blank,kiran@example.com,arjun@example.com,Medium,Done,2026-11-30,0`));
    col(s, 'Opened').format = { type: 'date' };
    col(s, 'Status').rules = [{ op: '=', value: 'Done', color: 'green' }, { op: '=', value: 'Open', color: 'red' }, { op: 'contains', value: 'progress', color: 'amber' }];
    col(s, 'Days Open').rules = [{ op: '>', value: '7', color: 'red' }];
    wb.sheets = [s];
    wb.page = [
      textBlock('<h2>My tickets</h2><p>Your open work at a glance. Ask your lead if a ticket is missing.</p>'),
      report(s, { title: 'Tickets assigned to me', metric: 'count' }),
      report(s, { title: 'By status', chart: 'pie', metric: 'count', groupById: col(s, 'Status').id }),
      report(s, { title: 'By priority', chart: 'bar', metric: 'count', groupById: col(s, 'Priority').id }),
    ];
    return wb;
  },
  attendance: () => {
    const wb = blankWorkbook('Attendance and leave');
    const s = sheetFromUpload(readCSV('December', `Employee,Email,Manager,Working Days,Present,Leave Taken,Leave Balance
Asha Rao,asha@example.com,priya@example.com,22,20,2,10
Ravi Kumar,ravi@example.com,priya@example.com,22,22,0,14
Meena Iyer,meena@example.com,arjun@example.com,22,17,5,3
Kiran Shah,kiran@example.com,arjun@example.com,22,21,1,9`));
    s.columns.push({ id: crypto.randomUUID(), name: 'Attendance %', formula: '=E2/D2', format: { type: 'percent', decimals: 0 }, rules: [{ op: '<', value: '0.85', color: 'red' }, { op: '>=', value: '0.95', color: 'green' }] });
    s.rows.forEach(r => r.push(''));
    col(s, 'Leave Balance').rules = [{ op: '<', value: '5', color: 'amber' }];
    wb.sheets = [s];
    wb.page = [
      textBlock('<h2>Your attendance</h2><p>December figures. Contact HR if something looks wrong.</p>'),
      report(s, { title: 'My attendance', metric: 'average', columnId: s.columns.at(-1).id }),
      report(s, { title: 'My leave balance', metric: 'sum', columnId: col(s, 'Leave Balance').id }),
      report(s, { title: 'Team average attendance', metric: 'average', columnId: s.columns.at(-1).id, scope: 'team' }),
    ];
    return wb;
  },
};
export const workbookTemplates = [
  { id: 'sales', name: 'Sales targets & incentives', icon: 'BarChart3', text: 'Targets, attainment and incentive formulas. Reps see their row, leads see their team.' },
  { id: 'tickets', name: 'Ticket tracker', icon: 'ListTodo', text: 'Each owner sees their tickets with status colours and charts.' },
  { id: 'attendance', name: 'Attendance & leave', icon: 'CheckCircle2', text: 'Monthly attendance %, leave balance, and a team average.' },
];
export const createWorkbookTemplate = id => builders[id]();
