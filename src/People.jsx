import React, { useRef, useState } from 'react';
import { Icon, IconButton, Modal, Field, ErrorMessage } from './ui';
import { cleanPeople, validatePeople, peopleFromUpload, readUpload, sharingFromPeople } from './workbook.js';
import { readableError, uid } from './model';

// People are edited as rows; roles are typed comma separated, like a spreadsheet cell.
export function PeopleEditor({ people, onChange, readOnly = false }) {
  const file = useRef(), [error, setError] = useState('');
  const set = (i, patch) => onChange(people.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const roles = [...new Set(people.flatMap(p => (Array.isArray(p.roles) ? p.roles : String(p.roles).split(',')).map(r => r.trim()).filter(Boolean)))].sort();
  return (
    <div className="wb-people">
      <table className="wb-people-table">
        <thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Roles, comma separated</th><th scope="col">Admin</th><th scope="col"><span className="visually-hidden">Remove</span></th></tr></thead>
        <tbody>
          {people.map((p, i) => (
            <tr key={p.id}>
              <td><input aria-label="Name" value={p.name} disabled={readOnly} maxLength={100} placeholder="Asha Rao" onChange={e => set(i, { name: e.target.value })} /></td>
              <td><input aria-label="Email" type="email" value={p.email} disabled={readOnly} placeholder="asha@company.com" onChange={e => set(i, { email: e.target.value })} /></td>
              <td><input aria-label="Roles" value={Array.isArray(p.roles) ? p.roles.join(', ') : p.roles} disabled={readOnly} placeholder="Sales, Lead" onChange={e => set(i, { roles: e.target.value })} /></td>
              <td className="center"><input type="checkbox" aria-label={`${p.name || p.email || 'Person'} is an admin`} checked={!!p.admin} disabled={readOnly} onChange={e => set(i, { admin: e.target.checked })} /></td>
              <td>{!readOnly && <IconButton icon="Trash2" title={`Remove ${p.name || p.email || 'person'}`} onClick={() => onChange(people.filter((_, j) => j !== i))} />}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!people.length && <p className="wb-empty">No people yet. Add them one by one or import a CSV with Name, Email and Roles columns.</p>}
      {!readOnly && <div className="wb-row-actions">
        <button type="button" className="wb-btn" onClick={() => onChange([...people, { id: uid(), name: '', email: '', roles: '', admin: false }])}><Icon name="Plus" size={15} /> Add person</button>
        <button type="button" className="wb-btn" onClick={() => file.current.click()}><Icon name="Upload" size={15} /> Import CSV or Excel</button>
        <input ref={file} type="file" hidden accept=".csv,.xlsx,.txt" onChange={async e => { setError(''); try { const [upload] = await readUpload(e.target.files[0]); const added = peopleFromUpload(upload), known = new Set(people.map(p => String(p.email).toLowerCase())); onChange([...people, ...added.filter(p => !known.has(p.email))]); } catch (err) { setError(readableError(err)); } e.target.value = ''; }} />
      </div>}
      <ErrorMessage>{error}</ErrorMessage>
      {roles.length > 0 && <p className="wb-muted">Roles in use: {roles.join(', ')}. Everyone also has the role “everyone”. Admins see and edit everything.</p>}
    </div>
  );
}
export function NewDashboardModal({ board, onCreate, onClose }) {
  const [name, setName] = useState(board.name), [people, setPeople] = useState(board.people?.length ? board.people : [{ id: uid(), name: '', email: '', roles: '', admin: false }]), [busy, setBusy] = useState(false), [error, setError] = useState('');
  return (
    <Modal wide title="Create dashboard" onClose={() => !busy && onClose()}>
      <form onSubmit={async e => {
        e.preventDefault(); setError('');
        try {
          const clean = validatePeople(cleanPeople(people.filter(p => p.email || p.name)));
          setBusy(true);
          await onCreate({ ...board, name: name.trim() || 'Untitled dashboard', people: clean }, sharingFromPeople(clean));
        } catch (err) { setError(readableError(err)); setBusy(false); }
      }}>
        <Field label="Dashboard name"><input autoFocus value={name} maxLength={100} onChange={e => setName(e.target.value)} /></Field>
        <h3 className="wb-form-head">People</h3>
        <p className="wb-muted">Only these people can open the dashboard, after signing in with their email. Roles decide which blocks each person sees and which tables they can add rows to.</p>
        <PeopleEditor people={people} onChange={setPeople} />
        <ErrorMessage>{error}</ErrorMessage>
        <div className="modal-actions"><button type="button" className="wb-btn" onClick={onClose} disabled={busy}>Cancel</button><button className="wb-btn primary" disabled={busy}>{busy ? 'Creating' : 'Create dashboard'}</button></div>
      </form>
    </Modal>
  );
}
