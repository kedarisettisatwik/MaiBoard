import EntityTables from './EntityTables';
import React, { useState, useEffect, useCallback, lazy, Suspense } from "react";
import {
  onAuthStateChanged,
  signOut,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  updateProfile,
} from "firebase/auth";
import { auth, watchProjects, createProject, removeProject, watchShared, watchSaved, removeBookmark } from "./firebase";
import { blankBoard, sampleBoard, readableError } from "./model";
import {
  Logo,
  Icon,
  IconButton,
  Modal,
  Field,
  ErrorMessage,
  Spinner,
} from "./ui";
import Landing from "./Landing";
import {createSample} from "./templates";
import './compactCards.css';
import './collaboration.css';
import {NewProjectModal,EditorSession} from './Sharing';
import { NewDashboardModal } from './People';
import { blankWorkbook, isWorkbook } from './workbook.js';
import { workbookTemplates, createWorkbookTemplate } from './workbookTemplates.js';
import './workbook.css';
export const openProjectTab=path=>window.open(`${location.origin}${location.pathname}#${path}`,'_blank','noopener,noreferrer');
const Editor = lazy(() => import("./Editor")),
  Viewer = lazy(() => import("./Viewer")),
  ProjectSwitch = lazy(() => import("./WorkbookEditor").then(m => ({ default: m.ProjectSwitch }))),
  FormulaGuide = lazy(() => import("./FormulaGuide"));
export const navigate = (path) => {
  location.hash = path;
};
export default function App() {
  const [user, setUser] = useState(null),
    [authReady, setAuthReady] = useState(false),
    [route, setRoute] = useState(location.hash.slice(1) || "/"),
    [authMode, setAuthMode] = useState(null),
    [toast, setToast] = useState("");
  useEffect(
    () =>
      onAuthStateChanged(auth, (u) => {
        setUser(u);
        setAuthReady(true);
      }),
    [],
  );
  useEffect(() => {
    const onHash = () => {
      const next=location.hash.slice(1)||'/';if(next===route)return;
      const event=new CustomEvent('maiboard-before-navigate',{cancelable:true,detail:{proceed:()=>{history.replaceState(null,'','#'+next);setRoute(next);}}});
      if(!window.dispatchEvent(event)){history.pushState(null,'','#'+route);return;}
      setRoute(next);
    };
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, [route]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 5000);
    return () => clearTimeout(timer);
  }, [toast]);
  const notify = useCallback((text) => setToast(text), []);
  const logout = async () => {
    try {
      await signOut(auth);
      navigate("/");
    } catch (e) {
      notify(readableError(e));
    }
  };
  const savedLiveId=route.startsWith('/saved-live/')?route.slice(12):null;
  const savedEditId=route.startsWith('/saved-edit/')?route.slice(12):null;
  const liveId = route.startsWith('/live/') ? route.slice(6) : null,
    viewerId = route.startsWith("/view/") ? route.slice(6) : null,
    projectId = route.startsWith("/project/") ? route.slice(9) : null;
  return (
    <>
      <Suspense fallback={<Spinner />}>
        {savedLiveId ? (!authReady?<Spinner/>:user?<Viewer key={'saved-live-'+savedLiveId} personal live id={savedLiveId} user={user}/>:<div className="load-error"><Logo/><h1>Sign in to open your Live view</h1><button className="btn primary" onClick={()=>setAuthMode('signin')}>Sign in</button></div>) : savedEditId ? (!authReady?<Spinner/>:user?<Editor key={'saved-'+savedEditId} personal id={savedEditId} ownerUid={user.uid} user={user} notify={notify} onExit={()=>navigate('/')} onLogout={logout}/>:<div className="load-error"><Logo/><h1>Sign in to edit your additions</h1><button className="btn primary" onClick={()=>setAuthMode('signin')}>Sign in</button></div>) : liveId ? (!authReady ? <Spinner/> : user ? <EditorSession key={`${liveId.includes('/')?liveId.split('/')[0]:user.uid}/${liveId.split('/').at(-1)}`} ownerUid={liveId.includes('/')?liveId.split('/')[0]:user.uid} id={liveId.split('/').at(-1)} user={user} onExit={()=>navigate('/')}>{sessionId=><Viewer id={liveId.split('/').at(-1)} ownerUid={liveId.includes('/')?liveId.split('/')[0]:user.uid} sessionId={sessionId} live user={user}/>}</EditorSession> : <div className="load-error"><Logo/><h1>Sign in to open Live mode</h1><p>Owners and invited editors can manage table data.</p><button className="btn primary" onClick={()=>setAuthMode('signin')}>Sign in</button></div>) : viewerId ? (
          <Viewer id={viewerId} user={user} onSignIn={()=>setAuthMode("signin")} />
        ) : route === "/formulas" ? (
          <FormulaGuide />
        ) : (route === "/demo" || route.startsWith("/sample/")) ? (
          <Editor
            demo
            key={route}
            initialBoard={route.startsWith("/sample/")?createSample(route.slice(8)):undefined}
            user={user}
            notify={notify}
            onExit={() => navigate("/")}
            onSignIn={() => setAuthMode("signin")}
          />
        ) : !authReady ? (
          <Spinner />
        ) : projectId && user ? (
          <EditorSession key={`${projectId.includes('/')?projectId.split('/')[0]:user.uid}/${projectId.split('/').at(-1)}`} ownerUid={projectId.includes("/")?projectId.split("/")[0]:user.uid} id={projectId.split("/").at(-1)} user={user} onExit={()=>navigate("/")}>{sessionId=><ProjectSwitch Legacy={Editor}
            sessionId={sessionId} ownerUid={projectId.includes("/")?projectId.split("/")[0]:user.uid}
            key={`${user.uid}/${projectId}`}
            id={projectId.split("/").at(-1)}
            user={user}
            notify={notify}
            onExit={() => navigate("/")}
            onLogout={logout}
          />}</EditorSession>
        ) : user ? (
          <Dashboard user={user} notify={notify} onLogout={logout} />
        ) : (
          <Landing onAuth={setAuthMode} onDemo={() => navigate("/demo")} />
        )}
      </Suspense>
      {authMode && (
        <AuthModal
          mode={authMode}
          setMode={setAuthMode}
          onClose={() => setAuthMode(null)}
          notify={notify}
        />
      )}
      <div className={`toast ${toast ? "visible" : ""}`} role="status">
        <Icon name="CheckCircle2" size={17} />
        {toast}
      </div>
    </>
  );
}
function AuthModal({ mode, setMode, onClose, notify }) {
  const [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [name, setName] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [sent, setSent] = useState(false);
  useEffect(() => {
    setError("");
    setSent(false);
  }, [mode]);
  const submit = async (e) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      if (mode === "reset") {
        await sendPasswordResetEmail(auth, email);
        setSent(true);
      } else if (mode === "signup") {
        const result = await createUserWithEmailAndPassword(
          auth,
          email,
          password,
        );
        await updateProfile(result.user, { displayName: name.trim() });
        notify("Welcome to MaiBoard. Your ideas have a home.");
        onClose();
        if (!location.hash.startsWith("#/view/")) navigate("/");
      } else {
        await signInWithEmailAndPassword(auth, email, password);
        onClose();
        if (!/\/(project|live|view|saved-edit|saved-live)\//.test(location.hash)) navigate("/");
      }
    } catch (e) {
      setError(readableError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      closeOnBackdrop={false}
      title={
        mode === "signup"
          ? "Make room for your ideas."
          : mode === "reset"
            ? "A fresh start."
            : "Welcome back."
      }
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <p className="muted">
        {mode === "signup"
          ? "Create your free workspace and start connecting the dots."
          : mode === "reset"
            ? "We’ll email you a link to reset your password."
            : "Your next big idea is right where you left it."}
      </p>
      {sent ? (
        <div className="reset-success">
          <Icon name="Mail" size={34} />
          <h3>Check your inbox.</h3>
          <p>
            If an account exists for {email}, a password reset link is on its
            way.
          </p>
          <button className="btn primary" onClick={() => setMode("signin")}>
            Back to sign in
          </button>
        </div>
      ) : (
        <form onSubmit={submit}>
          {mode === "signup" && (
            <Field label="Your name">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                autoComplete="name"
                maxLength={80}
                placeholder="What should we call you?"
              />
            </Field>
          )}
          <Field label="Email address">
            <input
              autoFocus
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
              placeholder="you@example.com"
            />
          </Field>
          {mode !== "reset" && (
            <Field
              label="Password"
              hint={mode === "signup" ? "At least 8 characters." : undefined}
            >
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={mode === "signup" ? 8 : 1}
                required
                autoComplete={
                  mode === "signup" ? "new-password" : "current-password"
                }
                placeholder="Your password"
              />
            </Field>
          )}
          {mode === "signin" && (
            <button
              type="button"
              className="text-button forgot"
              onClick={() => setMode("reset")}
            >
              Forgot password?
            </button>
          )}
          <ErrorMessage>{error}</ErrorMessage>
          <button className="btn primary full" disabled={busy}>
            {busy ? <Icon name="Loader2" className="spin" size={17} /> : null}
            {mode === "reset"
              ? "Send reset link"
              : mode === "signup"
                ? "Create account"
                : "Sign in"}
          </button>
          {mode !== "reset" && (
            <p className="auth-switch">
              {mode === "signin"
                ? "New to MaiBoard?"
                : "Already have a workspace?"}{" "}
              <button
                type="button"
                className="text-button"
                onClick={() => setMode(mode === "signin" ? "signup" : "signin")}
              >
                {mode === "signin" ? "Create an account" : "Sign in"}
              </button>
            </p>
          )}
          {mode === "reset" && (
            <button
              type="button"
              className="text-button full"
              onClick={() => setMode("signin")}
            >
              Back to sign in
            </button>
          )}
        </form>
      )}
    </Modal>
  );
}
function Dashboard({ user, notify, onLogout }) {
  const [projects, setProjects] = useState([]),
    [shared,setShared]=useState([]),[added,setAdded]=useState([]),[saved,setSaved]=useState([]),[tab,setTab]=useState("all"),[creating,setCreating]=useState(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [search, setSearch] = useState(""),
[busy, setBusy] = useState(false),
    [deleting, setDeleting] = useState(null),
    [retry, setRetry] = useState(0);
  useEffect(() => {
    setLoading(true);
    setError("");
    return watchProjects(
      user.uid,
      (p) => {
        setProjects(p);
        setLoading(false);
      },
      (e) => {
        setError(readableError(e));
        setLoading(false);
      },
    );
  }, [user.uid, retry]);
  useEffect(()=>{const stops=[watchSaved(user.uid,setSaved,e=>notify(readableError(e)))];if(user.email)stops.push(watchShared(user.email,items=>{setShared(items.filter(p=>p.role==='editor'));setAdded(items);},e=>notify(readableError(e))));return()=>stops.forEach(stop=>stop());},[user.uid,user.email]);
  const make = () => setCreating(blankWorkbook('Untitled dashboard'));
  const savedMap=new Map(saved.map(p=>[p.publicationId,{...p,bookmark:true}]));for(const invite of added){const key=invite.publicationId||invite.id;savedMap.set(key,{...invite,...savedMap.get(key),id:key,added:true});}const savedProjects=[...savedMap.values()];
  const sourceProjects=tab==='shared'?shared:tab==='saved'?savedProjects:projects;
  const filtered = sourceProjects.filter(p=>p.name.toLowerCase().includes(search.toLowerCase())),
    displayName = user.displayName || user.email?.split("@")[0] || "Creator";
  return (
    <div className="dashboard">
      <nav className="app-nav">
        <Logo onClick={() => navigate("/")} />
        <span className="nav-divider" />
        <span className="nav-label">Your workspace</span>
        <div className="nav-account">
          <span className="user-avatar">{displayName[0].toUpperCase()}</span>
          <span>{displayName}</span>
          <button className="btn subtle" onClick={onLogout}>
            <Icon name="LogOut" size={16} /> Log out
          </button>
        </div>
      </nav>
      <div className="dashboard-content">
        <div className="dashboard-intro">
          <div>
            <span className="eyebrow">A LITTLE SPACE FOR BIG IDEAS</span>
            <h1>Your team dashboards.</h1>
            <p>Upload CSV or Excel sheets and share them privately. Everyone sees only their own rows.</p>
          </div>
          <button
            className="btn primary"
            disabled={busy} onClick={() => make()}
          >
            <Icon name="Plus" size={18} /> New dashboard
          </button>
        </div>
        <section className="sample-gallery" aria-label="Templates">
          <div className="sample-heading"><div><h2>Start from a template</h2><p>Sample data with formulas, access rules and reports. Replace it by re-uploading your own file.</p></div><span>Templates</span></div>
          <div className="wb-template-grid"><button className="wb-template" disabled={busy} onClick={()=>make()}><strong><Icon name="Upload" size={18}/>Blank dashboard</strong><span>Upload your own CSV or Excel files.</span></button>{workbookTemplates.map(t=><button className="wb-template" key={t.id} onClick={()=>setCreating(createWorkbookTemplate(t.id))}><strong><Icon name={t.icon} size={18}/>{t.name}</strong><span>{t.text}</span></button>)}</div>
        </section>
        <div className="dashboard-filter">
          <div className="project-filter">
            {[['all','All projects',projects.length],['shared','Shared',shared.length],['saved','Shared with me',savedProjects.length]].map(([value,label,count])=><button key={value} className={`btn ${tab===value?'primary':'subtle'}`} onClick={()=>setTab(value)}>{label} <span>{count}</span></button>)}
          </div>
          <label className="search-field">
            <Icon name="Search" size={17} />
            <input
              aria-label="Search projects"
              placeholder="Find a project…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
        </div>
        <ErrorMessage>{error}</ErrorMessage>
        {error && (
          <button className="btn" onClick={() => setRetry((x) => x + 1)}>
            <Icon name="RefreshCw" size={16} /> Retry connection
          </button>
        )}
        {tab==='tables'?<EntityTables user={user} notify={notify} search={search}/>:loading ? (
          <Spinner text="Gathering your projects…" />
        ) : (
          <div className="project-grid">
            {filtered.map((p) => {
              let board;
              try {
                board = JSON.parse(p.boardJson);
              } catch {
                board = blankBoard(p.name);
              }
              return (
                <article className="project-card" key={p.id}>
                  <button
                    className="project-preview"
                    onClick={() => openProjectTab(tab==='saved'?`/view/${p.publicationId}`:tab==='shared'?`/project/${p.ownerUid}/${p.projectId}`:`/project/${p.id}`)}
                    aria-label={`Open ${p.name}`} disabled={tab==='saved'&&!p.publicationId}
                  >
                    <MiniBoard board={board} />
                    {p.publicationId && (
                      <span className="published-tag">
                        <Icon name="Globe" size={12} /> Published
                      </span>
                    )}
                  </button>
                  <div className="project-card-info">
                    <button disabled={tab==='saved'&&!p.publicationId} onClick={() => openProjectTab(tab==='saved'?`/view/${p.publicationId}`:tab==='shared'?`/project/${p.ownerUid}/${p.projectId}`:`/project/${p.id}`)}>
                      <h3>{p.name}</h3>
                      <p>
                        {tab==='saved'?(p.publicationId?'Published link':'Awaiting publication'):tab==='shared'?'Shared editor access':(isWorkbook(board)?`${board.sheets.length} ${board.sheets.length===1?'sheet':'sheets'}`:`${p.blockCount||0} blocks`)} <span>·</span>{" "}
                        {(p.updatedAt||p.savedAt)?.toDate?.().toLocaleDateString(undefined, {
                          month: "short",
                          day: "numeric",
                        }) || "Just created"}
                      </p>
                    </button>
                    {tab==='saved'&&<div className="saved-card-actions"><IconButton icon="Eye" title="Published view" disabled={!p.publicationId} onClick={()=>openProjectTab('/view/'+p.publicationId)}/><IconButton icon="Pencil" title="Edit my additions" disabled={!p.publicationId} onClick={()=>openProjectTab('/saved-edit/'+p.publicationId)}/></div>}
                    <IconButton
                      icon="Trash2"
                      title={`${tab==='saved'?'Remove saved link':'Delete'} ${p.name}`}
                      onClick={async () => {if(tab==='saved'){try{await removeBookmark(p.id);}catch(e){notify(e.message);}}else if(tab==='all')setDeleting(p);}}
                      disabled={tab==='shared'||(tab==='saved'&&!p.bookmark)}
                    />
                  </div>
                </article>
              );
            })}

          </div>
        )}
        {tab!=='tables' && !loading && search && !filtered.length && (
          <p className="empty-search">No projects match “{search}”.</p>
        )}
        <div className="workspace-note">
          <Icon name="Cloud" size={16} />
          <span>
            Your projects are saved securely to your Firebase account.
          </span>
        </div>
      </div>
      {creating&&isWorkbook(creating)&&<NewDashboardModal board={creating} onClose={()=>setCreating(null)} onCreate={async(board,sharing)=>{const id=await createProject(user.uid,board,sharing);setCreating(null);openProjectTab('/project/'+id);notify('Dashboard created. Open it from All projects if your browser blocked the new tab.');}}/>}
      {creating&&!isWorkbook(creating)&&<NewProjectModal board={creating} onClose={()=>setCreating(null)} onCreate={async(board,sharing)=>{const id=await createProject(user.uid,board,sharing);setCreating(null);openProjectTab('/project/'+id);notify('Project created. Open it from All projects if your browser blocked the new tab.');}}/>}
      {deleting && (
        <Modal
          title="Delete this project?"
          onClose={() => {
            if (!busy) setDeleting(null);
          }}
        >
          <p>
            “{deleting.name}”, its source CSV files, and its published
            presentation will be permanently deleted.
          </p>
          <ErrorMessage>{error}</ErrorMessage>
          <div className="modal-actions">
            <button
              className="btn"
              disabled={busy}
              onClick={() => setDeleting(null)}
            >
              Keep project
            </button>
            <button
              className="btn danger filled"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await removeProject(user.uid, deleting);
                  setDeleting(null);
                  notify("Project deleted.");
                } catch (e) {
                  setError(readableError(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              Delete project
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
export function MiniBoard({ board }) {
  if (isWorkbook(board)) return <div className="mini-board"><div className="mini-sheets">{board.sheets.slice(0, 4).map(s => <span key={s.id}><Icon name="FileSpreadsheet" size={13} />{s.name}</span>)}{!board.sheets.length && <span><Icon name="Upload" size={13} />No sheets yet</span>}</div></div>;
  return (
    <div className="mini-board">
      {board.blocks.slice(0, 6).map((b, i) => (
        <div
          key={b.id}
          className={`mini-block mini-${b.type}`}
          style={{
            left: 20 + (i % 3) * 92,
            top: 28 + Math.floor(i / 3) * 75,
            background: b.style?.background || "#fff",
            transform: `rotate(${i % 2 ? 1 : -2}deg)`,
          }}
        >
          <div />
          <span />
          <span />
          <span />
        </div>
      ))}
      {!board.blocks.length && (
        <div className="mini-blank">
          <Icon name="Plus" size={26} />
        </div>
      )}
    </div>
  );
}
