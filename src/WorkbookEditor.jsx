import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { TextStyleKit } from '@tiptap/extension-text-style';
import Highlight from '@tiptap/extension-highlight';
import { loadProject, saveWorkbook, loadWorkbookRows, publishWorkbook, getProjectSharing, updateSharing, uploadImage } from './firebase';
import { readableError, uid, safeImageUrl } from './model';
import { Icon, IconButton, Logo, Modal, Field, ErrorMessage, Spinner } from './ui';
import { emailKey } from './collaboration';
import {
  isWorkbook, upgradeWorkbook, readUpload, addUploads, refreshSheet, blankSheet, computeWorkbook, recipientLayout, previewRows, accessSummary,
  formatCell, cellColor, colLetter, rawCell, allColumns, sheetCSV, downloadText, cleanPeople, validatePeople, sharingFromPeople, allRoles,
  textBlock, imageBlock, sectionBlock, tableBlock, reportBlock, activityBlock, newTab, updateBlock, removeBlock, insertBlock, moveBlock, shiftBlock, findBlock, walk, blockLabel,
  effectiveAccess, layoutTooLarge, EVERYONE, FORMATS, CURRENCIES, RULE_OPS, RULE_COLORS, METRICS, CHARTS, PERIODS, WIDTHS, CELL_DISPLAYS, STYLE_FIELDS,
} from './workbook.js';
import DashboardView, { BlockGrid } from './WorkbookView';
import { PeopleEditor } from './People';

const ACCEPT = '.csv,.tsv,.txt,.xlsx';
const ICONS = { section: 'Square', text: 'Type', table: 'Table2', report: 'BarChart3', image: 'Image' };
export const publishedLink = id => `${location.origin}${location.pathname}#/view/${id}`;
const guideLink = `${location.pathname}#/formulas`;

// Opens a project and picks the editor: dashboards here, older canvas projects in the canvas editor.
export function ProjectSwitch({ Legacy, ...props }) {
  const [state, setState] = useState(null), [error, setError] = useState('');
  useEffect(() => {
    (async () => {
      const project = await loadProject(props.ownerUid, props.id), board = JSON.parse(project.boardJson);
      if (!isWorkbook(board)) return setState({ legacy: true });
      let wb = upgradeWorkbook(board);
      if (!wb.people.length) { const s = await getProjectSharing(props.ownerUid, props.id); wb = { ...wb, people: cleanPeople([...s.viewerEmails.map(email => ({ email })), ...s.editorEmails.map(email => ({ email, admin: true }))]) }; }
      setState({ project, ...(await loadWorkbookRows(props.ownerUid, props.id, wb)) });
    })().catch(e => setError(readableError(e)));
  }, [props.ownerUid, props.id]);
  if (error) return <div className="load-error"><Logo /><h1>Couldn’t open this project</h1><ErrorMessage>{error}</ErrorMessage><button className="btn" onClick={props.onExit}>Back to projects</button></div>;
  if (!state) return <Spinner text="Opening your dashboard" />;
  return state.legacy ? <Legacy {...props} /> : <WorkbookEditor {...props} project={state.project} initial={state.wb} loaded={state.loaded} />;
}

export default function WorkbookEditor({ project, initial, loaded, ownerUid, id, sessionId, user, notify, onExit }) {
  const [wb, setWb] = useState(initial), [dirty, setDirty] = useState(false), [busy, setBusy] = useState(''), [error, setError] = useState('');
  const [view, setView] = useState('pages'), [tabId, setTabId] = useState(initial.tabs[0]?.id), [selected, setSelected] = useState(null);
  const [sheetId, setSheetId] = useState(initial.sheets[0]?.id), [dataPanel, setDataPanel] = useState(null), [pendingRefresh, setPendingRefresh] = useState(null), [modal, setModal] = useState(null);
  const [preview, setPreview] = useState(''), [publicationId, setPublicationId] = useState(project.publicationId);
  const wbRef = useRef(wb), loadedRef = useRef(loaded), upload = useRef(), reupload = useRef();
  wbRef.current = wb;
  const isOwner = user.uid === ownerUid, myEmail = emailKey(user.email);
  const computed = useMemo(() => computeWorkbook(wb), [wb.sheets]);
  const roles = useMemo(() => allRoles(wb), [wb.people]);
  useEffect(() => { const leave = e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } }; addEventListener('beforeunload', leave); return () => removeEventListener('beforeunload', leave); }, [dirty]);
  useEffect(() => { const key = e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); } }; addEventListener('keydown', key); return () => removeEventListener('keydown', key); });
  const change = fn => { setWb(prev => fn(prev)); setDirty(true); };
  const setSheet = (sid, fn) => change(w => ({ ...w, sheets: w.sheets.map(s => (s.id === sid ? fn(s) : s)) }));
  const run = async (label, task) => { setBusy(label); setError(''); try { return await task(); } catch (e) { setError(readableError(e)); } finally { setBusy(''); } };
  const persist = async () => {
    const snapshot = wbRef.current, people = validatePeople(cleanPeople(snapshot.people));
    if (layoutTooLarge(snapshot)) throw Error('The dashboard layout is larger than 800 KB. Remove some blocks or images.');
    if (isOwner) await updateSharing(ownerUid, id, sharingFromPeople(people));
    const saved = await saveWorkbook(ownerUid, id, { ...snapshot, people }, sessionId, loadedRef.current);
    loadedRef.current = saved.loaded;
    // Give rows created by this save their ids, even if editing went on meanwhile.
    const ids = new Map();
    snapshot.sheets.forEach(s => s.meta.forEach((m, i) => { if (m) ids.set(m, saved.wb.sheets.find(x => x.id === s.id).meta[i]); }));
    setWb(cur => ({ ...cur, people: cur === snapshot ? people : cur.people, sheets: cur.sheets.map(s => ({ ...s, meta: s.meta.map(m => ids.get(m) || m) })) }));
    if (wbRef.current === snapshot) setDirty(false);
    return { ...snapshot, people, sheets: saved.wb.sheets };
  };
  const save = () => run('Saving', async () => { await persist(); notify('Saved.'); });
  const publish = () => run('Publishing', async () => {
    const current = dirty ? await persist() : wbRef.current;
    const result = await publishWorkbook(ownerUid, id, current, publicationId);
    setPublicationId(result.id);
    setModal({ type: 'notify', recipients: result.recipients });
  });
  const by = { name: user.displayName || myEmail.split('@')[0], email: myEmail };
  const addFiles = files => run('Reading files', async () => {
    const uploads = (await Promise.all([...files].map(readUpload))).flat();
    if (!uploads.length) throw Error('No sheets with data were found in those files.');
    const next = addUploads(wbRef.current, uploads, by);
    setWb(next); setDirty(true); setView('data'); setSheetId(next.sheets[wbRef.current.sheets.length].id);
    notify(`Added ${uploads.length} ${uploads.length === 1 ? 'sheet' : 'sheets'}. Add a table block on a page to show it.`);
  });
  const refreshFrom = (sheet, file) => run('Reading file', async () => {
    const uploads = await readUpload(file), match = uploads.find(u => u.name.toLowerCase() === sheet.name.toLowerCase()) || uploads[0];
    if (!match) throw Error('That file has no data.');
    setPendingRefresh({ sheetId: sheet.id, ...refreshSheet(sheet, match, by) });
  });

  const tab = wb.tabs.find(t => t.id === tabId) || wb.tabs[0];
  const found = selected && !String(selected).startsWith('tab:') ? findBlock(wb, selected) : null;
  const addBlock = make => {
    const block = make();
    let parentId = null, tabTarget = tab.id;
    if (found) { tabTarget = found.tab.id; parentId = found.block.type === 'section' ? found.block.id : found.parents.at(-1)?.id || null; }
    change(w => insertBlock(w, block, { tabId: tabTarget, parentId }));
    setTabId(tabTarget); setSelected(block.id);
  };
  const sheet = wb.sheets.find(s => s.id === sheetId) || wb.sheets[0];
  const previewPeople = wb.people.map(p => p.email).filter(Boolean);
  const previewLayout = useMemo(() => (preview ? recipientLayout(wb, preview, { full: preview === myEmail || wb.people.some(p => p.email === preview && p.admin), computed }) : null), [preview, wb, computed]);

  const header = (
    <header className="wb-topbar">
      <IconButton icon="ArrowLeft" title="Back to projects" onClick={() => (!dirty || confirm('Leave without saving your changes?')) && onExit()} />
      <input className="wb-title" aria-label="Dashboard name" value={wb.name} maxLength={100} onChange={e => change(w => ({ ...w, name: e.target.value }))} />
      <nav className="wb-modes" aria-label="Editor sections">{[['pages', 'Pages'], ['data', 'Data'], ['people', 'People']].map(([k, label]) => <button key={k} aria-pressed={view === k && !preview} onClick={() => { setPreview(''); setView(k); }}>{label}{k === 'people' ? ` ${wb.people.length}` : ''}</button>)}</nav>
      <span className="wb-status" role="status">{busy || (dirty ? 'Unsaved changes' : 'Saved')}</span>
      <label className="wb-select"><Icon name="Eye" size={15} /><span className="visually-hidden">Preview as</span><select value={preview} onChange={e => setPreview(e.target.value)}><option value="">Preview as</option>{previewPeople.map(e => <option key={e} value={e}>{e}</option>)}</select></label>
      <button className="wb-btn" disabled={!!busy || !dirty} onClick={save}>Save</button>
      <button className="wb-btn primary" disabled={!!busy} onClick={publish}>{publicationId ? 'Republish' : 'Publish'}</button>
      {publicationId && <IconButton icon="Mail" title="Tell your team" onClick={() => setModal({ type: 'notify', recipients: wb.people.map(p => p.email).filter(e => e !== myEmail) })} />}
      {publicationId && <IconButton icon="ExternalLink" title="Open published dashboard" onClick={() => window.open(publishedLink(publicationId), '_blank', 'noopener')} />}
    </header>
  );
  if (previewLayout) return <DashboardView key={preview} layout={previewLayout} rows={previewRows(wb, previewLayout)} me={{ email: preview, full: previewLayout.full }} header={header}
    banner={<div className="wb-banner" role="status"><Icon name="Eye" size={16} /><span>Previewing as <b>{preview}</b>{previewLayout.full ? ', an admin who sees everything' : ''}. Adding rows is switched off in preview.</span><button className="wb-btn" onClick={() => setPreview('')}>Back to editing</button></div>} />;

  return (
    <div className="wb-shell">
      {header}
      <ErrorMessage>{error}</ErrorMessage>
      <input ref={upload} type="file" hidden multiple accept={ACCEPT} onChange={e => { addFiles(e.target.files); e.target.value = ''; }} />
      <input ref={reupload} type="file" hidden accept={ACCEPT} onChange={e => { if (sheet && e.target.files[0]) refreshFrom(sheet, e.target.files[0]); e.target.value = ''; }} />
      {view === 'pages' && (
        <div className="wb-studio">
          <Layers wb={wb} tabId={tab?.id} selected={selected} onTab={t => { setTabId(t); setSelected(`tab:${t}`); }} onSelect={(t, b) => { setTabId(t); setSelected(b); }} onMove={(bid, target) => change(w => moveBlock(w, bid, target))} />
          <main className="wb-canvas" onClick={() => setSelected(null)}>
            <div className="wb-canvas-head" onClick={e => e.stopPropagation()}>
              <nav className="wb-tabs" role="tablist" aria-label="Pages">
                {wb.tabs.map(t => <button key={t.id} role="tab" aria-selected={t.id === tab?.id} className={t.id === tab?.id ? 'active' : ''} onClick={() => { setTabId(t.id); setSelected(null); }} onDoubleClick={() => setSelected(`tab:${t.id}`)}>{t.name}</button>)}
                <button className="wb-tab-add" onClick={() => { const t = newTab(`Page ${wb.tabs.length + 1}`); change(w => ({ ...w, tabs: [...w.tabs, t] })); setTabId(t.id); setSelected(`tab:${t.id}`); }}><Icon name="Plus" size={15} /> Page</button>
                {tab && <IconButton icon="Settings2" title="Page settings" onClick={() => setSelected(`tab:${tab.id}`)} />}
              </nav>
              <div className="wb-addbar" aria-label="Add a block">
                <span className="wb-muted">Add{found ? (found.block.type === 'section' ? ` to “${found.block.title}”` : found.parents.length ? ` to “${found.parents.at(-1).title}”` : '') : ''}</span>
                <button className="wb-btn" onClick={() => addBlock(sectionBlock)}><Icon name="Square" size={15} /> Section</button>
                <button className="wb-btn" onClick={() => addBlock(textBlock)}><Icon name="Type" size={15} /> Text</button>
                <button className="wb-btn" onClick={() => addBlock(() => tableBlock(wb.sheets[0]))}><Icon name="Table2" size={15} /> Table</button>
                <button className="wb-btn" disabled={!wb.sheets.length} onClick={() => addBlock(() => reportBlock(wb.sheets[0]))}><Icon name="BarChart3" size={15} /> Report</button>
                <button className="wb-btn" disabled={!wb.sheets.length} onClick={() => addBlock(() => activityBlock(wb.sheets[0]))}><Icon name="Users" size={15} /> Rows added per person</button>
                <button className="wb-btn" onClick={() => addBlock(imageBlock)}><Icon name="Image" size={15} /> Image</button>
              </div>
            </div>
            {tab && <BlockGrid blocks={tab.blocks} ctx={{ wb, computed, selectedId: selected, onSelect: setSelected, renderText: b => (b.id === selected ? <TextEdit key={b.id} html={b.html} onChange={html => change(w => updateBlock(w, b.id, { html }))} /> : null) }} />}
            {tab && !tab.blocks.length && <div className="wb-start"><h2>This page is empty</h2><p>Add a section, text, table, report or image from the bar above.{!wb.sheets.length && ' Upload your data under Data first to show tables and reports.'}</p>{!wb.sheets.length && <button className="wb-btn primary" onClick={e => { e.stopPropagation(); upload.current.click(); }}><Icon name="Upload" size={15} /> Upload CSV or Excel</button>}</div>}
          </main>
          {found && <BlockPanel key={found.block.id} wb={wb} found={found} roles={roles} ownerUid={ownerUid} projectId={id} onClose={() => setSelected(null)} run={run}
            set={patch => change(w => updateBlock(w, found.block.id, patch))} onNewTable={() => setModal({ type: 'newTable', blockId: found.block.id })}
            onShift={by2 => change(w => shiftBlock(w, found.block.id, by2))} onMove={target => change(w => moveBlock(w, found.block.id, target))}
            onDuplicate={() => { const copy = cloneBlock(found.block); change(w => insertBlock(w, copy, { tabId: found.tab.id, parentId: found.parents.at(-1)?.id || null, beforeId: nextSibling(found) })); setSelected(copy.id); }}
            onDelete={() => { change(w => removeBlock(w, found.block.id)); setSelected(null); }} />}
          {String(selected).startsWith('tab:') && wb.tabs.some(t => `tab:${t.id}` === selected) && <TabPanel wb={wb} tab={wb.tabs.find(t => `tab:${t.id}` === selected)} onClose={() => setSelected(null)}
            set={(tid, patch) => change(w => ({ ...w, tabs: w.tabs.map(t => (t.id === tid ? { ...t, ...patch } : t)) }))}
            onShift={(tid, d) => change(w => { const i = w.tabs.findIndex(t => t.id === tid), j = i + d; if (j < 0 || j >= w.tabs.length) return w; const tabs = [...w.tabs]; [tabs[i], tabs[j]] = [tabs[j], tabs[i]]; return { ...w, tabs }; })}
            onDelete={tid => { change(w => ({ ...w, tabs: w.tabs.filter(t => t.id !== tid) })); setSelected(null); setTabId(wb.tabs.find(t => t.id !== tid)?.id); }} />}
        </div>
      )}
      {view === 'data' && (
        <div className="wb-data">
          <nav className="wb-tabs" role="tablist" aria-label="Sheets">
            {wb.sheets.map(s => <button key={s.id} role="tab" aria-selected={s.id === sheet?.id} className={s.id === sheet?.id ? 'active' : ''} onClick={() => { setSheetId(s.id); setDataPanel(null); }}>{s.name}</button>)}
            <button className="wb-tab-add" onClick={() => upload.current.click()}><Icon name="Upload" size={15} /> Upload CSV or Excel</button>
            <button className="wb-tab-add" onClick={() => setModal({ type: 'newTable' })}><Icon name="Plus" size={15} /> Blank table</button>
          </nav>
          <div className="wb-workspace">
            <main className="wb-page">
              {sheet ? <SheetEditor sheet={sheet} values={computed[sheet.id]} setSheet={fn => setSheet(sheet.id, fn)} openPanel={setDataPanel} onReupload={() => reupload.current.click()} onDelete={() => setModal({ type: 'deleteSheet', sheet })} />
                : <div className="wb-start"><h2>No data yet</h2><p>Upload CSV or Excel files (each file and each Excel tab becomes a sheet), or start a blank table that your team fills in with the New button.</p><div className="wb-row-actions"><button className="wb-btn primary" onClick={() => upload.current.click()}><Icon name="Upload" size={15} /> Upload files</button><button className="wb-btn" onClick={() => setModal({ type: 'newTable' })}>Blank table</button></div></div>}
            </main>
            {sheet && dataPanel?.type === 'column' && sheet.columns.some(c => c.id === dataPanel.columnId) && <ColumnPanel sheet={sheet} column={sheet.columns.find(c => c.id === dataPanel.columnId)} setSheet={fn => setSheet(sheet.id, fn)} onClose={() => setDataPanel(null)} />}
            {sheet && dataPanel?.type === 'access' && <AccessPanel sheet={sheet} setSheet={fn => setSheet(sheet.id, fn)} onClose={() => setDataPanel(null)} />}
          </div>
        </div>
      )}
      {view === 'people' && (
        <main className="wb-page narrow">
          <h2>People and roles</h2>
          <p className="wb-muted">{isOwner ? 'Save and publish after changes. Removing someone takes away their access when you publish.' : 'Only the owner can change people and roles.'}</p>
          <PeopleEditor people={wb.people} readOnly={!isOwner} onChange={people => change(w => ({ ...w, people }))} />
        </main>
      )}
      {pendingRefresh && <RefreshModal pending={pendingRefresh} onClose={() => setPendingRefresh(null)} onApply={() => { setSheet(pendingRefresh.sheetId, () => pendingRefresh.sheet); setPendingRefresh(null); notify('Sheet updated. Save to store it; people see it right away.'); }} />}
      {modal?.type === 'notify' && <NotifyModal name={wb.name} link={publishedLink(publicationId)} recipients={modal.recipients} user={user} onClose={() => setModal(null)} />}
      {modal?.type === 'newTable' && <NewTableModal taken={wb.sheets.map(s => s.name)} onClose={() => setModal(null)} onCreate={s => { change(w => { let next = { ...w, sheets: [...w.sheets, s] }; if (modal.blockId) next = updateBlock(next, modal.blockId, { sheetId: s.id, title: s.name }); return next; }); setSheetId(s.id); setModal(null); }} />}
      {modal?.type === 'deleteSheet' && <Modal title={`Delete “${modal.sheet.name}”?`} onClose={() => setModal(null)}><p>Its rows are deleted when you save, including rows your team added. Tables and reports that use it will ask for another sheet.</p><div className="modal-actions"><button className="wb-btn" onClick={() => setModal(null)}>Keep sheet</button><button className="wb-btn danger" onClick={() => { change(w => ({ ...w, sheets: w.sheets.filter(s => s.id !== modal.sheet.id) })); setSheetId(null); setModal(null); }}>Delete sheet</button></div></Modal>}
    </div>
  );
}
function cloneBlock(b) { return { ...structuredClone(b), id: uid(), ...(b.children ? { children: b.children.map(cloneBlock) } : {}) }; }
function nextSibling(found) { const list = found.parents.length ? found.parents.at(-1).children : found.tab.blocks; return list[list.findIndex(b => b.id === found.block.id) + 1]?.id || null; }

// ---------- Layers ----------
function Layers({ wb, tabId, selected, onTab, onSelect, onMove }) {
  const [drag, setDrag] = useState(null), [over, setOver] = useState(null);
  const drop = (e, target) => { e.preventDefault(); e.stopPropagation(); if (drag) onMove(drag, target); setDrag(null); setOver(null); };
  const row = (b, depth, t, parentId) => (
    <li key={b.id}>
      <div className={`wb-layer ${selected === b.id ? 'active' : ''} ${over === b.id ? 'over' : ''} ${drag === b.id ? 'dragging' : ''}`} style={{ '--depth': depth }} draggable
        onDragStart={e => { setDrag(b.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', b.id); }} onDragEnd={() => { setDrag(null); setOver(null); }}
        onDragOver={e => { if (drag && drag !== b.id) { e.preventDefault(); setOver(b.id); } }} onDragLeave={() => setOver(o => (o === b.id ? null : o))}
        onDrop={e => drop(e, b.type === 'section' ? { tabId: t.id, parentId: b.id } : { tabId: t.id, parentId, beforeId: b.id })}>
        <Icon name="GripVertical" size={14} className="wb-grip" />
        <button onClick={() => onSelect(t.id, b.id)}><Icon name={ICONS[b.type]} size={15} /><span>{blockLabel(b, wb)}</span></button>
        {!(b.readRoles || []).includes(EVERYONE) && <Icon name="Lock" size={13} className="wb-layer-lock" aria-label="Limited to some roles" />}
      </div>
      {b.children && <ul>{b.children.map(c => row(c, depth + 1, t, b.id))}</ul>}
    </li>
  );
  return (
    <aside className="wb-layers" aria-label="Layers">
      <h2>Layers</h2>
      <p className="wb-muted">Drag to reorder. Drop on a section to put a block inside it.</p>
      <ul>{wb.tabs.map(t => (
        <li key={t.id}>
          <div className={`wb-layer tab ${t.id === tabId ? 'current' : ''} ${over === t.id ? 'over' : ''}`} onDragOver={e => { if (drag) { e.preventDefault(); setOver(t.id); } }} onDragLeave={() => setOver(o => (o === t.id ? null : o))} onDrop={e => drop(e, { tabId: t.id })}>
            <button onClick={() => onTab(t.id)}><Icon name="LayoutDashboard" size={15} /><span>{t.name}</span></button>
          </div>
          <ul>{t.blocks.map(b => row(b, 1, t, null))}</ul>
        </li>
      ))}</ul>
    </aside>
  );
}

// ---------- Panels ----------
function Panel({ title, onClose, children }) {
  return <aside className="wb-panel" onClick={e => e.stopPropagation()}><header><h2>{title}</h2><IconButton icon="X" title="Close" onClick={onClose} /></header>{children}</aside>;
}
function RoleChecks({ label, value = [], roles, onChange, hint }) {
  const all = [EVERYONE, ...roles], toggle = (r, on) => onChange(on ? [...new Set([...value, r])] : value.filter(x => x !== r));
  return (
    <fieldset className="wb-fieldset">
      <legend>{label}</legend>
      <div className="wb-checks">{all.map(r => <label key={r}><input type="checkbox" checked={value.includes(r)} onChange={e => toggle(r, e.target.checked)} />{r === EVERYONE ? 'Everyone' : r}</label>)}</div>
      {hint && <p className="wb-hint">{hint}</p>}
    </fieldset>
  );
}
function ColorField({ label, value, onChange }) {
  return (
    <div className="wb-color">
      <span>{label}</span>
      <input type="color" aria-label={label} value={value || '#ffffff'} onChange={e => onChange(e.target.value)} />
      <input aria-label={`${label} hex`} value={value || ''} placeholder="Theme" maxLength={9} onChange={e => onChange(e.target.value)} />
      {value && <IconButton icon="X" title={`Clear ${label.toLowerCase()}`} onClick={() => onChange('')} />}
    </div>
  );
}
const columnOptions = sheet => (sheet ? allColumns(sheet).map(c => <option key={c.id} value={c.id}>{c.name}</option>) : null);
function BlockPanel({ wb, found, roles, ownerUid, projectId, run, set, onNewTable, onShift, onMove, onDuplicate, onDelete, onClose }) {
  const b = found.block, sheet = wb.sheets.find(s => s.id === b.sheetId), style = b.style || {}, setStyle = patch => set({ style: { ...style, ...patch } });
  const limiting = found.parents.filter(p => !(p.readRoles || []).includes(EVERYONE));
  const access = effectiveAccess(found.parents, b);
  const targets = [];
  for (const t of wb.tabs) { targets.push({ key: `${t.id}|`, label: t.name, tabId: t.id, parentId: null }); walk(t.blocks, (x, ps) => { if (x.type === 'section' && x.id !== b.id && !ps.some(p => p.id === b.id)) targets.push({ key: `${t.id}|${x.id}`, label: `${t.name} › ${x.title}`, tabId: t.id, parentId: x.id }); }); }
  const current = `${found.tab.id}|${found.parents.at(-1)?.id || ''}`;
  const image = useRef();
  return (
    <Panel title={{ section: 'Section', text: 'Text', table: 'Table', report: 'Report', image: 'Image' }[b.type]} onClose={onClose}>
      {['section', 'table', 'report'].includes(b.type) && <Field label="Title"><input value={b.title || ''} maxLength={80} onChange={e => set({ title: e.target.value })} /></Field>}
      {b.type === 'text' && <p className="wb-hint">Type in the block to edit. Add live numbers from your sheets with <code>{'{{=SUM(Sheet!E2:E100)}}'}</code>, and add <code>| currency</code>, <code>| percent</code>, <code>| number</code> or <code>| date</code> to format them. Each person’s numbers come from the rows they can see. <a href={guideLink} target="_blank" rel="noopener">Formula guide</a></p>}
      {b.type === 'image' && <>
        <button className="wb-btn" onClick={() => image.current.click()}><Icon name="Upload" size={15} /> Upload image</button>
        <input ref={image} type="file" hidden accept="image/png,image/jpeg,image/webp,image/gif" onChange={e => { const f = e.target.files[0]; e.target.value = ''; if (f) run('Uploading', async () => { if (f.size > 5 * 1024 * 1024) throw Error('Images must be 5 MB or smaller.'); const { src } = await uploadImage(ownerUid, projectId, f); set({ src }); }); }} />
        <Field label="Or image address"><input value={b.src || ''} placeholder="https://" onChange={e => set({ src: safeImageUrl(e.target.value) || e.target.value })} /></Field>
        <Field label="Description for screen readers"><input value={b.alt || ''} maxLength={200} onChange={e => set({ alt: e.target.value })} /></Field>
        <p className="wb-hint">Anyone with the image address can open an uploaded image.</p>
      </>}
      {b.type === 'table' && <>
        <Field label="Sheet"><select value={b.sheetId} onChange={e => (e.target.value === '__new' ? onNewTable() : set({ sheetId: e.target.value, columnIds: [], titleColumnId: '', subtitleColumnId: '', valueColumnId: '' }))}><option value="">Choose sheet</option>{wb.sheets.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}<option value="__new">New blank table…</option></select></Field>
        <Field label="Show as"><select value={b.view || 'table'} onChange={e => set({ view: e.target.value })}><option value="table">Table</option><option value="list">List</option></select></Field>
        {b.view === 'list' && sheet && <>
          <Field label="Title"><select value={b.titleColumnId || ''} onChange={e => set({ titleColumnId: e.target.value })}><option value="">First column</option>{columnOptions(sheet)}</select></Field>
          <Field label="Line under the title"><select value={b.subtitleColumnId || ''} onChange={e => set({ subtitleColumnId: e.target.value })}><option value="">None</option>{columnOptions(sheet)}</select></Field>
          <Field label="Value on the right"><select value={b.valueColumnId || ''} onChange={e => set({ valueColumnId: e.target.value })}><option value="">None</option>{columnOptions(sheet)}</select></Field>
        </>}
        {sheet && (b.view || 'table') === 'table' && <fieldset className="wb-fieldset"><legend>Columns shown</legend><div className="wb-checks">{allColumns(sheet).map(c => <label key={c.id}><input type="checkbox" checked={!b.columnIds?.length || b.columnIds.includes(c.id)} onChange={e => { const ids = b.columnIds?.length ? b.columnIds : allColumns(sheet).map(x => x.id); set({ columnIds: e.target.checked ? [...ids, c.id] : ids.filter(x => x !== c.id) }); }} />{c.name}</label>)}</div><p className="wb-hint">Display only. Anyone who can read this sheet can download every column, so keep private columns in a separate sheet.</p></fieldset>}
        <Field label="Rows per page"><input type="number" min="1" max="200" value={b.pageSize || 25} onChange={e => set({ pageSize: Math.max(1, Math.min(200, Math.floor(+e.target.value) || 25)) })} /></Field>
      </>}
      {b.type === 'report' && <ReportFields block={b} wb={wb} set={set} />}
      <Field label="Width"><select value={b.width || 'full'} onChange={e => set({ width: e.target.value })}>{Object.entries(WIDTHS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      <h3>Access</h3>
      <RoleChecks label="Who can see this" value={b.readRoles} roles={roles} onChange={readRoles => set({ readRoles })} hint={limiting.length ? `Also limited by ${limiting.map(p => `“${p.title}”`).join(' and ')}: seen by ${access.read.length ? access.read.map(r => (r === EVERYONE ? 'everyone' : r)).join(', ') : 'admins only'}.` : (b.readRoles || []).length ? '' : 'Nobody but admins can see this block.'} />
      {b.type === 'table' && <RoleChecks label="Who can add and edit rows" value={b.writeRoles} roles={roles} onChange={writeRoles => set({ writeRoles })} hint={sheet?.access?.identityColumnId ? 'On this sheet people add and edit only rows with their own email.' : 'They can add rows and edit any row they can see.'} />}
      <h3>Style</h3>
      {Object.entries(STYLE_FIELDS).map(([k, label]) => <ColorField key={k} label={label} value={style[k]} onChange={v => setStyle({ [k]: v })} />)}
      <div className="wb-two">
        <Field label="Border width"><input type="number" min="0" max="12" value={style.borderWidth ?? ''} placeholder="Theme" onChange={e => setStyle({ borderWidth: e.target.value })} /></Field>
        <Field label="Corner radius"><input type="number" min="0" max="48" value={style.radius ?? ''} placeholder="Theme" onChange={e => setStyle({ radius: e.target.value })} /></Field>
        <Field label="Padding"><input type="number" min="0" max="64" value={style.padding ?? ''} placeholder="Theme" onChange={e => setStyle({ padding: e.target.value })} /></Field>
        <Field label="Font size"><input type="number" min="10" max="40" value={style.fontSize ?? ''} placeholder="Theme" onChange={e => setStyle({ fontSize: e.target.value })} /></Field>
        <Field label="Align"><select value={style.align || ''} onChange={e => setStyle({ align: e.target.value })}><option value="">Theme</option><option value="left">Left</option><option value="center">Centre</option><option value="right">Right</option></select></Field>
        <Field label="Shadow"><select value={style.shadow || ''} onChange={e => setStyle({ shadow: e.target.value })}><option value="">Theme</option><option value="none">None</option><option value="lifted">Lifted</option></select></Field>
      </div>
      <button className="wb-btn" onClick={() => set({ style: {} })}>Reset style</button>
      <h3>Arrange</h3>
      <div className="wb-row-actions"><button className="wb-btn" onClick={() => onShift(-1)}><Icon name="ArrowUp" size={15} /> Up</button><button className="wb-btn" onClick={() => onShift(1)}><Icon name="ArrowDown" size={15} /> Down</button><button className="wb-btn" onClick={onDuplicate}><Icon name="Copy" size={15} /> Duplicate</button></div>
      <Field label="Move to"><select value={current} onChange={e => { const t = targets.find(x => x.key === e.target.value); if (t) onMove({ tabId: t.tabId, parentId: t.parentId }); }}>{targets.map(t => <option key={t.key} value={t.key}>{t.label}</option>)}</select></Field>
      <button className="wb-btn danger" onClick={() => { if (b.type !== 'section' || !b.children.length || confirm(`Delete “${b.title}” and the ${b.children.length} blocks inside it?`)) onDelete(); }}><Icon name="Trash2" size={15} /> Delete block</button>
    </Panel>
  );
}
function ReportFields({ block, wb, set }) {
  const sheet = wb.sheets.find(s => s.id === block.sheetId), period = block.period || { range: 'all' };
  return <>
    <Field label="Sheet"><select value={block.sheetId} onChange={e => set({ sheetId: e.target.value, columnId: '', groupById: '' })}><option value="">Choose sheet</option>{wb.sheets.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
    <Field label="Show as"><select value={block.chart} onChange={e => set({ chart: e.target.value })}>{Object.entries(CHARTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
    <Field label="Calculate"><select value={block.metric} onChange={e => set({ metric: e.target.value })}>{Object.entries(METRICS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
    {block.metric !== 'count' && <Field label="Of column"><select value={block.columnId} onChange={e => set({ columnId: e.target.value })}><option value="">Choose column</option>{columnOptions(sheet)}</select></Field>}
    {!['card', 'gauge'].includes(block.chart) && <Field label="Group by"><select value={block.groupById} onChange={e => set({ groupById: e.target.value })}><option value="">Choose column</option>{columnOptions(sheet)}</select></Field>}
    {['card', 'gauge'].includes(block.chart) && <Field label="Target (optional)"><input inputMode="decimal" value={block.target ?? ''} placeholder={block.chart === 'gauge' ? 'For percentages, 1 is 100%' : ''} onChange={e => set({ target: e.target.value })} /></Field>}
    <Field label="Rows added"><select value={period.range} onChange={e => set({ period: { ...period, range: e.target.value } })}>{Object.entries(PERIODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
    {period.range === 'custom' && <div className="wb-two"><Field label="From"><input type="date" value={period.from || ''} onChange={e => set({ period: { ...period, from: e.target.value } })} /></Field><Field label="To"><input type="date" value={period.to || ''} onChange={e => set({ period: { ...period, to: e.target.value } })} /></Field></div>}
    <Field label="Rows used"><select value={block.scope} onChange={e => set({ scope: e.target.value })}><option value="mine">Rows the viewer can see</option><option value="team">Whole team (all rows)</option></select></Field>
    {block.scope === 'team' && <p className="wb-hint">Everyone who sees this block gets the total over all rows, including rows they can’t open. It is worked out when you publish.</p>}
  </>;
}
function TabPanel({ wb, tab, set, onShift, onDelete, onClose }) {
  return (
    <Panel title="Page" onClose={onClose}>
      <Field label="Name"><input value={tab.name} maxLength={40} onChange={e => set(tab.id, { name: e.target.value })} /></Field>
      <p className="wb-hint">People only see a page if they can see at least one block on it.</p>
      <div className="wb-row-actions"><button className="wb-btn" onClick={() => onShift(tab.id, -1)}>Move left</button><button className="wb-btn" onClick={() => onShift(tab.id, 1)}>Move right</button></div>
      <button className="wb-btn danger" disabled={wb.tabs.length < 2} onClick={() => { if (!tab.blocks.length || confirm(`Delete page “${tab.name}” and its blocks? Sheets and rows are kept.`)) onDelete(tab.id); }}><Icon name="Trash2" size={15} /> Delete page</button>
    </Panel>
  );
}

// ---------- Text ----------
const TEXT_SIZES = ['', '14px', '16px', '18px', '22px', '28px', '36px'];
function TextEdit({ html, onChange }) {
  const cb = useRef(onChange);
  cb.current = onChange;
  const editor = useEditor({ immediatelyRender: false, extensions: [StarterKit.configure({ link: { openOnClick: false, autolink: true, defaultProtocol: 'https' } }), TextStyleKit, Highlight.configure({ multicolor: true })], content: html, onUpdate: ({ editor }) => cb.current(editor.getHTML()), shouldRerenderOnTransaction: true });
  if (!editor) return null;
  const tool = (icon, title, active, act) => <IconButton icon={icon} title={title} active={active} onMouseDown={e => e.preventDefault()} onClick={act} />;
  const c = () => editor.chain().focus();
  return (
    <div className="wb-text-edit" onClick={e => e.stopPropagation()}>
      <div className="wb-text-tools" role="toolbar" aria-label="Text formatting">
        {tool('Heading2', 'Heading', editor.isActive('heading', { level: 2 }), () => c().toggleHeading({ level: 2 }).run())}
        {tool('Bold', 'Bold', editor.isActive('bold'), () => c().toggleBold().run())}
        {tool('Italic', 'Italic', editor.isActive('italic'), () => c().toggleItalic().run())}
        {tool('Underline', 'Underline', editor.isActive('underline'), () => c().toggleUnderline().run())}
        {tool('List', 'Bulleted list', editor.isActive('bulletList'), () => c().toggleBulletList().run())}
        {tool('ListOrdered', 'Numbered list', editor.isActive('orderedList'), () => c().toggleOrderedList().run())}
        <label className="wb-tool-color" title="Text colour"><Icon name="Palette" size={15} /><input type="color" aria-label="Text colour" onChange={e => c().setColor(e.target.value).run()} /></label>
        <label className="wb-tool-color" title="Highlight"><Icon name="Highlighter" size={15} /><input type="color" aria-label="Highlight colour" defaultValue="#fff2a8" onChange={e => c().toggleHighlight({ color: e.target.value }).run()} /></label>
        <select aria-label="Text size" value={editor.getAttributes('textStyle').fontSize || ''} onChange={e => (e.target.value ? c().setFontSize(e.target.value).run() : c().unsetFontSize().run())}>{TEXT_SIZES.map(s => <option key={s} value={s}>{s ? s.replace('px', '') : 'Size'}</option>)}</select>
        <button type="button" className="wb-btn small" onMouseDown={e => e.preventDefault()} onClick={() => c().insertContent('{{=SUM(Sheet!B2:B100)}}').run()} title="Insert a formula. Replace the sheet and range with yours.">Insert formula</button>
      </div>
      <EditorContent editor={editor} className="rich-display" />
    </div>
  );
}

// ---------- Sheet grid ----------
const PAGE = 100;
function SheetEditor({ sheet, values, setSheet, openPanel, onReupload, onDelete }) {
  const [page, setPage] = useState(1), [sel, setSel] = useState(null), [bar, setBar] = useState(null);
  const cols = allColumns(sheet), pages = Math.max(1, Math.ceil(sheet.rows.length / PAGE)), current = Math.min(page, pages), start = (current - 1) * PAGE;
  const setCell = (r, c, v) => setSheet(s => ({ ...s, rows: s.rows.map((row, i) => (i === r ? row.map((x, j) => (j === c ? v : x)) : row)) }));
  const summary = accessSummary(sheet), selCol = sel && cols[sel.c], readOnly = !!selCol?.formula || !!selCol?.system, selRaw = sel ? rawCell(sheet, sel.r, sel.c) : '';
  return (
    <div className="wb-sheet">
      <div className="wb-sheet-tools">
        <input className="wb-sheet-name" aria-label="Sheet name" value={sheet.name} maxLength={60} onChange={e => setSheet(s => ({ ...s, name: e.target.value }))} title="Formulas in other sheets and text blocks refer to this name" />
        <button className={`wb-chip ${summary.mode}`} onClick={() => openPanel({ type: 'access' })}><Icon name={summary.mode === 'personal' ? 'Lock' : 'Users'} size={14} />{summary.mode === 'personal' ? `Own rows only, ${summary.people} people${summary.orphanRows ? `, ${summary.orphanRows} rows without an email` : ''}` : 'Readers see every row'}</button>
        <span className="wb-spacer" />
        <a className="wb-link" href={guideLink} target="_blank" rel="noopener">Formula guide</a>
        <button className="wb-btn" onClick={onReupload} title="Upload a newer version of this file. Formulas, formats and access settings are kept."><Icon name="RefreshCw" size={15} /> Re-upload</button>
        <IconButton icon="Download" title="Download as CSV" onClick={() => downloadText(`${sheet.name}.csv`, sheetCSV(cols, sheet.rows.map((_, r) => cols.map((_, c) => rawCell(sheet, r, c)))))} />
        <IconButton icon="Trash2" title="Delete sheet" onClick={onDelete} />
      </div>
      <div className="wb-formula-bar">
        <span>{sel ? `${colLetter(sel.c)}${sel.r + 2}` : ''}</span><Icon name="Sigma" size={15} />
        <input aria-label="Cell contents" disabled={!sel || readOnly} placeholder={sel ? '' : 'Select a cell. Start with = for a formula, for example =SUM(D2:D20)'}
          value={bar ?? (selCol?.formula ? `${selRaw}   (calculated column, change it in column settings)` : selCol?.system ? `${selCol.name} is filled in automatically` : selRaw)}
          onChange={e => setBar(e.target.value)} onBlur={() => { if (bar !== null && sel) setCell(sel.r, sel.c, bar); setBar(null); }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setBar(null); }} />
      </div>
      <div className="wb-scroll grid">
        <table className="wb-gridtable">
          <thead><tr><th className="corner" />{cols.map((c, i) => <th key={c.id}>{c.system ? <span className="wb-colhead"><small>{colLetter(i)}, automatic</small>{c.name}</span> : <button className="wb-colhead" onClick={() => openPanel({ type: 'column', columnId: c.id })} title="Column settings"><small>{colLetter(i)}{c.formula ? ', calculated' : ''}</small>{c.name}</button>}</th>)}
            <th className="add"><IconButton icon="Plus" title="Add column" onClick={() => setSheet(s => ({ ...s, columns: [...s.columns, { id: uid(), name: `Column ${s.columns.length + 1}`, format: { type: 'auto' }, rules: [] }], rows: s.rows.map(r => [...r, '']) }))} /></th></tr></thead>
          <tbody>{sheet.rows.slice(start, start + PAGE).map((_, k) => {
            const r = start + k;
            return <tr key={r}><th className="rownum">{r + 2}<button title={`Delete row ${r + 2}`} aria-label={`Delete row ${r + 2}`} onClick={() => setSheet(s => ({ ...s, rows: s.rows.filter((_, i) => i !== r), meta: s.meta.filter((_, i) => i !== r) }))}>×</button></th>
              {cols.map((c, j) => <GridCell key={c.id} r={r} c={j} raw={rawCell(sheet, r, j)} value={values[r]?.[j]} column={c} selected={sel?.r === r && sel?.c === j} onSelect={() => setSel({ r, c: j })} onCommit={v => setCell(r, j, v)} />)}<td /></tr>;
          })}</tbody>
        </table>
        {!sheet.rows.length && <p className="wb-empty">No rows yet. Add them here, or let your team add them with the New button on a table block.</p>}
      </div>
      <div className="wb-pages">
        <button className="wb-btn" onClick={() => { setSheet(s => ({ ...s, rows: [...s.rows, s.columns.map(() => '')], meta: [...s.meta, { id: null }] })); setPage(Math.ceil((sheet.rows.length + 1) / PAGE)); }}><Icon name="Plus" size={15} /> Add row</button>
        <span className="wb-spacer" />
        {pages > 1 && <><button className="wb-btn" disabled={current === 1} onClick={() => setPage(current - 1)}>Previous</button><span>Rows {start + 2} to {Math.min(start + PAGE, sheet.rows.length) + 1} of {sheet.rows.length}</span><button className="wb-btn" disabled={current === pages} onClick={() => setPage(current + 1)}>Next</button></>}
      </div>
    </div>
  );
}
function GridCell({ r, c, raw, value, column, selected, onSelect, onCommit }) {
  const [draft, setDraft] = useState(null), cancel = useRef(false), fixed = !!column.formula || !!column.system, isError = typeof value === 'string' && /^#[A-Z/0!?]+[!?]?$/.test(value) && String(raw).startsWith('=');
  const tone = cellColor(value, column.rules);
  return (
    <td className={`${selected ? 'selected' : ''} ${column.system ? 'sys' : column.formula ? 'calc' : ''} ${typeof value === 'number' ? 'num' : ''} ${isError ? 'err' : ''} ${tone ? `tone-${tone}` : ''}`}>
      <input data-cell={`${r}:${c}`} aria-label={`${colLetter(c)}${r + 2}`} readOnly={fixed} value={draft ?? formatCell(value, column.format)} title={String(raw).startsWith('=') ? raw : undefined}
        onFocus={() => { onSelect(); if (!fixed) setDraft(raw); }} onChange={e => setDraft(e.target.value)}
        onBlur={() => { if (!cancel.current && draft !== null && draft !== raw) onCommit(draft); cancel.current = false; setDraft(null); }}
        onKeyDown={e => {
          if (e.key === 'Escape') { cancel.current = true; e.currentTarget.blur(); }
          if (e.key === 'Enter') { e.preventDefault(); const next = document.querySelector(`[data-cell="${r + (e.shiftKey ? -1 : 1)}:${c}"]`); e.currentTarget.blur(); next?.focus(); }
        }} />
    </td>
  );
}
function ColumnPanel({ sheet, column, setSheet, onClose }) {
  const set = patch => setSheet(s => ({ ...s, columns: s.columns.map(c => (c.id === column.id ? { ...c, ...patch } : c)) }));
  const format = column.format || { type: 'auto' }, rules = column.rules || [], index = sheet.columns.indexOf(column);
  return (
    <Panel title={`Column ${colLetter(index)}`} onClose={onClose}>
      <Field label="Name"><input value={column.name} maxLength={80} onChange={e => set({ name: e.target.value })} /></Field>
      <Field label="Format"><select value={format.type} onChange={e => set({ format: { ...format, type: e.target.value } })}>{Object.entries(FORMATS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      {['number', 'currency', 'percent'].includes(format.type) && <Field label="Decimal places"><input type="number" min="0" max="6" value={format.decimals ?? ''} placeholder="Automatic" onChange={e => set({ format: { ...format, decimals: e.target.value === '' ? undefined : Math.max(0, Math.min(6, Math.floor(+e.target.value))) } })} /></Field>}
      {format.type === 'currency' && <Field label="Currency"><select value={format.currency || 'INR'} onChange={e => set({ format: { ...format, currency: e.target.value } })}>{CURRENCIES.map(c => <option key={c}>{c}</option>)}</select></Field>}
      <Field label="Show in tables as"><select value={column.display || 'text'} onChange={e => set({ display: e.target.value })}>{Object.entries(CELL_DISPLAYS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      <Field label="Calculated column" hint="Write the formula for the first row (row 2), for example =D2*E2. It fills down every row and is kept when you re-upload. Leave empty for normal cells.">
        <input value={column.formula || ''} placeholder="=D2*E2" onChange={e => set({ formula: e.target.value.trim() ? (e.target.value.startsWith('=') ? e.target.value : '=' + e.target.value) : undefined })} />
      </Field>
      <h3>Colour rules</h3>
      <p className="wb-hint">The first matching rule colours the cell, or the pill.</p>
      {rules.map((rule, i) => (
        <div className="wb-rule" key={i}>
          <select aria-label="Condition" value={rule.op} onChange={e => set({ rules: rules.map((x, j) => (j === i ? { ...x, op: e.target.value } : x)) })}>{Object.entries(RULE_OPS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          {rule.op !== 'empty' && <input aria-label="Value" value={rule.value ?? ''} onChange={e => set({ rules: rules.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })} />}
          <select aria-label="Colour" className={`tone-${rule.color}`} value={rule.color} onChange={e => set({ rules: rules.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)) })}>{RULE_COLORS.map(k => <option key={k} value={k}>{k}</option>)}</select>
          <IconButton icon="X" title="Remove rule" onClick={() => set({ rules: rules.filter((_, j) => j !== i) })} />
        </div>
      ))}
      <button className="wb-btn" onClick={() => set({ rules: [...rules, { op: '<', value: '0', color: 'red' }] })}><Icon name="Plus" size={15} /> Add rule</button>
      <button className="wb-btn danger" onClick={() => { if (confirm(`Delete column “${column.name}”? Formulas that point at later columns are not adjusted.`)) { setSheet(s => ({ ...s, columns: s.columns.filter((_, i) => i !== index), rows: s.rows.map(r => r.filter((_, i) => i !== index)), access: { identityColumnId: s.access?.identityColumnId === column.id ? '' : s.access?.identityColumnId, managerColumnId: s.access?.managerColumnId === column.id ? '' : s.access?.managerColumnId } })); onClose(); } }}><Icon name="Trash2" size={15} /> Delete column</button>
    </Panel>
  );
}
function AccessPanel({ sheet, setSheet, onClose }) {
  const access = sheet.access || {}, set = patch => setSheet(s => ({ ...s, access: { ...access, ...patch } })), summary = accessSummary(sheet);
  return (
    <Panel title="Rows each person sees" onClose={onClose}>
      <p className="wb-hint">Roles on a page decide who can open this sheet’s tables and reports. These settings decide which rows inside it each person gets.</p>
      <Field label="Identity column (email)" hint="Each person sees only rows with their sign-in email here. Leave empty so everyone who can read the sheet sees every row."><select value={access.identityColumnId || ''} onChange={e => set({ identityColumnId: e.target.value })}><option value="">Everyone sees every row</option>{sheet.columns.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      {access.identityColumnId && <Field label="Manager column (optional)" hint="People named here also see these rows, so a team lead sees their team. Several emails can be separated by commas."><select value={access.managerColumnId || ''} onChange={e => set({ managerColumnId: e.target.value })}><option value="">No manager column</option>{sheet.columns.filter(c => c.id !== access.identityColumnId).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>}
      {access.identityColumnId && <p className="wb-note">{summary.people} people have rows here.{summary.orphanRows ? ` ${summary.orphanRows} rows have no valid email, so only admins see them.` : ''}</p>}
    </Panel>
  );
}

// ---------- Modals ----------
function NewTableModal({ taken, onCreate, onClose }) {
  const [name, setName] = useState('New table'), [cols, setCols] = useState('Date, Item, Amount, Notes');
  return (
    <Modal title="Blank table" onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); const names = cols.split(',').map(c => c.trim()).filter(Boolean); if (names.length) onCreate(blankSheet(name.trim() || 'New table', names, taken)); }}>
        <Field label="Name"><input autoFocus value={name} maxLength={60} onChange={e => setName(e.target.value)} /></Field>
        <Field label="Columns, comma separated" hint="Added by and Added on are recorded automatically for every row. Add an Email column if each person should only see their own rows."><input value={cols} onChange={e => setCols(e.target.value)} /></Field>
        <div className="modal-actions"><button type="button" className="wb-btn" onClick={onClose}>Cancel</button><button className="wb-btn primary">Create table</button></div>
      </form>
    </Modal>
  );
}
function RefreshModal({ pending, onApply, onClose }) {
  const s = pending.summary;
  return (
    <Modal title="Update this sheet?" onClose={onClose}>
      <ul className="wb-diff"><li><b>{s.before}</b> to <b>{s.after}</b> rows</li><li className="add">{s.added} new</li><li className="chg">{s.changed} changed</li><li className="del">{s.removed} removed</li></ul>
      <p className="wb-hint">Rows are matched by the first column, and matched rows keep who added them. Formulas, formats, colour rules and access settings are kept.</p>
      {s.newColumns.length > 0 && <p className="wb-note">New columns: {s.newColumns.join(', ')}</p>}
      {s.missingColumns.length > 0 && <p className="wb-note warn">Not in the new file, kept but empty: {s.missingColumns.join(', ')}</p>}
      <div className="modal-actions"><button className="wb-btn" onClick={onClose}>Cancel</button><button className="wb-btn primary" onClick={onApply}>Update sheet</button></div>
    </Modal>
  );
}
function NotifyModal({ name, link, recipients, user, onClose }) {
  const [copied, setCopied] = useState(false);
  const subject = `${name} is updated`, body = `Hi,\n\n${name} has been updated. Open it here and sign in with your work email:\n${link}\n\nThanks,\n${user.displayName || ''}`;
  const mailto = `mailto:?bcc=${encodeURIComponent(recipients.join(','))}&subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  return (
    <Modal title="Published. Tell your team?" onClose={onClose}>
      <p className="wb-muted">{recipients.length} {recipients.length === 1 ? 'person has' : 'people have'} their own page ready.</p>
      <Field label="Link"><input readOnly value={link} onFocus={e => e.target.select()} /></Field>
      <div className="modal-actions">
        <button className="wb-btn" onClick={async () => { await navigator.clipboard.writeText(`${subject}\n\n${body}\n\nTo: ${recipients.join(', ')}`); setCopied(true); }}><Icon name="Copy" size={15} /> {copied ? 'Copied' : 'Copy message'}</button>
        <a className="wb-btn primary" href={mailto}><Icon name="Mail" size={15} /> Email the team</a>
      </div>
      <p className="wb-hint">Opens your email app with everyone in BCC. For a long list, copy the message instead.</p>
    </Modal>
  );
}
