import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { loadProject, saveProject, publishWorkbook, getProjectSharing, updateSharing } from './firebase';
import { readableError } from './model';
import { Icon, IconButton, Logo, Modal, Field, ErrorMessage, Spinner } from './ui';
import { emailList, emailKey } from './collaboration';
import {
  isWorkbook, readUpload, addUploads, refreshSheet, computeWorkbook, recipientView, reportResult, peopleInWorkbook, accessSummary,
  formatCell, cellColor, colLetter, rawCell, textBlock, reportBlock, sheetCSV, downloadText,
  FORMATS, CURRENCIES, RULE_OPS, RULE_COLORS, METRICS, CHARTS,
} from './workbook.js';
import WorkbookView, { ReportView, Tabs } from './WorkbookView';
import { uid } from './model';

const ACCEPT = '.csv,.tsv,.txt,.xlsx';
export const publishedLink = id => `${location.origin}${location.pathname}#/view/${id}`;

// Opens a project and picks the right editor: workbooks here, older canvas projects in the legacy editor.
export function ProjectSwitch({ Legacy, ...props }) {
  const [project, setProject] = useState(null), [error, setError] = useState('');
  useEffect(() => { loadProject(props.ownerUid, props.id).then(setProject).catch(e => setError(readableError(e))); }, [props.ownerUid, props.id]);
  if (error) return <div className="load-error"><Logo /><h1>Couldn’t open this project</h1><ErrorMessage>{error}</ErrorMessage><button className="btn" onClick={props.onExit}>Back to projects</button></div>;
  if (!project) return <Spinner text="Opening your dashboard…" />;
  const board = JSON.parse(project.boardJson);
  return isWorkbook(board) ? <WorkbookEditor {...props} project={project} initial={board} /> : <Legacy {...props} />;
}

export default function WorkbookEditor({ project, initial, ownerUid, id, sessionId, user, notify, onExit }) {
  const [wb, setWb] = useState(initial), [dirty, setDirty] = useState(false), [busy, setBusy] = useState(''), [error, setError] = useState('');
  const [tab, setTab] = useState('dashboard'), [preview, setPreview] = useState(''), [sharing, setSharing] = useState(null), [publicationId, setPublicationId] = useState(project.publicationId);
  const [panel, setPanel] = useState(null), [pendingRefresh, setPendingRefresh] = useState(null), [modal, setModal] = useState(null);
  const upload = useRef(), reupload = useRef(), wbRef = useRef(wb);
  wbRef.current = wb;
  const computed = useMemo(() => computeWorkbook(wb), [wb.sheets]);
  const people = useMemo(() => peopleInWorkbook(wb, computed), [wb.sheets, computed]);
  const isOwner = user.uid === ownerUid;
  useEffect(() => { getProjectSharing(ownerUid, id).then(setSharing).catch(e => setError(readableError(e))); }, [ownerUid, id]);
  useEffect(() => {
    const leave = e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
    addEventListener('beforeunload', leave);
    return () => removeEventListener('beforeunload', leave);
  }, [dirty]);
  useEffect(() => {
    const key = e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); } };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  });
  const change = fn => { setWb(prev => fn(prev)); setDirty(true); };
  const setSheet = (sheetId, fn) => change(w => ({ ...w, sheets: w.sheets.map(s => (s.id === sheetId ? fn(s) : s)) }));
  const setBlock = (blockId, patch) => change(w => ({ ...w, page: w.page.map(b => (b.id === blockId ? { ...b, ...patch } : b)) }));
  const run = async (label, task) => { setBusy(label); setError(''); try { return await task(); } catch (e) { setError(readableError(e)); } finally { setBusy(''); } };
  const save = () => run('Saving…', async () => { const snapshot = wbRef.current; await saveProject(ownerUid, id, snapshot, sessionId); if (wbRef.current === snapshot) setDirty(false); notify('Saved.'); return true; });
  const publish = () => run('Publishing…', async () => {
    if (dirty) { await saveProject(ownerUid, id, wbRef.current, sessionId); setDirty(false); }
    const result = await publishWorkbook(ownerUid, id, wbRef.current, publicationId);
    setPublicationId(result.id);
    setModal({ type: 'notify', recipients: result.recipients });
  });
  const addFiles = files => run('Reading files…', async () => {
    const uploads = (await Promise.all([...files].map(readUpload))).flat();
    if (!uploads.length) throw Error('No sheets with data were found in those files.');
    const next = addUploads(wbRef.current, uploads);
    setWb(next); setDirty(true); setTab(next.sheets[wbRef.current.sheets.length].id);
    notify(`Added ${uploads.length} ${uploads.length === 1 ? 'sheet' : 'sheets'}.`);
  });
  const refreshFrom = (sheet, file) => run('Reading file…', async () => {
    const uploads = await readUpload(file), match = uploads.find(u => u.name.toLowerCase() === sheet.name.toLowerCase()) || uploads[0];
    if (!match) throw Error('That file has no data.');
    setPendingRefresh({ sheetId: sheet.id, ...refreshSheet(sheet, match) });
  });
  const sheet = wb.sheets.find(s => s.id === tab);
  const previewView = useMemo(() => (preview ? recipientView(wb, preview, { full: !!sharing?.editorEmails.includes(preview) || preview === emailKey(user.email), computed }) : null), [preview, wb, computed, sharing]);
  const invited = new Set([...(sharing?.viewerEmails || []), ...(sharing?.editorEmails || [])]);
  const previewChoices = [...new Set([...invited, ...people])].sort();

  const header = (
    <header className="wb-topbar">
      <IconButton icon="ArrowLeft" title="Back to projects" onClick={() => (!dirty || confirm('Leave without saving your changes?')) && onExit()} />
      <input className="wb-title" aria-label="Dashboard name" value={wb.name} maxLength={100} onChange={e => change(w => ({ ...w, name: e.target.value }))} />
      <span className="wb-status">{busy || (dirty ? 'Unsaved changes' : 'All changes saved')}</span>
      <label className="wb-preview-select"><Icon name="Eye" size={16} /><select aria-label="Preview as" value={preview} onChange={e => setPreview(e.target.value)}><option value="">Preview as…</option>{previewChoices.map(e => <option key={e} value={e}>{e}{invited.has(e) ? '' : ' (not invited)'}</option>)}</select></label>
      <button className="btn subtle" onClick={() => setModal({ type: 'share' })}><Icon name="Users" size={16} /> Share{sharing ? ` (${invited.size})` : ''}</button>
      <button className="btn" disabled={!!busy || !dirty} onClick={save}><Icon name="Save" size={16} /> Save</button>
      <button className="btn primary" disabled={!!busy} onClick={publish}><Icon name="Send" size={16} /> {publicationId ? 'Republish' : 'Publish'}</button>
      {publicationId && <IconButton icon="Mail" title="Notify your team" onClick={() => setModal({ type: 'notify', recipients: [...invited] })} />}
      {publicationId && <IconButton icon="ExternalLink" title="Open published dashboard" onClick={() => window.open(publishedLink(publicationId), '_blank', 'noopener')} />}
    </header>
  );
  if (previewView) return <WorkbookView key={preview} view={previewView} header={header} banner={<div className="wb-banner"><Icon name="Eye" size={16} /> Previewing as <b>{preview}</b>{previewView.full ? ' (editor: sees everything)' : ''}{!invited.has(preview) && <span className="wb-warn"> — not invited yet, so they can’t open it</span>}<button className="btn subtle" onClick={() => setPreview('')}>Back to editing</button></div>} />;

  return (
    <div className="wb-shell">
      {header}
      <ErrorMessage>{error}</ErrorMessage>
      <Tabs active={sheet ? tab : 'dashboard'} onChange={id => { setTab(id); setPanel(null); }} tabs={[{ id: 'dashboard', label: 'Dashboard', icon: 'LayoutDashboard' }, ...wb.sheets.map(s => ({ id: s.id, label: s.name, icon: s.access?.identityColumnId ? 'Lock' : 'FileSpreadsheet' }))]}
        extra={<button className="wb-tab-add" onClick={() => upload.current.click()}><Icon name="Upload" size={15} /> Upload CSV / Excel</button>} />
      <input ref={upload} type="file" hidden multiple accept={ACCEPT} onChange={e => { addFiles(e.target.files); e.target.value = ''; }} />
      <input ref={reupload} type="file" hidden accept={ACCEPT} onChange={e => { if (sheet && e.target.files[0]) refreshFrom(sheet, e.target.files[0]); e.target.value = ''; }} />
      <div className="wb-workspace">
        <main className="wb-page">
          {sheet ? <SheetEditor sheet={sheet} values={computed[sheet.id]} setSheet={fn => setSheet(sheet.id, fn)} openPanel={setPanel} onReupload={() => reupload.current.click()} onDelete={() => setModal({ type: 'delete', sheet })} />
            : <PageEditor wb={wb} computed={computed} change={change} setBlock={setBlock} onUpload={() => upload.current.click()} />}
        </main>
        {sheet && panel?.type === 'column' && sheet.columns.some(c => c.id === panel.columnId) && <ColumnPanel sheet={sheet} column={sheet.columns.find(c => c.id === panel.columnId)} setSheet={fn => setSheet(sheet.id, fn)} onClose={() => setPanel(null)} />}
        {sheet && panel?.type === 'access' && <AccessPanel sheet={sheet} values={computed[sheet.id]} setSheet={fn => setSheet(sheet.id, fn)} onClose={() => setPanel(null)} invited={invited} onInvite={() => setModal({ type: 'share' })} />}
      </div>
      {pendingRefresh && <RefreshModal pending={pendingRefresh} onClose={() => setPendingRefresh(null)} onApply={() => { setSheet(pendingRefresh.sheetId, () => pendingRefresh.sheet); setPendingRefresh(null); notify('Sheet updated. Publish again to send it to your team.'); }} />}
      {modal?.type === 'share' && sharing && <ShareModal sharing={sharing} people={people} isOwner={isOwner} onClose={() => setModal(null)} onSave={async value => { const next = await updateSharing(ownerUid, id, value); setSharing(next); setModal(null); notify(publicationId ? 'Sharing saved. Republish so new people get their view.' : 'Sharing saved.'); }} />}
      {modal?.type === 'notify' && <NotifyModal name={wb.name} link={publishedLink(publicationId)} recipients={modal.recipients} user={user} onClose={() => setModal(null)} />}
      {modal?.type === 'delete' && <Modal title={`Delete “${modal.sheet.name}”?`} onClose={() => setModal(null)}><p>The sheet and its data are removed from this dashboard when you save. Reports that use it will show a warning.</p><div className="modal-actions"><button className="btn" onClick={() => setModal(null)}>Keep sheet</button><button className="btn danger filled" onClick={() => { change(w => ({ ...w, sheets: w.sheets.filter(s => s.id !== modal.sheet.id) })); setTab('dashboard'); setModal(null); }}>Delete sheet</button></div></Modal>}
    </div>
  );
}

// ---------- Dashboard page ----------
function PageEditor({ wb, computed, change, setBlock, onUpload }) {
  const move = (i, d) => change(w => { const page = [...w.page]; [page[i], page[i + d]] = [page[i + d], page[i]]; return { ...w, page }; });
  return (
    <div className="wb-blocks editing">
      {!wb.sheets.length && <section className="wb-start"><Icon name="FileSpreadsheet" size={30} /><h2>Start with your data</h2><p>Upload one or more CSV or Excel files. Each file (and each Excel tab) becomes a sheet.</p><button className="btn primary" onClick={onUpload}><Icon name="Upload" size={16} /> Upload files</button></section>}
      {wb.page.map((b, i) => (
        <div key={b.id} className={`wb-block-edit ${b.type}`}>
          <div className="wb-block-tools">
            <span>{b.type === 'text' ? 'Text' : 'Report'}</span>
            <IconButton icon="ArrowUp" title="Move up" disabled={i === 0} onClick={() => move(i, -1)} />
            <IconButton icon="ArrowDown" title="Move down" disabled={i === wb.page.length - 1} onClick={() => move(i, 1)} />
            <IconButton icon="Trash2" title="Delete block" onClick={() => change(w => ({ ...w, page: w.page.filter(x => x.id !== b.id) }))} />
          </div>
          {b.type === 'text' ? <TextEdit html={b.html} onChange={html => setBlock(b.id, { html })} /> : <ReportEdit block={b} wb={wb} computed={computed} set={patch => setBlock(b.id, patch)} />}
        </div>
      ))}
      <div className="wb-add-row">
        <button className="btn" onClick={() => change(w => ({ ...w, page: [...w.page, textBlock()] }))}><Icon name="Type" size={16} /> Add text</button>
        <button className="btn" disabled={!wb.sheets.length} onClick={() => change(w => ({ ...w, page: [...w.page, reportBlock(w.sheets[0])] }))}><Icon name="BarChart3" size={16} /> Add report</button>
      </div>
    </div>
  );
}
function TextEdit({ html, onChange }) {
  const cb = useRef(onChange);
  cb.current = onChange;
  const editor = useEditor({ immediatelyRender: false, extensions: [StarterKit.configure({ link: { openOnClick: false, autolink: true, defaultProtocol: 'https' } })], content: html, onUpdate: ({ editor }) => cb.current(editor.getHTML()), shouldRerenderOnTransaction: true });
  if (!editor) return null;
  const tool = (icon, title, active, run) => <IconButton icon={icon} title={title} active={active} onMouseDown={e => e.preventDefault()} onClick={run} />;
  return (
    <div className="wb-text wb-text-edit">
      <div className="wb-text-tools">
        {tool('Heading2', 'Heading', editor.isActive('heading', { level: 2 }), () => editor.chain().focus().toggleHeading({ level: 2 }).run())}
        {tool('Bold', 'Bold', editor.isActive('bold'), () => editor.chain().focus().toggleBold().run())}
        {tool('Italic', 'Italic', editor.isActive('italic'), () => editor.chain().focus().toggleItalic().run())}
        {tool('List', 'Bulleted list', editor.isActive('bulletList'), () => editor.chain().focus().toggleBulletList().run())}
        {tool('ListOrdered', 'Numbered list', editor.isActive('orderedList'), () => editor.chain().focus().toggleOrderedList().run())}
      </div>
      <EditorContent editor={editor} className="rich-display" />
    </div>
  );
}
function ReportEdit({ block, wb, computed, set }) {
  const sheet = wb.sheets.find(s => s.id === block.sheetId), cols = sheet?.columns || [];
  return (
    <div className="wb-report-edit">
      <div className="wb-report-form">
        <Field label="Title"><input value={block.title} maxLength={80} onChange={e => set({ title: e.target.value })} /></Field>
        <Field label="Sheet"><select value={block.sheetId} onChange={e => set({ sheetId: e.target.value, columnId: '', groupById: '' })}><option value="">Choose sheet</option>{wb.sheets.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <Field label="Show as"><select value={block.chart} onChange={e => set({ chart: e.target.value })}>{Object.entries(CHARTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Calculate"><select value={block.metric} onChange={e => set({ metric: e.target.value })}>{Object.entries(METRICS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        {block.metric !== 'count' && <Field label="Of column"><select value={block.columnId} onChange={e => set({ columnId: e.target.value })}><option value="">Choose column</option>{cols.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>}
        {block.chart !== 'card' && <Field label="Group by"><select value={block.groupById} onChange={e => set({ groupById: e.target.value })}><option value="">Choose column</option>{cols.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>}
        <Field label="Rows used" hint={block.scope === 'team' ? 'Everyone sees this total across ALL rows, including rows they can’t open.' : 'Each person sees this worked out from their own rows.'}><select value={block.scope} onChange={e => set({ scope: e.target.value })}><option value="mine">Viewer’s own rows</option><option value="team">Whole team (all rows)</option></select></Field>
      </div>
      <ReportView block={{ ...block, result: reportResult(block, wb, computed, null) }} />
    </div>
  );
}

// ---------- Sheet grid ----------
const PAGE = 100;
function SheetEditor({ sheet, values, setSheet, openPanel, onReupload, onDelete }) {
  const [page, setPage] = useState(1), [sel, setSel] = useState(null), [bar, setBar] = useState(null);
  const pages = Math.max(1, Math.ceil(sheet.rows.length / PAGE)), current = Math.min(page, pages), start = (current - 1) * PAGE;
  const setCell = (r, c, v) => setSheet(s => ({ ...s, rows: s.rows.map((row, i) => (i === r ? row.map((x, j) => (j === c ? v : x)) : row)) }));
  const summary = accessSummary(sheet, values);
  const selColumn = sel && sheet.columns[sel.c], selRaw = sel ? rawCell(sheet, sel.r, sel.c) : '';
  return (
    <div className="wb-sheet">
      <div className="wb-sheet-tools">
        <input className="wb-sheet-name" aria-label="Sheet name" value={sheet.name} maxLength={60} onChange={e => setSheet(s => ({ ...s, name: e.target.value }))} title="Formulas from other sheets refer to this name" />
        <button className={`wb-access-chip ${summary.mode}`} onClick={() => openPanel({ type: 'access' })}><Icon name={summary.mode === 'personal' ? 'Lock' : 'Users'} size={15} />{summary.mode === 'personal' ? `Own rows only · ${summary.people} people${summary.orphanRows ? ` · ${summary.orphanRows} rows without email` : ''}` : 'Everyone sees all rows'}{sheet.access?.hideSheet ? ' · hidden from team' : ''}</button>
        <span className="wb-spacer" />
        <button className="btn subtle" onClick={onReupload} title="Upload a newer version of this file. Formulas, formats and access settings are kept."><Icon name="RefreshCw" size={16} /> Re-upload</button>
        <IconButton icon="Download" title="Download as CSV" onClick={() => downloadText(`${sheet.name}.csv`, sheetCSV({ columns: sheet.columns, rows: sheet.rows.map((_, r) => sheet.columns.map((_, c) => rawCell(sheet, r, c))) }))} />
        <IconButton icon="Trash2" title="Delete sheet" onClick={onDelete} />
      </div>
      <div className="wb-formula-bar">
        <span>{sel ? `${colLetter(sel.c)}${sel.r + 2}` : ''}</span><Icon name="Sigma" size={15} />
        <input aria-label="Cell contents" disabled={!sel || !!selColumn?.formula} placeholder={sel ? '' : 'Select a cell. Start with = for a formula, e.g. =SUM(D2:D20)'}
          value={bar ?? (selColumn?.formula ? `${selRaw}   (calculated column — change it in column settings)` : selRaw)}
          onChange={e => setBar(e.target.value)} onBlur={() => { if (bar !== null && sel) setCell(sel.r, sel.c, bar); setBar(null); }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setBar(null); }} />
      </div>
      <div className="wb-scroll grid">
        <table className="wb-grid">
          <thead>
            <tr><th className="corner" />{sheet.columns.map((c, i) => <th key={c.id}><button onClick={() => openPanel({ type: 'column', columnId: c.id })} title="Column settings"><small>{colLetter(i)}{c.formula ? ' · ƒ' : ''}{sheet.access?.hiddenColumnIds?.includes(c.id) ? ' · hidden' : ''}</small>{c.name}</button></th>)}
              <th className="add"><IconButton icon="Plus" title="Add column" onClick={() => setSheet(s => ({ ...s, columns: [...s.columns, { id: uid(), name: `Column ${s.columns.length + 1}`, format: { type: 'auto' }, rules: [] }], rows: s.rows.map(r => [...r, '']) }))} /></th></tr>
          </thead>
          <tbody>
            {sheet.rows.slice(start, start + PAGE).map((row, k) => {
              const r = start + k;
              return <tr key={r}><th className="rownum">{r + 2}<button title={`Delete row ${r + 2}`} aria-label={`Delete row ${r + 2}`} onClick={() => setSheet(s => ({ ...s, rows: s.rows.filter((_, i) => i !== r) }))}>×</button></th>
                {sheet.columns.map((c, j) => <Cell key={c.id} r={r} c={j} raw={rawCell(sheet, r, j)} value={values[r]?.[j]} column={c} selected={sel?.r === r && sel?.c === j} onSelect={() => setSel({ r, c: j })} onCommit={v => setCell(r, j, v)} />)}<td /></tr>;
            })}
          </tbody>
        </table>
        {!sheet.rows.length && <p className="wb-empty">No rows yet.</p>}
      </div>
      <div className="wb-pages">
        <button className="btn subtle" onClick={() => { setSheet(s => ({ ...s, rows: [...s.rows, s.columns.map(() => '')] })); setPage(Math.ceil((sheet.rows.length + 1) / PAGE)); }}><Icon name="Plus" size={16} /> Add row</button>
        <span className="wb-spacer" />
        {pages > 1 && <><button className="btn subtle" disabled={current === 1} onClick={() => setPage(current - 1)}>Previous</button><span>Rows {start + 2}–{Math.min(start + PAGE, sheet.rows.length) + 1} of {sheet.rows.length}</span><button className="btn subtle" disabled={current === pages} onClick={() => setPage(current + 1)}>Next</button></>}
      </div>
    </div>
  );
}
function Cell({ r, c, raw, value, column, selected, onSelect, onCommit }) {
  const [draft, setDraft] = useState(null), cancel = useRef(false), calculated = !!column.formula, isError = typeof value === 'string' && /^#[A-Z/0!?]+[!?]?$/.test(value) && String(raw).startsWith('=');
  return (
    <td className={`${selected ? 'selected' : ''} ${calculated ? 'calc' : ''} ${typeof value === 'number' ? 'num' : ''} ${isError ? 'err' : ''}`} style={{ background: cellColor(value, column.rules) || undefined }}>
      <input data-cell={`${r}:${c}`} aria-label={`${colLetter(c)}${r + 2}`} readOnly={calculated} value={draft ?? formatCell(value, column.format)} title={String(raw).startsWith('=') ? raw : undefined}
        onFocus={() => { onSelect(); if (!calculated) setDraft(raw); }} onChange={e => setDraft(e.target.value)}
        onBlur={() => { if (!cancel.current && draft !== null && draft !== raw) onCommit(draft); cancel.current = false; setDraft(null); }}
        onKeyDown={e => {
          if (e.key === 'Escape') { cancel.current = true; e.currentTarget.blur(); }
          if (e.key === 'Enter') { e.preventDefault(); const next = document.querySelector(`[data-cell="${r + (e.shiftKey ? -1 : 1)}:${c}"]`); e.currentTarget.blur(); next?.focus(); }
        }} />
    </td>
  );
}

// ---------- Side panels ----------
function Panel({ title, onClose, children }) {
  return <aside className="wb-panel"><header><h3>{title}</h3><IconButton icon="X" title="Close" onClick={onClose} /></header>{children}</aside>;
}
function ColumnPanel({ sheet, column, setSheet, onClose }) {
  const set = patch => setSheet(s => ({ ...s, columns: s.columns.map(c => (c.id === column.id ? { ...c, ...patch } : c)) }));
  const format = column.format || { type: 'auto' }, rules = column.rules || [], index = sheet.columns.indexOf(column);
  return (
    <Panel title={`Column ${colLetter(index)}`} onClose={onClose}>
      <Field label="Name"><input value={column.name} maxLength={80} onChange={e => set({ name: e.target.value })} /></Field>
      <Field label="Format"><select value={format.type} onChange={e => set({ format: { ...format, type: e.target.value } })}>{Object.entries(FORMATS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      {['number', 'currency', 'percent'].includes(format.type) && <Field label="Decimal places"><input type="number" min="0" max="6" value={format.decimals ?? ''} placeholder="Auto" onChange={e => set({ format: { ...format, decimals: e.target.value === '' ? undefined : Math.max(0, Math.min(6, Math.floor(+e.target.value))) } })} /></Field>}
      {format.type === 'currency' && <Field label="Currency"><select value={format.currency || 'INR'} onChange={e => set({ format: { ...format, currency: e.target.value } })}>{CURRENCIES.map(c => <option key={c}>{c}</option>)}</select></Field>}
      <Field label="Calculated column" hint={`Write the formula for the first row (row 2), e.g. =D2*E2. It fills down every row and is kept when you re-upload the file. Leave empty for normal cells.`}>
        <input value={column.formula || ''} placeholder="=D2*E2" onChange={e => set({ formula: e.target.value.trim() ? (e.target.value.startsWith('=') ? e.target.value : '=' + e.target.value) : undefined })} />
      </Field>
      <h4>Colour rules</h4>
      <p className="property-hint">The first matching rule colours the cell.</p>
      {rules.map((rule, i) => (
        <div className="wb-rule" key={i}>
          <select aria-label="Condition" value={rule.op} onChange={e => set({ rules: rules.map((x, j) => (j === i ? { ...x, op: e.target.value } : x)) })}>{Object.entries(RULE_OPS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          {rule.op !== 'empty' && <input aria-label="Value" value={rule.value ?? ''} onChange={e => set({ rules: rules.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })} />}
          <select aria-label="Colour" value={rule.color} onChange={e => set({ rules: rules.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)) })} style={{ background: RULE_COLORS[rule.color] }}>{Object.keys(RULE_COLORS).map(k => <option key={k} value={k}>{k}</option>)}</select>
          <IconButton icon="X" title="Remove rule" onClick={() => set({ rules: rules.filter((_, j) => j !== i) })} />
        </div>
      ))}
      <button className="btn subtle" onClick={() => set({ rules: [...rules, { op: '<', value: '0', color: 'red' }] })}><Icon name="Plus" size={15} /> Add rule</button>
      <hr />
      <button className="btn danger" onClick={() => { if (confirm(`Delete column “${column.name}”? Formulas that point at later columns are not adjusted.`)) { setSheet(s => ({ ...s, columns: s.columns.filter((_, i) => i !== index), rows: s.rows.map(r => r.filter((_, i) => i !== index)), access: { ...s.access, identityColumnId: s.access?.identityColumnId === column.id ? '' : s.access?.identityColumnId, managerColumnId: s.access?.managerColumnId === column.id ? '' : s.access?.managerColumnId } })); onClose(); } }}><Icon name="Trash2" size={15} /> Delete column</button>
    </Panel>
  );
}
function AccessPanel({ sheet, values, setSheet, onClose, invited, onInvite }) {
  const access = sheet.access || {}, set = patch => setSheet(s => ({ ...s, access: { ...access, ...patch } }));
  const summary = accessSummary(sheet, values), owners = new Set();
  if (access.identityColumnId) values.forEach(r => { const i = sheet.columns.findIndex(c => c.id === access.identityColumnId), m = sheet.columns.findIndex(c => c.id === access.managerColumnId); emailList([r[i], m >= 0 ? r[m] : ''].join(',')).forEach(e => owners.add(e)); });
  const missing = [...owners].filter(e => e.includes('@') && !invited.has(e));
  return (
    <Panel title="Who sees what" onClose={onClose}>
      <Field label="Identity column (email)" hint="Each person sees only rows with their sign-in email here. Leave empty to show every row to everyone invited."><select value={access.identityColumnId || ''} onChange={e => set({ identityColumnId: e.target.value })}><option value="">Everyone sees all rows</option>{sheet.columns.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      {access.identityColumnId && <Field label="Manager column (optional)" hint="People named here also see these rows, so a team lead sees their whole team. Several emails can be separated by commas."><select value={access.managerColumnId || ''} onChange={e => set({ managerColumnId: e.target.value })}><option value="">No manager column</option>{sheet.columns.filter(c => c.id !== access.identityColumnId).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>}
      {access.identityColumnId && <p className="wb-note">{summary.people} people have rows here.{summary.orphanRows ? ` ${summary.orphanRows} rows have no valid email: only you and editors see them.` : ''}</p>}
      {missing.length > 0 && <p className="wb-note warn">{missing.length} of them aren’t invited yet. <button className="text-button" onClick={onInvite}>Open Share</button></p>}
      <h4>Hide columns from the team</h4>
      <p className="property-hint">You and editors still see them. Values are removed before publishing, not just hidden.</p>
      <div className="wb-checks">{sheet.columns.map(c => <label key={c.id}><input type="checkbox" checked={(access.hiddenColumnIds || []).includes(c.id)} onChange={e => set({ hiddenColumnIds: e.target.checked ? [...(access.hiddenColumnIds || []), c.id] : (access.hiddenColumnIds || []).filter(x => x !== c.id) })} /> {c.name}</label>)}</div>
      <label className="wb-check-line"><input type="checkbox" checked={!!access.hideSheet} onChange={e => set({ hideSheet: e.target.checked })} /> Hide this whole sheet from the team (for lookup tables used by formulas)</label>
    </Panel>
  );
}

// ---------- Modals ----------
function RefreshModal({ pending, onApply, onClose }) {
  const s = pending.summary;
  return (
    <Modal title="Update this sheet?" onClose={onClose}>
      <ul className="wb-diff">
        <li><b>{s.before}</b> → <b>{s.after}</b> rows</li>
        <li className="add">+{s.added} new</li><li className="chg">{s.changed} changed</li><li className="del">−{s.removed} removed</li>
      </ul>
      <p className="property-hint">Rows are matched by the first column. Formulas, formats, colour rules and access settings are kept.</p>
      {s.newColumns.length > 0 && <p className="wb-note">New columns: {s.newColumns.join(', ')}</p>}
      {s.missingColumns.length > 0 && <p className="wb-note warn">Not in the new file (kept, but empty): {s.missingColumns.join(', ')}</p>}
      <div className="modal-actions"><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={onApply}>Update sheet</button></div>
    </Modal>
  );
}
function ShareModal({ sharing, people, isOwner, onSave, onClose }) {
  const [viewers, setViewers] = useState(sharing.viewerEmails.join(', ')), [editors, setEditors] = useState(sharing.editorEmails.join(', ')), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const current = new Set([...emailList(viewers), ...emailList(editors)]), missing = people.filter(e => !current.has(e));
  return (
    <Modal title="Share with your team" onClose={() => !busy && onClose()}>
      <form onSubmit={async e => { e.preventDefault(); setBusy(true); setError(''); try { await onSave({ audience: 'emails', viewerEmails: viewers, editorEmails: editors }); } catch (err) { setError(readableError(err)); } finally { setBusy(false); } }}>
        <p className="muted">Only these emails can open the dashboard after signing in. Nothing is public.</p>
        <Field label="Team members (viewers)" hint="They see only the rows their email can see."><textarea rows={5} disabled={!isOwner} value={viewers} onChange={e => setViewers(e.target.value)} /></Field>
        {missing.length > 0 && isOwner && <button type="button" className="btn subtle" onClick={() => setViewers([...emailList(viewers), ...missing].join(', '))}><Icon name="Plus" size={15} /> Add {missing.length} {missing.length === 1 ? 'person' : 'people'} found in your sheets</button>}
        <Field label="Editors" hint="Editors see every row and can change the dashboard."><textarea rows={2} disabled={!isOwner} value={editors} onChange={e => setEditors(e.target.value)} /></Field>
        <p className="property-hint">{current.size} of 80 people. {isOwner ? '' : 'Only the owner can change who has access.'}</p>
        <ErrorMessage>{error}</ErrorMessage>
        <div className="modal-actions"><button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>{isOwner && <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>}</div>
      </form>
    </Modal>
  );
}
function NotifyModal({ name, link, recipients, user, onClose }) {
  const [copied, setCopied] = useState(false);
  const subject = `${name} is updated`, body = `Hi,\n\n${name} has been updated. Open it here and sign in with your work email to see your data:\n${link}\n\nThanks,\n${user.displayName || ''}`;
  const mailto = `mailto:?bcc=${encodeURIComponent(recipients.join(','))}&subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  return (
    <Modal title="Published. Tell your team?" onClose={onClose}>
      <p className="muted">{recipients.length} {recipients.length === 1 ? 'person has' : 'people have'} their own view ready.</p>
      <Field label="Link"><input readOnly value={link} onFocus={e => e.target.select()} /></Field>
      <div className="modal-actions">
        <button className="btn" onClick={async () => { await navigator.clipboard.writeText(`${subject}\n\n${body}\n\nTo: ${recipients.join(', ')}`); setCopied(true); }}><Icon name="Copy" size={15} /> {copied ? 'Copied' : 'Copy message'}</button>
        <a className="btn primary" href={mailto}><Icon name="Mail" size={15} /> Email the team</a>
      </div>
      <p className="property-hint">Opens your email app with everyone in BCC. If the list is long, use Copy message instead.</p>
    </Modal>
  );
}
