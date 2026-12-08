import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { timeAgo } from '../lib/recents';
import { thumbUrl } from '../lib/thumb';
import type { AdminState, Health, Notify } from '../types';

interface Props {
  health: Health | null;
  notify: Notify;
}

const KEY_STORAGE = 'muso.adminKey';

export default function AdminPanel({ health, notify }: Props) {
  const [key, setKey] = useState(() => {
    try {
      return localStorage.getItem(KEY_STORAGE) ?? '';
    } catch {
      return '';
    }
  });
  const [unlocked, setUnlocked] = useState(false);
  const [state, setState] = useState<AdminState | null>(null);
  const [busy, setBusy] = useState(false);
  const [newCategory, setNewCategory] = useState('');

  const load = useCallback(
    async (k: string) => {
      try {
        const s = await api.adminState(k);
        setState(s);
        setUnlocked(true);
      } catch (e) {
        setUnlocked(false);
        setState(null);
        notify((e as Error).message, 'error');
      }
    },
    [notify]
  );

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

  if (health && !health.adminEnabled) {
    return (
      <div className="admin">
        <h2 className="admin-title">Admin</h2>
        <p className="note">
          The admin panel is disabled. Set <code>ADMIN_KEY</code> in the <code>.env</code> file (any long random
          string), restart the server, and the panel will ask for that key.
        </p>
      </div>
    );
  }

  if (!unlocked) {
    return (
      <div className="admin admin-login">
        <h2 className="admin-title">Admin</h2>
        <p className="note">Enter the admin key from your .env file (ADMIN_KEY).</p>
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
