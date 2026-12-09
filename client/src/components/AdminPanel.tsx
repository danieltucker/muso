import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { timeAgo } from '../lib/recents';
import { thumbUrl } from '../lib/thumb';
import type { AdminAnalytics, AdminState, Health, Notify, User } from '../types';

interface Props {
  health: Health | null;
  notify: Notify;
  /** signed-in user — an admin-role session unlocks the panel without a key */
  me: User | null;
}

const KEY_STORAGE = 'muso.adminKey';

export default function AdminPanel({ health, notify, me }: Props) {
  const [key, setKey] = useState(() => {
    try {
      return localStorage.getItem(KEY_STORAGE) ?? '';
    } catch {
      return '';
    }
  });
  const [unlocked, setUnlocked] = useState(false);
  const [state, setState] = useState<AdminState | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [analytics, setAnalytics] = useState<AdminAnalytics | null>(null);
  const [resetPw, setResetPw] = useState<Record<string, string>>({});
  const [newUser, setNewUser] = useState<{ username: string; password: string; role: 'admin' | 'user' }>({
    username: '',
    password: '',
    role: 'user',
  });
  const [busy, setBusy] = useState(false);
  const [newCategory, setNewCategory] = useState('');

  // Admin access: ADMIN_KEY (typed once, stored locally) or a signed-in admin.
  const adminAllowed = Boolean(health?.adminEnabled) || me?.role === 'admin';

  const load = useCallback(
    async (k: string) => {
      try {
        const [s, u, a] = await Promise.all([api.adminState(k), api.adminUsers(k), api.adminAnalytics(k)]);
        setState(s);
        setUsers(u.users);
        setAnalytics(a);
        setUnlocked(true);
      } catch (e) {
        setUnlocked(false);
        setState(null);
        notify((e as Error).message, 'error');
      }
    },
    [notify]
  );

  // An admin-role session unlocks the panel without any key.
  useEffect(() => {
    if (me?.role === 'admin') void load(key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.role]);

  // Try a stored key exactly once when the server reports admin is enabled.
  // Never while typing — that would fire a request (and a failed attempt) per
  // keystroke. Unlocking only happens via the button or Enter.
  const triedRef = useRef(false);
  useEffect(() => {
    if (!health?.adminEnabled || triedRef.current) return;
    triedRef.current = true;
    if (key) void load(key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [health?.adminEnabled]);

  function unlock() {
    const k = key.trim();
    if (!k) return;
    try {
      localStorage.setItem(KEY_STORAGE, k);
    } catch {
      // non-fatal
    }
    void load(k);
  }

  function lock() {
    if (me?.role === 'admin') {
      notify('Admin access comes from your signed-in account');
      return;
    }
    try {
      localStorage.removeItem(KEY_STORAGE);
    } catch {
      // non-fatal
    }
    setKey('');
    setUnlocked(false);
    setState(null);
  }

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    try {
      await fn();
      await load(key);
    } catch (e) {
      notify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  if (health && !adminAllowed) {
    return (
      <div className="admin">
        <h2 className="admin-title">Admin</h2>
        <p className="note">
          The admin panel is disabled. Set <code>ADMIN_KEY</code> in the <code>.env</code> file (any long random
          string), restart the server, and the panel will ask for that key — or sign in with an account that has the
          admin role.
        </p>
      </div>
    );
  }

  if (!unlocked && me?.role !== 'admin') {
    return (
      <div className="admin admin-login">
        <h2 className="admin-title">Admin</h2>
        <p className="note">Enter the admin key from your .env file (ADMIN_KEY), or sign in with an admin account.</p>
        <div className="row">
          <input
            type="password"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && unlock()}
            placeholder="Admin key"
            autoComplete="off"
          />
          <button className="btn btn-primary" onClick={unlock} disabled={!key.trim()}>
            Unlock
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="admin">
      <div className="gallery-head">
        <h2 className="admin-title">Admin</h2>
        <button className="btn btn-small btn-ghost" onClick={lock}>
          Lock
        </button>
      </div>

      <section className="admin-section">
        <h3 className="admin-heading">
          Reference images {state ? `(${state.references.length})` : ''}
        </h3>
        <p className="note">
          Every upload is attributed to the IP that sent it. Removing a reference from a prompt keeps its file here
          (marked <em>removed</em>) — restore it, or delete it permanently.
        </p>
        {!state || state.references.length === 0 ? (
          <p className="note">No reference images stored.</p>
        ) : (
          state.references.map((r) => (
            <div className="admin-ref" key={r.id}>
              <img className="admin-ref-thumb" src={thumbUrl(r.url, 'references')} alt="" loading="lazy" decoding="async" />
              <div className="admin-ref-info">
                <span className="admin-ref-token">{`@${r.token}`}</span>
                <span className="admin-ref-name" title={r.name}>
                  {r.name}
                </span>
                {r.description && <span className="admin-ref-desc">{r.description}</span>}
              </div>
              <span
                className={`chip ${r.nsfw === true ? 'danger' : r.nsfw === false ? 'accent' : ''}`}
                title={
                  r.nsfw === true
                    ? 'Flagged as adult content'
                    : r.nsfw === false
                      ? 'Screened — no adult content found'
                      : 'Not screened yet'
                }
              >
                {r.nsfw === true ? '⚠ NSFW' : r.nsfw === false ? 'clean' : 'unscreened'}
              </span>
              <span className="chip" title="Owning user">
                {users.find((u) => u.id === r.userId)?.username ?? 'unowned'}
              </span>
              <span className="chip" title="IP that uploaded this reference">
                {r.ip || 'no ip'}
              </span>
              {r.removed && (
                <span className="chip danger" title={`Removed from prompts on ${r.removedAt ?? 'unknown date'} — file kept`}>
                  removed
                </span>
              )}
              {r.removed ? (
                <button
                  className="btn btn-small"
                  disabled={busy}
                  title="Put this reference back into prompts"
                  onClick={() => act(() => api.adminRestoreReference(key, r.id))}
                >
                  Restore
                </button>
              ) : (
                <button
                  className="btn btn-small btn-ghost"
                  disabled={busy}
                  title="Screen this image again"
                  onClick={() => act(() => api.adminScanReference(key, r.id))}
                >
                  Re-screen
                </button>
              )}
              <button
                className="btn btn-small btn-ghost btn-danger"
                disabled={busy}
                title="Delete this reference image permanently (file + thumbnails)"
                onClick={() => {
                  if (
                    !window.confirm(
                      `Permanently delete reference “${r.name}”? The file is removed from the server and prompts using @${r.token} stop resolving.`
                    )
                  )
                    return;
                  void act(() => api.adminDeleteReference(key, r.id));
                }}
              >
                ✕
              </button>
            </div>
          ))
        )}
      </section>

      <section className="admin-section">
        <h3 className="admin-heading">Users ({users.length})</h3>
        <p className="note">
          Each account owns its prompts, variables, library and reference images. Resetting a password ends that
          user's sessions immediately.
        </p>
        {users.map((u) => (
          <div className="admin-user" key={u.id}>
            <span className={`chip ${u.role === 'admin' ? 'accent' : ''}`}>{u.role}</span>
            <span className="admin-ref-name" title={u.username}>
              {u.username}
            </span>
            {u.totpEnabled && (
              <span className="chip" title="Two-factor authentication is on">
                2FA
              </span>
            )}
            <span className="admin-ip-when">
              {u.lastLoginAt ? `last login ${timeAgo(u.lastLoginAt)}` : 'never signed in'}
            </span>
            <input
              type="password"
              value={resetPw[u.id] ?? ''}
              onChange={(e) => setResetPw((p) => ({ ...p, [u.id]: e.target.value }))}
              placeholder="New password (8+)"
              autoComplete="new-password"
              aria-label={`New password for ${u.username}`}
            />
            <button
              className="btn btn-small btn-ghost"
              disabled={busy || (resetPw[u.id] ?? '').length < 8}
              title={`Reset ${u.username}'s password and end their sessions`}
              onClick={() =>
                act(async () => {
                  await api.adminResetPassword(key, u.id, resetPw[u.id]);
                  setResetPw((p) => ({ ...p, [u.id]: '' }));
                  notify(`Password reset for ${u.username} — their sessions were ended`);
                })
              }
            >
              Reset password
            </button>
          </div>
        ))}
        <div className="row admin-user-new">
          <input
            value={newUser.username}
            onChange={(e) => setNewUser((n) => ({ ...n, username: e.target.value }))}
            placeholder="New username"
            aria-label="New username"
          />
          <input
            type="password"
            value={newUser.password}
            onChange={(e) => setNewUser((n) => ({ ...n, password: e.target.value }))}
            placeholder="Password (8+)"
            autoComplete="new-password"
            aria-label="New user password"
          />
          <select
            value={newUser.role}
            onChange={(e) => setNewUser((n) => ({ ...n, role: e.target.value as 'admin' | 'user' }))}
            aria-label="New user role"
          >
            <option value="user">user</option>
            <option value="admin">admin</option>
          </select>
          <button
            className="btn btn-small"
            disabled={busy || newUser.username.trim().length < 3 || newUser.password.length < 8}
            onClick={() =>
              act(async () => {
                await api.adminCreateUser(key, {
                  username: newUser.username.trim(),
                  password: newUser.password,
                  role: newUser.role,
                });
                setNewUser({ username: '', password: '', role: 'user' });
                notify('User created');
              })
            }
          >
            Add user
          </button>
        </div>
      </section>

      {analytics && (
        <section className="admin-section">
          <h3 className="admin-heading">Activity &amp; analytics</h3>
          <div className="admin-cards">
            <div className="admin-card">
              <span className="admin-card-value">{analytics.totals.users}</span>
              <span className="admin-card-label">users</span>
            </div>
            <div className="admin-card">
              <span className="admin-card-value">{analytics.totals.activeToday}</span>
              <span className="admin-card-label">active today</span>
            </div>
            <div className="admin-card">
              <span className="admin-card-value">{analytics.totals.generations}</span>
              <span className="admin-card-label">generations</span>
            </div>
            <div className="admin-card">
              <span className="admin-card-value">${analytics.totals.totalCost.toFixed(2)}</span>
              <span className="admin-card-label">total spend</span>
            </div>
            <div className="admin-card">
              <span className="admin-card-value">{analytics.totals.downloads}</span>
              <span className="admin-card-label">downloads</span>
            </div>
            <div className="admin-card">
              <span className="admin-card-value">{analytics.totals.opens}</span>
              <span className="admin-card-label">opens</span>
            </div>
            <div className="admin-card">
              <span className="admin-card-value">{analytics.totals.flagged}</span>
              <span className="admin-card-label">flagged NSFW</span>
            </div>
            <div className="admin-card">
              <span className="admin-card-value">{analytics.totals.removedReferences}</span>
              <span className="admin-card-label">removed refs</span>
            </div>
            <div className="admin-card">
              <span className="admin-card-value">{analytics.totals.bans}</span>
              <span className="admin-card-label">banned IPs</span>
            </div>
          </div>

          <div className="admin-analytics-cols">
            <div>
              <h4 className="admin-subheading">Per user</h4>
              {analytics.users.map((u) => (
                <div className="admin-userstat" key={u.id}>
                  <span className="admin-ref-name">{u.username}</span>
                  <span>{u.generations} gen</span>
                  <span>${u.cost.toFixed(2)}</span>
                  <span>{u.downloads} dl</span>
                  <span>{u.opens} opens</span>
                  <span>{u.likes} likes</span>
                  <span>
                    {u.references} refs{u.removedReferences > 0 && ` (${u.removedReferences} removed)`}
                    {u.flaggedReferences > 0 && ` · ${u.flaggedReferences} flagged`}
                  </span>
                  <span>{u.prompts} prompts</span>
                </div>
              ))}
            </div>
            <div>
              <h4 className="admin-subheading">Last 14 days</h4>
              <div className="admin-days">
                {analytics.days
                  .slice()
                  .reverse()
                  .map((d) => {
                    const max = Math.max(1, ...analytics.days.map((x) => x.generations));
                    return (
                      <div className="admin-day" key={d.date}>
                        <span className="admin-day-date">{d.date.slice(5)}</span>
                        <span className="admin-day-bar" style={{ width: `${Math.round((d.generations / max) * 100)}%` }} />
                        <span className="admin-day-nums">
                          {d.generations} gen · {d.activeUsers} active
                        </span>
                      </div>
                    );
                  })}
              </div>
            </div>
          </div>
        </section>
      )}

      <section className="admin-section">
        <h3 className="admin-heading">Categories</h3>
        <p className="note">
          The assistant model must file every image into one of these. Changes apply to new tagging immediately.
        </p>
        <div className="lib-tags" style={{ marginBottom: 10 }}>
          {(state?.categories ?? []).map((c) => (
            <span className="chip accent" key={c}>
              {c}
              <button
                title={`Remove ${c}`}
                disabled={busy || (state?.categories.length ?? 0) <= 1}
                onClick={() =>
                  act(() =>
                    api.adminCategories(
                      key,
                      (state?.categories ?? []).filter((x) => x !== c)
                    )
                  )
                }
              >
                ✕
              </button>
            </span>
          ))}
        </div>
        <div className="row">
          <input
            type="text"
            value={newCategory}
            onChange={(e) => setNewCategory(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && newCategory.trim()) {
                void act(() => api.adminCategories(key, [...(state?.categories ?? []), newCategory.trim()]));
                setNewCategory('');
              }
            }}
            placeholder="New category…"
          />
          <button
            className="btn btn-small"
            disabled={busy || !newCategory.trim()}
            onClick={() => {
              void act(() => api.adminCategories(key, [...(state?.categories ?? []), newCategory.trim()]));
              setNewCategory('');
            }}
          >
            Add
          </button>
        </div>
      </section>

      <section className="admin-section">
        <h3 className="admin-heading">IP log &amp; bans</h3>
        <p className="note">
          Recent API requests from this server. Banned addresses are rejected immediately (403). Note: if you put
          Musō behind a reverse proxy, the logged address is the proxy’s — use the real client IP forwarding there.
        </p>
        {state && state.bans.length > 0 && (
          <div className="lib-tags" style={{ marginBottom: 10 }}>
            {state.bans.map((ip) => (
              <span className="chip danger" key={ip}>
                {ip}
                <button
                  title="Unban"
                  disabled={busy}
                  onClick={() => act(() => api.adminUnban(key, ip))}
                >
                  ✕
                </button>
              </span>
            ))}
          </div>
        )}
        {state && state.ips.length === 0 ? (
          <p className="note">No requests logged yet.</p>
        ) : (
          <div className="admin-iplist">
            {(state?.ips ?? []).map((entry, i) => (
              <div className="admin-ip" key={`${entry.at}-${i}`}>
                <code>{entry.ip}</code>
                <span className="admin-ip-what">
                  {entry.method} {entry.path}
                </span>
                <span className="admin-ip-when">{timeAgo(entry.at)}</span>
                {!state?.bans.includes(entry.ip) && (
                  <button
                    className="btn btn-small btn-ghost btn-danger"
                    disabled={busy}
                    title="Ban this IP"
                    onClick={() => act(() => api.adminBan(key, entry.ip))}
                  >
                    Ban
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        {state && state.ips.length > 0 && (
          <button className="btn btn-small btn-ghost" disabled={busy} onClick={() => act(() => api.adminClearIps(key))}>
            Clear log
          </button>
        )}
      </section>
    </div>
  );
}
