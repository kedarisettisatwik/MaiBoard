import React, { useMemo, useState } from 'react';
import { SafeHTML } from './RichText';
import { Icon } from './ui';
import { formatCell, cellColor, sheetCSV, downloadText } from './workbook.js';
import { chartPalettes } from './chartColors';
import './workbook.css';

const palette = chartPalettes.Vibrant;
export function ReportView({ block }) {
  const r = block.result || {};
  return (
    <section className="wb-report">
      <header><h3>{block.title || 'Report'}</h3><span className={`wb-scope ${block.scope === 'team' ? 'team' : ''}`}>{block.scope === 'team' ? 'Whole team' : 'Your rows'}</span></header>
      {r.error ? <p className="wb-muted">{r.error}</p> : r.groups ? <Groups chart={block.chart} groups={r.groups} format={r.format} /> : <p className="wb-card-value">{r.value == null ? '—' : formatCell(r.value, r.format)}</p>}
      {!r.error && <small className="wb-muted">Based on {r.rows} {r.rows === 1 ? 'row' : 'rows'}</small>}
    </section>
  );
}
function Groups({ chart, groups, format }) {
  if (!groups.length) return <p className="wb-muted">No rows to show.</p>;
  if (chart === 'table') return <table className="wb-summary"><tbody>{groups.map(g => <tr key={g.label}><th>{g.label}</th><td>{formatCell(g.value, format)}</td></tr>)}</tbody></table>;
  if (chart === 'pie') {
    const parts = groups.filter(g => g.value > 0), total = parts.reduce((a, b) => a + b.value, 0);
    let at = 0;
    const stops = parts.map((g, i) => { const from = at; at += (g.value / total) * 360; return `${palette[i % palette.length]} ${from}deg ${at}deg`; });
    return <div className="wb-pie"><div className="wb-donut" role="img" aria-label={parts.map(g => `${g.label}: ${formatCell(g.value, format)}`).join(', ')} style={{ background: total ? `conic-gradient(${stops.join(',')})` : '#e2e8f0' }} /><ul>{parts.map((g, i) => <li key={g.label}><i style={{ background: palette[i % palette.length] }} />{g.label}<b>{formatCell(g.value, format)}</b></li>)}</ul></div>;
  }
  const max = Math.max(...groups.map(g => Math.abs(g.value)), 1);
  return <div className="wb-bars">{groups.map((g, i) => <div key={g.label} className="wb-bar"><span title={g.label}>{g.label}</span><div><i style={{ width: `${(Math.abs(g.value) / max) * 100}%`, background: palette[i % palette.length] }} /></div><b>{formatCell(g.value, format)}</b></div>)}</div>;
}
export function SheetTable({ sheet, pageSize = 50 }) {
  const [search, setSearch] = useState(''), [sort, setSort] = useState(null), [page, setPage] = useState(1);
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = sheet.rows.filter(r => !q || r.some((v, i) => formatCell(v, sheet.columns[i].format).toLowerCase().includes(q)));
    if (sort) list = [...list].sort((a, b) => { const x = a[sort.i], y = b[sort.i], n = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true }); return sort.dir * n; });
    return list;
  }, [sheet, search, sort]);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize)), current = Math.min(page, pages);
  return (
    <div className="wb-table-wrap">
      <div className="wb-table-tools">
        <label className="search-field"><Icon name="Search" size={16} /><input aria-label={`Search ${sheet.name}`} placeholder="Search rows…" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} /></label>
        <span className="wb-muted">{rows.length} {rows.length === 1 ? 'row' : 'rows'}</span>
        <button className="btn subtle" onClick={() => downloadText(`${sheet.name}.csv`, sheetCSV({ columns: sheet.columns, rows: rows.map(r => r.map((v, i) => formatCell(v, sheet.columns[i].format))) }))}><Icon name="Download" size={16} /> Download CSV</button>
      </div>
      <div className="wb-scroll">
        <table className="wb-table">
          <thead><tr>{sheet.columns.map((c, i) => <th key={c.id} aria-sort={sort?.i === i ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}><button onClick={() => setSort(s => (s?.i === i ? (s.dir > 0 ? { i, dir: -1 } : null) : { i, dir: 1 }))}>{c.name}{sort?.i === i ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''}</button></th>)}</tr></thead>
          <tbody>{rows.slice((current - 1) * pageSize, current * pageSize).map((r, k) => <tr key={k}>{r.map((v, i) => <td key={i} className={typeof v === 'number' ? 'num' : ''} style={{ background: cellColor(v, sheet.columns[i].rules) || undefined }}>{formatCell(v, sheet.columns[i].format)}</td>)}</tr>)}</tbody>
        </table>
        {!rows.length && <p className="wb-empty">{sheet.rows.length ? 'No rows match your search.' : 'There are no rows for you in this sheet.'}</p>}
      </div>
      {pages > 1 && <div className="wb-pages"><button className="btn subtle" disabled={current === 1} onClick={() => setPage(current - 1)}>Previous</button><span>Page {current} of {pages}</span><button className="btn subtle" disabled={current === pages} onClick={() => setPage(current + 1)}>Next</button></div>}
    </div>
  );
}
export function Tabs({ tabs, active, onChange, extra }) {
  return <nav className="wb-tabs" role="tablist">{tabs.map(t => <button key={t.id} role="tab" aria-selected={active === t.id} className={active === t.id ? 'active' : ''} onClick={() => onChange(t.id)}>{t.icon && <Icon name={t.icon} size={15} />}{t.label}</button>)}{extra}</nav>;
}
export default function WorkbookView({ view, header, banner }) {
  const [tab, setTab] = useState('dashboard'), sheet = view.sheets.find(s => s.id === tab);
  return (
    <div className="wb-shell">
      {header}
      {banner}
      <Tabs active={sheet ? tab : 'dashboard'} onChange={setTab} tabs={[{ id: 'dashboard', label: 'Dashboard', icon: 'LayoutDashboard' }, ...view.sheets.map(s => ({ id: s.id, label: s.name, icon: 'FileSpreadsheet' }))]} />
      <main className="wb-page">
        {sheet ? <SheetTable key={sheet.id} sheet={sheet} /> : (
          <div className="wb-blocks">
            {view.page.map(b => (b.type === 'text' ? <section key={b.id} className="wb-text"><SafeHTML html={b.html} /></section> : <ReportView key={b.id} block={b} />))}
            {!view.page.length && <p className="wb-empty">Nothing on the dashboard yet.</p>}
          </div>
        )}
      </main>
    </div>
  );
}
