import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { io, type Socket } from "socket.io-client";
import { client, describe, timeAgo, type FeedItem, type Notification, type Person, type Session } from "./api";

// sessionStorage (not localStorage) so two tabs can be logged in as different users for the demo.
const load = (): Session | null => {
  try { return JSON.parse(sessionStorage.getItem("pulse.session") ?? "null"); } catch { return null; }
};

export default function App() {
  const [session, setSession] = useState<Session | null>(load);
  const save = (s: Session | null) => {
    try { s ? sessionStorage.setItem("pulse.session", JSON.stringify(s)) : sessionStorage.removeItem("pulse.session"); } catch { /* ignore */ }
    setSession(s);
  };
  return session ? <Dashboard session={session} onLogout={() => save(null)} /> : <Login onLogin={save} />;
}

function Login({ onLogin }: { onLogin: (s: Session) => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [mode, setMode] = useState<"login" | "register">("login");
  const [error, setError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    try {
      const api = client();
      onLogin(mode === "login" ? await api.login(username, password) : await api.register(username, displayName || username, password));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <main className="narrow">
      <h1>Pulse</h1>
      <p className="muted">Real-time notifications demo. Open two tabs, log in as different users, and interact.</p>
      <form className="card stack" onSubmit={submit}>
        <input placeholder="username" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" />
        {mode === "register" && <input placeholder="display name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />}
        <input placeholder="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        {error && <div className="error">{error}</div>}
        <button>{mode === "login" ? "Log in" : "Create account"}</button>
        <button type="button" className="ghost" onClick={() => setMode(mode === "login" ? "register" : "login")}>
          {mode === "login" ? "New here? Create an account" : "Have an account? Log in"}
        </button>
      </form>
      <p className="muted small">Demo users after <code>npm run seed</code>: priya, daniel, mei, alex (password: password123)</p>
    </main>
  );
}

function Dashboard({ session, onLogout }: { session: Session; onLogout: () => void }) {
  const api = useMemo(() => client(session.token), [session.token]);
  const [people, setPeople] = useState<Person[]>([]);
  const [notes, setNotes] = useState<Notification[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [unread, setUnread] = useState(0);
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [open, setOpen] = useState(false);
  const [live, setLive] = useState(false);
  const [toast, setToast] = useState("");
  const [error, setError] = useState("");
  const socketRef = useRef<Socket | null>(null);

  const guard = useCallback(async (fn: () => Promise<unknown>) => {
    setError("");
    try { await fn(); } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg === "Unauthorized") onLogout();
      setError(msg);
    }
  }, [onLogout]);

  const refresh = useCallback(() => guard(async () => {
    const [p, n, f] = await Promise.all([api.users(), api.notifications(), api.feed()]);
    setPeople(p); setNotes(n.items); setCursor(n.nextCursor); setFeed(f.items);
  }), [api, guard]);

  useEffect(() => { refresh(); }, [refresh]);

  useEffect(() => {
    const socket = io({ auth: { token: session.token }, transports: ["websocket"] });
    socketRef.current = socket;
    socket.on("connect", () => setLive(true));
    socket.on("disconnect", () => setLive(false));
    socket.on("connect_error", (e) => { setLive(false); if (e.message === "Unauthorized") onLogout(); });
    socket.on("unread", (u: { count: number }) => setUnread(u.count));
    socket.on("notification", (n: Notification) => {
      // An aggregated notification updates in place and moves to the top.
      setNotes((prev) => [n, ...prev.filter((x) => x._id !== n._id)]);
      setToast(describe(n));
    });
    return () => { socket.disconnect(); };
  }, [session.token, onLogout]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const postId = `post-by-${session.user.username}`;

  return (
    <main>
      <header className="top">
        <div>
          <h1>Pulse</h1>
          <span className="muted">Signed in as <b>{session.user.displayName}</b> · <span className={live ? "dot on" : "dot"} /> {live ? "live" : "offline"}</span>
        </div>
        <div className="row">
          <button className="bell" onClick={() => setOpen(!open)} aria-label={`Notifications, ${unread} unread`}>
            🔔 {unread > 0 && <span className="badge">{unread > 99 ? "99+" : unread}</span>}
          </button>
          <button className="ghost" onClick={onLogout}>Log out</button>
        </div>
      </header>

      {error && <div className="error">{error}</div>}

      {open && (
        <section className="card">
          <div className="row between">
            <h2>Notifications</h2>
            <button className="ghost" disabled={unread === 0} onClick={() => guard(async () => {
              await api.readAll(); setNotes((p) => p.map((n) => ({ ...n, read: true })));
            })}>Mark all read</button>
          </div>
          {notes.length === 0 ? <p className="muted">Nothing yet.</p> : (
            <ul className="list">
              {notes.map((n) => (
                <li key={n._id} className={n.read ? "" : "unread"} onClick={() => !n.read && guard(async () => {
                  await api.readOne(n._id); setNotes((p) => p.map((x) => (x._id === n._id ? { ...x, read: true } : x)));
                })}>
                  <span>{describe(n)}</span>
                  <small className="muted">{timeAgo(n.updatedAt)}</small>
                </li>
              ))}
            </ul>
          )}
          {cursor && <button className="ghost" onClick={() => guard(async () => {
            const more = await api.notifications(cursor); setNotes((p) => [...p, ...more.items]); setCursor(more.nextCursor);
          })}>Load more</button>}
        </section>
      )}

      <section className="card">
        <h2>People</h2>
        <p className="muted small">Interact with someone; they get a notification instantly in their tab.</p>
        <ul className="list">
          {people.map((p) => (
            <li key={p.id}>
              <span>{p.displayName} <small className="muted">@{p.username}</small></span>
              <span className="row wrap">
                <button className="ghost" onClick={() => guard(async () => { await api.follow(p.id, !p.following); await refresh(); })}>
                  {p.following ? "Unfollow" : "Follow"}
                </button>
                <button onClick={() => guard(() => api.act({ verb: "like", targetId: `post-by-${p.username}`, targetOwner: p.id }))}>Like post</button>
                <button onClick={() => guard(() => api.act({ verb: "comment", targetId: `post-by-${p.username}`, targetOwner: p.id, text: "Great post!" }))}>Comment</button>
                <button onClick={() => guard(() => api.act({ verb: "mention", targetId: postId, targetOwner: session.user.id, mentions: [p.id], text: `Hey @${p.username}, take a look` }))}>Mention</button>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="card">
        <div className="row between"><h2>Feed</h2><button className="ghost" onClick={refresh}>Refresh</button></div>
        {feed.length === 0 ? <p className="muted">Follow people to see their activity here.</p> : (
          <ul className="list">
            {feed.map((f) => (
              <li key={f._id}><span><b>{f.actor.displayName}</b> {f.verb === "follow" ? "followed someone" : `${f.verb}d ${f.targetId}`}{f.text ? `: “${f.text}”` : ""}</span><small className="muted">{timeAgo(f.createdAt)}</small></li>
            ))}
          </ul>
        )}
      </section>

      {toast && <div className="toast" role="status">{toast}</div>}
    </main>
  );
}
