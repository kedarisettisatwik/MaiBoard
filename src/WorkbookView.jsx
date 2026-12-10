import React, { useEffect, useMemo, useState } from 'react';
import { SafeHTML } from './RichText';
import { Icon, IconButton, Modal, Field, ErrorMessage } from './ui';
import { watchRows, saveRow } from './firebase';
import { readableError } from './model';
import { emailKey } from './collaboration';
import {
  formatCell, cellColor, sheetCSV, downloadText, computeWorkbook, reportResult, fillFormulas, assembleSheets, allColumns, blockStyle, ownersFor, isPersonal,
} from './workbook.js';
import './workbook.css';

const SERIES = 6;
const series = i => `var(--series-${(i % SERIES) + 1})`;

// ---------- Reports ----------
export function ReportView({ block, result }) {
  const r = result || {};
  return (
    <>
      <header className="wb-block-head"><h3>{block.title || 'Report'}</h3>{block.scope === 'team' && <span className="wb-tag">Whole team</span>}</header>
      {r.error ? <p className="wb-muted">{r.error}</p> : r.groups ? <Groups chart={block.chart} groups={r.groups} format={r.format} />
        : block.chart === 'gauge' ? <Gauge value={r.value} target={r.target} format={r.format} />
        : <Figure value={r.value} target={r.target} format={r.format} />}
      {!r.error && <p className="wb-foot">{r.rows} {r.rows === 1 ? 'row' : 'rows'}{block.scope === 'team' ? ', as of the last publish' : ''}</p>}
    </>
  );
}
const ratio = (value, target, format) => (target ? value / target : format?.type === 'percent' ? value : null);
function Figure({ value, target, format }) {
  const share = ratio(value, target, null);
  return (
    <div className="wb-figure">
      <p className="wb-figure-value">{value == null ? 'No data' : formatCell(value, format)}</p>
      {target != null && <><p className="wb-muted">Target {formatCell(target, format)}</p><div className="wb-meter" role="img" aria-label={`${Math.round((share || 0) * 100)}% of target`}><i style={{ transform: `scaleX(${Math.max(0, Math.min(1, share || 0))})` }} /></div></>}
    </div>
  );
}
function Gauge({ value, target, format }) {
  const share = Math.max(0, Math.min(1, ratio(value, target, format) ?? 1)), arc = Math.PI * 80;
  return (
    <div className="wb-gauge">
      <svg viewBox="0 0 200 112" role="img" aria-label={`${formatCell(value, format)}${target != null ? ` of ${formatCell(target, format)}` : ''}`}>
        <path d="M20 100 A80 80 0 0 1 180 100" className="wb-gauge-track" />
        <path d="M20 100 A80 80 0 0 1 180 100" className="wb-gauge-fill" strokeDasharray={`${arc * share} ${arc}`} />
      </svg>
      <p className="wb-figure-value">{value == null ? 'No data' : formatCell(value, format)}</p>
      {target != null && <p className="wb-muted">of {formatCell(target, format)}</p>}
    </div>
  );
}
function Groups({ chart, groups, format }) {
  if (!groups.length) return <p className="wb-muted">No rows to show.</p>;
  if (chart === 'table') return <table className="wb-summary"><tbody>{groups.map(g => <tr key={g.label}><th scope="row">{g.label}</th><td>{formatCell(g.value, format)}</td></tr>)}</tbody></table>;
  if (chart === 'pie') {
    const parts = groups.filter(g => g.value > 0), total = parts.reduce((a, b) => a + b.value, 0);
    let at = 0;
    const stops = parts.map((g, i) => { const from = at; at += (g.value / total) * 360; return `${series(i)} ${from}deg ${at}deg`; });
    return <div className="wb-pie"><div className="wb-donut" role="img" aria-label={parts.map(g => `${g.label}: ${formatCell(g.value, format)}`).join(', ')} style={{ background: total ? `conic-gradient(${stops.join(',')})` : undefined }} /><ul>{parts.map((g, i) => <li key={g.label}><i style={{ background: series(i) }} />{g.label}<b>{formatCell(g.value, format)}</b></li>)}</ul></div>;
  }
  const max = Math.max(...groups.map(g => Math.abs(g.value)), 1);
  return <div className="wb-bars">{groups.map(g => <div key={g.label} className="wb-bar"><span title={g.label}>{g.label}</span><div><i style={{ transform: `scaleX(${Math.abs(g.value) / max})` }} /></div><b>{formatCell(g.value, format)}</b></div>)}</div>;
}

// ---------- Tables ----------
function Cell({ value, column, max }) {
  const text = formatCell(value, column.format), color = cellColor(value, column.rules);
  if (column.display === 'pill' && text) return <span className={`wb-pill ${color ? `tone-${color}` : ''}`}>{text}</span>;
  if (column.display === 'bar' && typeof value === 'number') return <span className="wb-cellbar"><span>{text}</span><i><b style={{ transform: `scaleX(${Math.max(0, Math.min(1, value / (max || 1)))})` }} /></i></span>;
  return text;
}
export function TableView({ block, sheet, values, canWrite, onSaveRow, me }) {
  const [search, setSearch] = useState(''), [sort, setSort] = useState(null), [page, setPage] = useState(1), [editing, setEditing] = useState(null);
  const cols = allColumns(sheet).map((c, i) => ({ ...c, i })).filter(c => !block.columnIds?.length || block.columnIds.includes(c.id));
  const size = Math.max(1, Math.min(200, Number(block.pageSize) || 25));
  const maxes = useMemo(() => Object.fromEntries(cols.filter(c => c.display === 'bar').map(c => { const nums = values.map(r => r[c.i]).filter(v => typeof v === 'number'); return [c.id, c.format?.type === 'percent' && nums.every(n => n <= 1) ? 1 : Math.max(...nums, 0)]; })), [values, sheet]);
  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    let out = values.map((r, index) => ({ r, index })).filter(({ r }) => !q || cols.some(c => formatCell(r[c.i], c.format).toLowerCase().includes(q)));
    if (sort) out = [...out].sort((a, b) => { const x = a.r[sort.i], y = b.r[sort.i]; return sort.dir * (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })); });
    return out;
  }, [values, search, sort, sheet, block.columnIds]);
  const pages = Math.max(1, Math.ceil(list.length / size)), current = Math.min(page, pages), shown = list.slice((current - 1) * size, current * size);
  const open = index => canWrite && onSaveRow && setEditing({ index });
  const byId = id => allColumns(sheet).findIndex(c => c.id === id);
  return (
    <>
      <header className="wb-block-head">
        <h3>{block.title || sheet.name}</h3>
        <div className="wb-table-tools">
          <label className="wb-search"><Icon name="Search" size={15} /><input aria-label={`Search ${block.title || sheet.name}`} placeholder="Search" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} /></label>
          <IconButton icon="Download" title="Download as CSV" onClick={() => downloadText(`${block.title || sheet.name}.csv`, sheetCSV(cols, list.map(({ r }) => cols.map(c => formatCell(r[c.i], c.format)))))} />
          {canWrite && <button className="wb-btn primary" disabled={!onSaveRow} title={onSaveRow ? undefined : 'Adding rows works on the published page'} onClick={() => setEditing({ index: null })}><Icon name="Plus" size={15} /> New</button>}
        </div>
      </header>
      {block.view === 'list' ? (
        <ul className="wb-list">{shown.map(({ r, index }) => (
          <li key={index}><button type="button" disabled={!canWrite || !onSaveRow} onClick={() => open(index)}>
            <span className="wb-list-main"><b>{formatCell(r[byId(block.titleColumnId)] ?? r[0], allColumns(sheet)[byId(block.titleColumnId)]?.format)}</b>{block.subtitleColumnId && <small>{formatCell(r[byId(block.subtitleColumnId)], allColumns(sheet)[byId(block.subtitleColumnId)]?.format)}</small>}</span>
            {block.valueColumnId && <span className="wb-list-value">{(() => { const c = allColumns(sheet)[byId(block.valueColumnId)]; return c ? <Cell value={r[byId(block.valueColumnId)]} column={c} max={maxes[c.id]} /> : null; })()}</span>}
          </button></li>
        ))}</ul>
      ) : (
        <div className="wb-scroll">
          <table className="wb-table">
            <thead><tr>{cols.map(c => <th key={c.id} aria-sort={sort?.i === c.i ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}><button onClick={() => setSort(s => (s?.i === c.i ? (s.dir > 0 ? { i: c.i, dir: -1 } : null) : { i: c.i, dir: 1 }))}>{c.name}{sort?.i === c.i && <Icon name={sort.dir > 0 ? 'ArrowUp' : 'ArrowDown'} size={13} />}</button></th>)}</tr></thead>
            <tbody>{shown.map(({ r, index }) => (
              <tr key={index} className={canWrite && onSaveRow ? 'editable' : ''} onClick={() => open(index)} tabIndex={canWrite && onSaveRow ? 0 : undefined} onKeyDown={e => { if (e.key === 'Enter') open(index); }}>
                {cols.map(c => { const color = c.display === 'pill' ? '' : cellColor(r[c.i], c.rules); return <td key={c.id} className={`${typeof r[c.i] === 'number' ? 'num' : ''} ${color ? `tone-${color}` : ''}`}><Cell value={r[c.i]} column={c} max={maxes[c.id]} /></td>; })}
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {!list.length && <p className="wb-empty">{values.length ? 'No rows match your search.' : canWrite ? 'No rows yet. Press New to add the first one.' : 'There are no rows for you here yet.'}</p>}
      {pages > 1 && <div className="wb-pages"><button className="wb-btn" disabled={current === 1} onClick={() => setPage(current - 1)}>Previous</button><span>Page {current} of {pages}</span><button className="wb-btn" disabled={current === pages} onClick={() => setPage(current + 1)}>Next</button></div>}
      {editing && <RowForm sheet={sheet} row={editing.index == null ? null : { ...sheet.meta[editing.index], values: sheet.meta[editing.index].raw || sheet.rows[editing.index] }} me={me} onClose={() => setEditing(null)}
        onSave={async valuesIn => { const pos = editing.index == null ? Math.max(-1, ...sheet.meta.map(m => m.pos ?? -1)) + 1 : null; await onSaveRow(sheet, editing.index == null ? null : sheet.meta[editing.index], valuesIn, pos); setEditing(null); }} />}
    </>
  );
}
function RowForm({ sheet, row, me, onSave, onClose }) {
  const identity = sheet.columns.findIndex(c => c.id === sheet.access?.identityColumnId);
  const [values, setValues] = useState(() => sheet.columns.map((c, i) => row?.values[i] ?? (i === identity && me?.email ? me.email : ''))), [busy, setBusy] = useState(false), [error, setError] = useState('');
  return (
    <Modal title={row ? 'Edit row' : 'New row'} onClose={() => !busy && onClose()}>
      <form className="wb-form" onSubmit={async e => {
        e.preventDefault(); setError('');
        if (isPersonal(sheet) && !me?.full && !ownersFor(sheet, values).includes(emailKey(me?.email))) { setError(`Put your email (${me?.email}) in ${sheet.columns[identity]?.name}${sheet.access?.managerColumnId ? ' or the manager column' : ''}.`); return; }
        setBusy(true);
        try { await onSave(values.map(v => String(v ?? ''))); } catch (err) { setError(readableError(err)); setBusy(false); }
      }}>
        {sheet.columns.map((c, i) => c.formula ? null : (
          <Field key={c.id} label={c.name}>
            <input value={values[i]} type={c.format?.type === 'date' ? 'date' : 'text'} inputMode={['number', 'currency', 'percent'].includes(c.format?.type) ? 'decimal' : undefined} onChange={e => setValues(v => v.map((x, j) => (j === i ? e.target.value : x)))} autoFocus={i === 0} />
          </Field>
        ))}
        {row && <p className="wb-muted">Added by {row.by || 'unknown'}{row.at ? ` on ${formatCell(row.at, { type: 'datetime' })}` : ''}</p>}
        <ErrorMessage>{error}</ErrorMessage>
        <div className="modal-actions"><button type="button" className="wb-btn" onClick={onClose} disabled={busy}>Cancel</button><button className="wb-btn primary" disabled={busy}>{busy ? 'Saving' : row ? 'Save changes' : 'Add row'}</button></div>
      </form>
    </Modal>
  );
}

// ---------- Blocks ----------
// ctx: { wb, computed, onSaveRow, me, selectedId, onSelect, renderText } (the last three only in the editor)
export function BlockGrid({ blocks, ctx }) {
  return <div className="wb-grid">{blocks.map(b => <BlockView key={b.id} block={b} ctx={ctx} />)}</div>;
}
function BlockView({ block: b, ctx }) {
  const sheet = ctx.wb.sheets.find(s => s.id === b.sheetId);
  let body;
  if (b.type === 'section') body = <><header className="wb-block-head"><h3>{b.title}</h3></header>{b.children.length ? <BlockGrid blocks={b.children} ctx={ctx} /> : <p className="wb-empty">{ctx.onSelect ? 'Empty section. Select it and add blocks.' : ''}</p>}</>;
  else if (b.type === 'text') body = ctx.renderText?.(b) || <SafeHTML html={fillFormulas(b.html, ctx.wb)} />;
  else if (b.type === 'image') body = b.src ? <img src={b.src} alt={b.alt || ''} /> : <p className="wb-empty">{ctx.onSelect ? 'Add an image in the panel on the right.' : ''}</p>;
  else if (b.type === 'report') body = <ReportView block={b} result={b.teamResult || reportResult(b, ctx.wb, ctx.computed)} />;
  else if (b.type === 'table') body = sheet ? <TableView block={b} sheet={sheet} values={ctx.computed[sheet.id] || []} canWrite={ctx.onSelect ? (b.writeRoles || []).length > 0 : b.canWrite} onSaveRow={ctx.onSaveRow} me={ctx.me} /> : <p className="wb-empty">Choose a sheet for this table.</p>;
  const selectable = !!ctx.onSelect, selected = ctx.selectedId === b.id;
  return (
    <section className={`wb-block wb-${b.type} w-${b.width || 'full'} ${selected ? 'selected' : ''}`} style={blockStyle(b.style)}
      onClick={selectable ? e => { e.stopPropagation(); ctx.onSelect(b.id); } : undefined} data-block={b.id}>
      {body}
      {selectable && <span className="wb-access-note"><Icon name={(b.readRoles || []).includes('everyone') ? 'Users' : 'Lock'} size={13} />{(b.readRoles || []).includes('everyone') ? 'Everyone' : (b.readRoles || []).join(', ') || 'Admins only'}{b.type === 'table' && b.writeRoles?.length ? `, edit: ${b.writeRoles.join(', ')}` : ''}</span>}
    </section>
  );
}
export function Tabs({ tabs, active, onChange, extra }) {
  return <nav className="wb-tabs" role="tablist">{tabs.map(t => <button key={t.id} role="tab" aria-selected={active === t.id} className={active === t.id ? 'active' : ''} onClick={() => onChange(t.id)}>{t.label}</button>)}{extra}</nav>;
}

// A person's dashboard: their layout plus the rows they may read.
export default function DashboardView({ layout, rows, onSaveRow, me, header, banner }) {
  const [tab, setTab] = useState(layout.tabs[0]?.id);
  const wb = useMemo(() => ({ sheets: assembleSheets(layout, rows) }), [layout, rows]);
  const computed = useMemo(() => computeWorkbook(wb), [wb]);
  const active = layout.tabs.find(t => t.id === tab) || layout.tabs[0];
  return (
    <div className="wb-shell">
      {header}
      {banner}
      {layout.tabs.length > 1 && <Tabs active={active?.id} onChange={setTab} tabs={layout.tabs.map(t => ({ id: t.id, label: t.name }))} />}
      <main className="wb-page">{active ? <BlockGrid blocks={active.blocks} ctx={{ wb, computed, onSaveRow, me }} /> : <p className="wb-empty">Nothing here for {layout.viewer || 'you'} yet. Ask the admin to give you a role.</p>}</main>
    </div>
  );
}
// The published page: subscribes to the rows this person may read and saves rows they add or edit.
export function LiveDashboard({ publication, layout, user, header }) {
  const [rows, setRows] = useState({}), [error, setError] = useState('');
  const owner = publication.ownerUid, pid = publication.projectId;
  useEffect(() => {
    const stops = layout.sheets.map(s => watchRows(owner, pid, s, layout.full, list => setRows(r => ({ ...r, [s.id]: list })), e => setError(readableError(e))));
    return () => stops.forEach(stop => stop());
  }, [owner, pid, layout]);
  if (layout.version !== 2) return <div className="wb-shell">{header}<p className="wb-empty">This dashboard was published with an older version. Ask the owner to publish it again.</p></div>;
  return <DashboardView layout={layout} rows={rows} me={{ email: user?.email, full: layout.full }} header={header} banner={error && <ErrorMessage>{error}</ErrorMessage>}
    onSaveRow={(sheet, row, values, pos) => saveRow(owner, pid, sheet, row, values, pos)} />;
}
