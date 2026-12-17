import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { timeAgo } from '../lib/recents';
import { thumbUrl } from '../lib/thumb';
import { AreaChart, BarsChart } from './AdminCharts';
import ImageViewer from './ImageViewer';
import type { AdminAnalytics, AdminKeyStatus, AdminState, AdminUserActivity, Notify, User } from '../types';

interface Props {
  notify: Notify;
  /** The signed-in admin — the app only mounts this panel for the admin role. */
  me: User;
}

type AdminTabId = 'overview' | 'users' | 'references' | 'categories' | 'keys';
type LaneId = 'image' | 'chat';

/** What an admin can type per lane. Blank = fall back to .env / defaults. */
type LaneInput = { url: string; key: string; model: string };

const KEY_LANES: Record<LaneId, { label: string; desc: string }> = {
  image: {
    label: 'Image generation lane',
    desc: 'Pays for every generation and mobile variant. The endpoint must speak the OpenRouter Image API (POST /images) — OpenRouter itself or a compatible gateway.',
  },
  chat: {
    label: 'Chat & designer lane',
    desc: 'Pays for the prompt designer, auto-tagging and reference screening. Any OpenAI-compatible endpoint works (OpenRouter, or Ollama / LM Studio on your own machine). Pick a vision-capable model — tagging and screening attach images.',
  },
};

/**
 * Model field with autocomplete: free text, but once an endpoint has been
 * tested its model list filters live as you type. Click or ↑/↓+Enter to pick.
 */
function ModelAutocomplete({
  value,
  onChange,
  models,
  placeholder,
  ariaLabel,
}: {
  value: string;
  onChange: (v: string) => void;
  models: string[];
  placeholder: string;
  ariaLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const q = value.trim().toLowerCase();
  const matches = q ? models.filter((m) => m.toLowerCase().includes(q)) : models;
  const shown = matches.slice(0, 60);

  return (
    <div className="autocomplete">
      <input
        type="text"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setHighlight(-1);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setOpen(false);
            return;
          }
          if (!open || !shown.length) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setHighlight((h) => (h + 1) % shown.length);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setHighlight((h) => (h - 1 + shown.length) % shown.length);
          } else if (e.key === 'Enter' && highlight >= 0) {
            e.preventDefault();
            onChange(shown[highlight]);
            setOpen(false);
          }
        }}
        placeholder={placeholder}
        autoComplete="off"
        aria-label={ariaLabel}
      />
      {open && shown.length > 0 && (
        <ul className="autocomplete-list" role="listbox" aria-label="Model suggestions">
          {shown.map((m, i) => (
            <li
              key={m}
              role="option"
              aria-selected={i === highlight}
              className={i === highlight ? 'active' : ''}
              /* mousedown beats the input's blur, so the click lands */
              onMouseDown={(e) => {
                e.preventDefault();
                onChange(m);
                setOpen(false);
              }}
            >
              {m}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function AdminPanel({ notify, me }: Props) {
  const [tab, setTab] = useState<AdminTabId>('overview');
  const [state, setState] = useState<AdminState | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [analytics, setAnalytics] = useState<AdminAnalytics | null>(null);
  const [keyStatus, setKeyStatus] = useState<AdminKeyStatus | null>(null);
  const [laneInputs, setLaneInputs] = useState<Record<LaneId, LaneInput>>({
    image: { url: '', key: '', model: '' },
    chat: { url: '', key: '', model: '' },
  });
  // Per-lane test outcome: error text and/or the model list the endpoint returned.
  const [laneTests, setLaneTests] = useState<Record<LaneId, { error: string; models: string[] } | null>>({
    image: null,
    chat: null,
  });
  const [testingLane, setTestingLane] = useState<LaneId | ''>('');
  // The inputs are seeded from the saved config once, then left alone.
  const seededInputs = useRef(false);
  const [busy, setBusy] = useState(false);
  const [newCategory, setNewCategory] = useState('');
  const [newUser, setNewUser] = useState<{ username: string; password: string; role: 'admin' | 'user' }>({
    username: '',
    password: '',
    role: 'user',
  });
  // One user expands at a time; their activity is fetched on expand.
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [activity, setActivity] = useState<Record<string, AdminUserActivity>>({});
  const [activityLoading, setActivityLoading] = useState(false);
  const [resetPw, setResetPw] = useState('');
  // Click-to-zoom (references tab, per-user images) — full size, zoomable viewer.
  const [zoom, setZoom] = useState<{ url: string; name: string; token?: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const [s, u, a, k] = await Promise.all([api.adminState(), api.adminUsers(), api.adminAnalytics(), api.adminKeys()]);
      setState(s);
      setUsers(u.users);
      setAnalytics(a);
      setKeyStatus(k);
      if (!seededInputs.current) {
        seededInputs.current = true;
        setLaneInputs({
          image: { url: k.image.url, key: '', model: k.image.model },
          chat: { url: k.chat.url, key: '', model: k.chat.model },
        });
      }
    } catch (e) {
      notify((e as Error).message, 'error');
    }
  }, [notify]);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    try {
      await fn();
      await load();
    } catch (e) {
      notify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const patchLane = (lane: LaneId, field: keyof LaneInput, value: string) => {
    setLaneInputs((i) => ({ ...i, [lane]: { ...i[lane], [field]: value } }));
    // Changing endpoint or key invalidates a previous probe's model list.
    if (field !== 'model') setLaneTests((t) => ({ ...t, [lane]: null }));
  };

  function saveLane(lane: LaneId) {
    const v = laneInputs[lane];
    void act(async () => {
      await api.adminSetKeys({ [lane]: { url: v.url.trim(), key: v.key.trim(), model: v.model.trim() } });
      // Keys are write-only: blank the field after saving (the chip shows the
      // tail). The probe result stays — its model list is still useful.
      setLaneInputs((i) => ({ ...i, [lane]: { ...i[lane], key: '' } }));
      notify(`${KEY_LANES[lane].label} saved`);
    });
  }

  function resetLane(lane: LaneId) {
    void act(async () => {
      await api.adminSetKeys({ [lane]: { url: '', key: '', model: '' } });
      setLaneInputs((i) => ({ ...i, [lane]: { url: '', key: '', model: '' } }));
      setLaneTests((t) => ({ ...t, [lane]: null }));
      notify(`${KEY_LANES[lane].label} reset to .env / defaults`);
    });
  }

  async function testLaneConn(lane: LaneId) {
    setTestingLane(lane);
    setLaneTests((t) => ({ ...t, [lane]: null }));
    try {
      const v = laneInputs[lane];
      const r = await api.adminTestLane(lane, { url: v.url.trim(), key: v.key.trim(), model: v.model.trim() });
      setLaneTests((t) => ({ ...t, [lane]: { error: '', models: r.models } }));
      notify(`Endpoint reachable — ${r.models.length} model${r.models.length === 1 ? '' : 's'} listed`);
    } catch (e) {
      setLaneTests((t) => ({ ...t, [lane]: { error: (e as Error).message, models: [] } }));
    } finally {
      setTestingLane('');
    }
  }

  async function toggleExpand(u: User) {
    if (expandedId === u.id) {
      setExpandedId(null);
      setResetPw('');
      return;
    }
    setExpandedId(u.id);
    setResetPw('');
    if (activity[u.id]) return;
    setActivityLoading(true);
    try {
      const a = await api.adminUserActivity(u.id);
      setActivity((prev) => ({ ...prev, [u.id]: a }));
    } catch (e) {
      notify((e as Error).message, 'error');
    } finally {
      setActivityLoading(false);
    }
  }

  function banToggle(u: User) {
    if (!u.banned && !window.confirm(`Ban ${u.username}? Their sessions end immediately and they cannot sign in until unbanned.`)) {
      return;
    }
    void act(async () => {
      await api.adminSetUserBanned(u.id, !u.banned);
      notify(u.banned ? `${u.username} can sign in again` : `${u.username} banned — sessions ended`);
    });
  }

  function resetPassword(u: User) {
    void act(async () => {
      await api.adminResetPassword(u.id, resetPw);
      setResetPw('');
      notify(`Password reset for ${u.username} — their sessions were ended`);
    });
  }

  const maxCost = analytics ? Math.max(0.0001, ...analytics.users.map((x) => x.cost)) : 1;

  const tabButtons: { id: AdminTabId; label: string; count?: number }[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'users', label: 'Users', count: users.length },
    { id: 'references', label: 'References', count: state?.references.length },
    { id: 'categories', label: 'Categories' },
    { id: 'keys', label: 'Keys' },
  ];

  return (
    <div className="admin">
      <div className="gallery-head">
        <h2 className="admin-title">Admin</h2>
      </div>

      <div className="admin-tabs" role="tablist" aria-label="Admin sections">
        {tabButtons.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            className={`admin-tab ${tab === t.id ? 'active' : ''}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
            {typeof t.count === 'number' && <span className="admin-tab-count">{t.count}</span>}
          </button>
        ))}
      </div>

      {tab === 'overview' && analytics && (
        <section className="admin-section">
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
              <span className="admin-card-value">{analytics.totals.bannedUsers}</span>
              <span className="admin-card-label">banned users</span>
            </div>
          </div>

          <div className="admin-chart-grid">
            <BarsChart
              title="Generations — last 14 days"
              data={analytics.days.map((d) => ({ label: d.date.slice(5), value: d.generations }))}
            />
            <AreaChart
              title="Daily active users — last 14 days"
              data={analytics.days.map((d) => ({ label: d.date.slice(5), value: d.activeUsers }))}
            />
          </div>

          <h3 className="admin-subheading">Per user</h3>
          {analytics.users.map((u) => (
            <div className="admin-userstat" key={u.id}>
              <span className="admin-ref-name">{u.username}</span>
              <span>{u.generations} gen</span>
              <span
                className="admin-cost-track"
                title={`$${u.cost.toFixed(2)} spent — bar shows the share of the biggest spender`}
              >
                <span
                  className="admin-cost-bar"
                  style={{ width: `${Math.max(2, Math.round((u.cost / maxCost) * 100))}%` }}
                />
              </span>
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
        </section>
      )}

      {tab === 'users' && (
        <section className="admin-section">
          <h3 className="admin-heading">Users ({users.length})</h3>
          <p className="note">
            Each account owns its prompts, variables, library and reference images. Expanding a user shows what they
            have done: generated images, reference uploads and the IP addresses they signed in from.
          </p>
          {users.map((u) => {
            const expanded = expandedId === u.id;
            const act = activity[u.id];
            return (
              <div className={`admin-user-card ${u.banned ? 'banned' : ''}`} key={u.id}>
                <div className="admin-user-row">
                  <span className="account-pill-avatar" aria-hidden="true">
                    {u.username.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="admin-user-name">{u.username}</span>
                  <span className={`chip ${u.role === 'admin' ? 'accent' : ''}`}>{u.role}</span>
                  {u.totpEnabled && (
                    <span className="chip" title="Two-factor authentication is on">
                      2FA
                    </span>
                  )}
                  {u.banned && (
                    <span className="chip danger" title="Banned — cannot sign in">
                      banned
                    </span>
                  )}
                  <span className="admin-user-when">
                    {u.lastLoginAt ? `last login ${timeAgo(u.lastLoginAt)}` : 'never signed in'}
                  </span>
                  <button
                    className={`btn btn-small ${u.banned ? '' : 'btn-ghost btn-danger'}`}
                    disabled={busy || u.id === me.id}
                    title={u.id === me.id ? 'You cannot ban your own account' : u.banned ? `Unban ${u.username}` : `Ban ${u.username}`}
                    onClick={() => banToggle(u)}
                  >
                    {u.banned ? 'Unban' : 'Ban'}
                  </button>
                  <button
                    className="btn btn-small btn-ghost"
                    aria-expanded={expanded}
                    onClick={() => void toggleExpand(u)}
                  >
                    {expanded ? 'Hide activity' : 'Activity'}
                  </button>
                </div>

                {expanded && (
                  <div className="admin-user-detail">
                    {activityLoading && !act && <p className="note">Loading activity…</p>}
                    {act && (
                      <>
                        <div className="admin-user-activities">
                          <div>
                            <h4 className="admin-subheading">Generated images ({act.history.length})</h4>
                            {act.history.length === 0 ? (
                              <p className="note">Nothing generated yet.</p>
                            ) : (
                              <div className="admin-mini-grid">
                                {act.history.map((h) =>
                                  h.images[0] ? (
                                    <button
                                      key={h.id}
                                      className="admin-mini-tile"
                                      title={`${h.private ? 'Private — ' : ''}${h.prompt.slice(0, 160)} — click to zoom`}
                                      onClick={() => setZoom({ url: h.images[0].url, name: h.prompt.slice(0, 60) })}
                                    >
                                      <img
                                        src={thumbUrl(h.images[0].url, 'generated')}
                                        alt=""
                                        loading="lazy"
                                        decoding="async"
                                      />
                                      {h.private && <span className="admin-mini-lock">🔒</span>}
                                    </button>
                                  ) : null
                                )}
                              </div>
                            )}
                          </div>
                          <div>
                            <h4 className="admin-subheading">Reference images ({act.references.length})</h4>
                            {act.references.length === 0 ? (
                              <p className="note">No reference uploads.</p>
                            ) : (
                              <div className="admin-mini-grid">
                                {act.references.map((r) => (
                                  <button
                                    key={r.id}
                                    className="admin-mini-tile"
                                    title={`${r.name} (@${r.token}) — click to zoom`}
                                    onClick={() => setZoom({ url: r.url, name: r.name, token: r.token })}
                                  >
                                    <img src={thumbUrl(r.url, 'references')} alt="" loading="lazy" decoding="async" />
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                          <div>
                            <h4 className="admin-subheading">IP addresses ({act.ips.length})</h4>
                            {act.ips.length === 0 ? (
                              <p className="note">No requests logged for this user yet.</p>
                            ) : (
                              <div className="admin-iplist">
                                {act.ips.map((e) => (
                                  <div className="admin-ip" key={e.ip}>
                                    <code>{e.ip}</code>
                                    <span className="admin-ip-what">
                                      {e.count} request{e.count === 1 ? '' : 's'}
                                    </span>
                                    <span className="admin-ip-when">last seen {timeAgo(e.lastAt)}</span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="admin-pw-row">
                          <input
                            type="password"
                            value={resetPw}
                            onChange={(e) => setResetPw(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && resetPw.length >= 8) resetPassword(u);
                            }}
                            placeholder={`New password for ${u.username} (8+)`}
                            autoComplete="new-password"
                            aria-label={`New password for ${u.username}`}
                          />
                          <button
                            className="btn btn-small btn-ghost"
                            disabled={busy || resetPw.length < 8}
                            title={`Reset ${u.username}'s password and end their sessions`}
                            onClick={() => resetPassword(u)}
                          >
                            Reset password
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          <div className="admin-form-card">
            <h4 className="admin-subheading">Add an account</h4>
            <div className="admin-form-grid">
              <label className="field">
                <span className="field-label">Username</span>
                <input
                  type="text"
                  value={newUser.username}
                  onChange={(e) => setNewUser((n) => ({ ...n, username: e.target.value }))}
                  placeholder="3–32 letters, numbers, - or _"
                  autoComplete="off"
                />
              </label>
              <label className="field">
                <span className="field-label">Password</span>
                <input
                  type="password"
                  value={newUser.password}
                  onChange={(e) => setNewUser((n) => ({ ...n, password: e.target.value }))}
                  placeholder="At least 8 characters"
                  autoComplete="new-password"
                />
              </label>
              <label className="field">
                <span className="field-label">Role</span>
                <select
                  value={newUser.role}
                  onChange={(e) => setNewUser((n) => ({ ...n, role: e.target.value as 'admin' | 'user' }))}
                >
                  <option value="user">user</option>
                  <option value="admin">admin</option>
                </select>
              </label>
              <div className="admin-form-submit">
                <button
                  className="btn btn-primary"
                  disabled={busy || newUser.username.trim().length < 3 || newUser.password.length < 8}
                  onClick={() =>
                    void act(async () => {
                      await api.adminCreateUser({
                        username: newUser.username.trim(),
                        password: newUser.password,
                        role: newUser.role,
                      });
                      setNewUser({ username: '', password: '', role: 'user' });
                      notify('User created');
                    })
                  }
                >
                  Create account
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {tab === 'references' && (
        <section className="admin-section">
          <h3 className="admin-heading">Reference images ({state?.references.length ?? 0})</h3>
          <p className="note">
            Every upload is attributed to its owner. Removing a reference from a prompt keeps its file here (marked{' '}
            <em>removed</em>) — restore it, or delete it permanently. Click a thumbnail to zoom.
          </p>
          {!state || state.references.length === 0 ? (
            <p className="note">No reference images stored.</p>
          ) : (
            state.references.map((r) => (
              <div className="admin-ref" key={r.id}>
                <button
                  className="admin-ref-zoom"
                  title={`Zoom ${r.name}`}
                  aria-label={`Zoom ${r.name}`}
                  onClick={() => setZoom({ url: r.url, name: r.name, token: r.token })}
                >
                  <img className="admin-ref-thumb" src={thumbUrl(r.url, 'references')} alt="" loading="lazy" decoding="async" />
                </button>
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
                    onClick={() => act(() => api.adminRestoreReference(r.id))}
                  >
                    Restore
                  </button>
                ) : (
                  <button
                    className="btn btn-small btn-ghost"
                    disabled={busy}
                    title="Screen this image again"
                    onClick={() => act(() => api.adminScanReference(r.id))}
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
                    void act(() => api.adminDeleteReference(r.id));
                  }}
                >
                  ✕
                </button>
              </div>
            ))
          )}
        </section>
      )}

      {tab === 'categories' && (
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
                    void act(() =>
                      api.adminCategories((state?.categories ?? []).filter((x) => x !== c))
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
                  void act(() => api.adminCategories([...(state?.categories ?? []), newCategory.trim()]));
                  setNewCategory('');
                }
              }}
              placeholder="New category…"
            />
            <button
              className="btn btn-small"
              disabled={busy || !newCategory.trim()}
              onClick={() => {
                void act(() => api.adminCategories([...(state?.categories ?? []), newCategory.trim()]));
                setNewCategory('');
              }}
            >
              Add
            </button>
          </div>
        </section>
      )}

      {tab === 'keys' && (
        <section className="admin-section">
          <h3 className="admin-heading">Model endpoints</h3>
          <p className="note">
            Two lanes, two providers: point the <strong>image</strong> lane at OpenRouter (Nano Banana) and the{' '}
            <strong>chat</strong> lane anywhere OpenAI-compatible — like Ollama or LM Studio on your own machine.
            The flow per lane: fill in <strong>endpoint + key</strong> → <strong>Test</strong> (free probe, lists
            the endpoint's models) → <strong>pick a model</strong> (the field autocompletes as you type) →{' '}
            <strong>Save</strong>. Blank fields fall back to <code>.env</code>, then built-in defaults; keys are
            stored server-side and only a masked tail is ever shown.
          </p>
          {(Object.keys(KEY_LANES) as LaneId[]).map((lane) => {
            const status = keyStatus?.[lane];
            const v = laneInputs[lane];
            const test = laneTests[lane];
            const meta = KEY_LANES[lane];
            const sourceLabel = (s: string) => (s === 'admin' ? 'panel' : s === 'env' ? '.env' : 'default');
            const overridden = Boolean(status && (status.url || status.keyHint || status.model));
            return (
              <div className="admin-form-card" key={lane}>
                <h4 className="admin-subheading">{meta.label}</h4>
                <p className="note">{meta.desc}</p>

                <div className="row" style={{ marginBottom: 8 }}>
                  <span
                    className={`chip ${status?.effective.urlSource === 'admin' ? 'accent' : ''}`}
                    title={`Endpoint in use: ${status?.effective.url ?? '…'}`}
                  >
                    endpoint · {status ? sourceLabel(status.effective.urlSource) : '…'}
                  </span>
                  <span
                    className={`chip ${status?.keySource ? 'accent' : status?.keyRequired ? 'danger' : ''}`}
                    title={
                      status?.keySource === 'admin'
                        ? `Panel key ${status.keyHint}`
                        : status?.keySource === 'env'
                          ? `Falling back to OPENROUTER_API_KEY ${status.keyHint}`
                          : status?.keyRequired
                            ? 'No key configured — this lane cannot call out yet'
                            : 'No key — fine for this (local) endpoint'
                    }
                  >
                    key ·{' '}
                    {status?.keySource === 'admin'
                      ? `panel · ${status.keyHint}`
                      : status?.keySource === 'env'
                        ? `.env · ${status.keyHint}`
                        : status?.keyRequired
                          ? 'none'
                          : 'none (optional)'}
                  </span>
                  <span
                    className={`chip ${status?.effective.modelSource === 'admin' ? 'accent' : ''}`}
                    title={`Model in use: ${status?.effective.model ?? '…'}`}
                  >
                    model · {status ? sourceLabel(status.effective.modelSource) : '…'}
                  </span>
                  {overridden && (
                    <button
                      className="btn btn-small btn-ghost"
                      disabled={busy}
                      title="Clear everything this lane overrides — back to .env / defaults"
                      onClick={() => resetLane(lane)}
                    >
                      Reset lane
                    </button>
                  )}
                </div>

                {/* Guided flow: connect (endpoint + key) → Test → pick the
                    model from the probe's list → Save. */}
                <div className="lane-grid">
                  <label className="field">
                    <span className="field-label">1 · Endpoint URL</span>
                    <input
                      type="text"
                      value={v.url}
                      onChange={(e) => patchLane(lane, 'url', e.target.value)}
                      placeholder={status?.effective.url || 'https://openrouter.ai/api/v1'}
                      autoComplete="off"
                      aria-label={`${meta.label} endpoint URL`}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">
                      API key{status && !status.keyRequired ? ' (optional)' : ''}
                    </span>
                    <input
                      type="password"
                      value={v.key}
                      onChange={(e) => patchLane(lane, 'key', e.target.value)}
                      placeholder={status?.keyHint ? `saved ${status.keyHint}` : 'sk-… — leave empty for local servers'}
                      autoComplete="new-password"
                      aria-label={`${meta.label} API key`}
                    />
                  </label>
                  <div className="lane-actions">
                    <button
                      className="btn"
                      disabled={busy || !v.url.trim() || testingLane === lane}
                      title={
                        v.url.trim()
                          ? 'Probe this endpoint (GET /models — free) to unlock model suggestions'
                          : 'Fill in the endpoint URL first'
                      }
                      onClick={() => void testLaneConn(lane)}
                    >
                      {testingLane === lane ? 'Testing…' : '2 · Test'}
                    </button>
                  </div>
                  <div className="field lane-model">
                    <span className="field-label">3 · Model</span>
                    <ModelAutocomplete
                      value={v.model}
                      onChange={(m) => patchLane(lane, 'model', m)}
                      models={test && !test.error ? test.models : []}
                      placeholder={
                        test && !test.error
                          ? 'Type to filter the tested models…'
                          : `${status?.effective.model || 'e.g. google/gemini-nano-banana-3'} — Test for suggestions`
                      }
                      ariaLabel={`${meta.label} model`}
                    />
                  </div>
                  <div className="lane-actions">
                    <button
                      className="btn btn-primary"
                      disabled={busy || (!v.url.trim() && !v.key.trim() && !v.model.trim())}
                      title="Save this lane"
                      onClick={() => saveLane(lane)}
                    >
                      4 · Save
                    </button>
                  </div>
                </div>

                {test?.error && <p className="note" style={{ color: 'var(--danger, #e0645c)' }}>✕ {test.error}</p>}
                {test && !test.error && (
                  <div className="row" style={{ marginTop: 8 }}>
                    <span
                      className="chip accent"
                      title="Type in the model field to filter these — suggestions update as you type"
                    >
                      ✓ reachable · {test.models.length} model{test.models.length === 1 ? '' : 's'} — type to filter
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </section>
      )}

      {zoom && <ImageViewer image={zoom} onClose={() => setZoom(null)} />}
    </div>
  );
}