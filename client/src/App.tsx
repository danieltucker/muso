import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import { shrinkToDataUrl } from './lib/image';
import { thumbUrl } from './lib/thumb';
import { useDesignerChat } from './lib/useDesignerChat';
import { hashParams, hashTab } from './lib/urlstate';
import AdminPanel from './components/AdminPanel';
import AccountPanel from './components/AccountPanel';
import AuthGate from './components/AuthGate';
import ImagesLibrary from './components/ImagesLibrary';
import OutputPanel from './components/OutputPanel';
import PromptDesigner from './components/PromptDesigner';
import { useMediaQuery } from './components/ui';
import type { GenParams, Health, HistoryEntry, ReferenceMeta, User } from './types';

type Tab = 'images' | 'admin';

const TABS: { id: Tab; label: string; glyph: string }[] = [
  { id: 'images', label: 'Images', glyph: '▣' },
  { id: 'admin', label: 'Admin', glyph: '⚙' },
];

/** Read the active tab from the URL hash, so refreshes and shared links land
    in the right place. The library is home. */
function tabFromLocation(): Tab {
  const h = hashTab();
  return TABS.some((t) => t.id === h) ? (h as Tab) : 'images';
}

/** Optimistic like/dislike counter math, mirroring the server's setVote. */
function applyVoteLocally(entry: HistoryEntry, vote: 'like' | 'dislike' | null): HistoryEntry {
  const prev = entry.vote ?? 0;
  const next = vote === 'like' ? 1 : vote === 'dislike' ? -1 : 0;
  let likes = entry.likes ?? 0;
  let dislikes = entry.dislikes ?? 0;
  if (prev === 1) likes = Math.max(0, likes - 1);
  if (prev === -1) dislikes = Math.max(0, dislikes - 1);
  if (next === 1) likes += 1;
  if (next === -1) dislikes += 1;
  return { ...entry, likes, dislikes, vote: next };
}

export default function App() {
  const isMobile = useMediaQuery('(max-width: 959px)');
  const [tab, setTab] = useState<Tab>(tabFromLocation);

  // Keep the URL in sync with the active tab. Library params (filters, sort,
  // view, open image) describe the library view only — the admin tab keeps a
  // clean hash. Sort and view come back via the device preference.
  useEffect(() => {
    const [, query = ''] = window.location.hash.replace(/^#/, '').split('?');
    const suffix = tab === 'images' && query ? `?${query}` : '';
    const next = tab === 'images' && !suffix ? '' : `#${tab}${suffix}`;
    if (window.location.hash === next) return;
    window.history.replaceState(
      null,
      '',
      next === '' ? `${window.location.pathname}${window.location.search}` : next
    );
  }, [tab]);

  // Follow manual hash edits and back/forward navigation.
  useEffect(() => {
    const onHash = () => setTab(tabFromLocation());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const [health, setHealth] = useState<Health | null>(null);
  const [keyBannerDismissed, setKeyBannerDismissed] = useState(false);
  const [params, setParams] = useState<GenParams | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [references, setReferences] = useState<ReferenceMeta[]>([]);
  const [taggingIds, setTaggingIds] = useState<string[]>([]);
  const [backfill, setBackfill] = useState<{ done: number; total: number } | null>(null);
  // The design assistant window — the app's front door. Its conversation and
  // generation flow live in the shared hook.
  const [chatOpen, setChatOpen] = useState(false);
  const [chatMenuOpen, setChatMenuOpen] = useState(false);
  const [chatSettingsOpen, setChatSettingsOpen] = useState(false);
  // Generate-privately preference — remembered per device (localStorage).
  const [genPrivate, setGenPrivate] = useState<boolean>(() => {
    try {
      return localStorage.getItem('muso-gen-private') === '1';
    } catch {
      return false;
    }
  });
  const [me, setMe] = useState<User | null>(null);
  const [openMode, setOpenMode] = useState(false);
  const [signupOpen, setSignupOpen] = useState(true);
  const [authChecked, setAuthChecked] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [bootstrapGate, setBootstrapGate] = useState(false);
  const [signInOpen, setSignInOpen] = useState(false);
  const [toast, setToast] = useState<{ id: number; kind: 'info' | 'error'; text: string } | null>(null);

  const loadedRef = useRef(false);
  const workspaceRef = useRef<HTMLDivElement>(null);

  const notify = useCallback((text: string, kind: 'info' | 'error' = 'info') => {
    setToast({ id: Date.now(), kind, text });
  }, []);

  // A lost or expired session brings the sign-in gate back.
  useEffect(() => {
    const onUnauthorized = () => setMe(null);
    window.addEventListener('muso:unauthorized', onUnauthorized);
    return () => window.removeEventListener('muso:unauthorized', onUnauthorized);
  }, []);

  // The Admin tab exists only for signed-in admins; anywhere else falls back.
  useEffect(() => {
    if (tab === 'admin' && authChecked && me?.role !== 'admin') setTab('images');
  }, [tab, authChecked, me]);

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // reload anyway so the gate appears
    }
    window.location.reload();
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  // Escape closes the output-settings sheet (the ✕ does the same).
  useEffect(() => {
    if (!chatSettingsOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setChatSettingsOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [chatSettingsOpen]);

  // Initial load: session + health first. The data routes require a session
  // once accounts exist, so they can only run after we know who is signed in.
  useEffect(() => {
    (async () => {
      try {
        const [healthRes, meRes] = await Promise.all([api.health(), api.me()]);
        setHealth(healthRes);
        setMe(meRes.user);
        setOpenMode(meRes.openMode);
        setSignupOpen(meRes.signupOpen);
        setAuthChecked(true);
        if (!meRes.user && !meRes.openMode) {
          // Signed-out visitor: the library is public — load just what a
          // viewer needs. Creating and generating requires signing in.
          const historyRes = await api.listHistory();
          setHistory(historyRes.history);
          setHistoryTotal(historyRes.total);
          loadedRef.current = true;
          return;
        }
        const [settingsRes, historyRes, referencesRes] = await Promise.all([
          api.getSettings(),
          api.listHistory(),
          api.listReferences(),
        ]);
        setParams(settingsRes.settings.params);
        setHistory(historyRes.history);
        setHistoryTotal(historyRes.total);
        // Server reference images feed the chat's ▣ attach menu.
        setReferences(referencesRes.references);
        loadedRef.current = true;
      } catch (e) {
        notify((e as Error).message, 'error');
      }
    })();
  }, [notify]);

  // Debounced persistence of output parameters
  useEffect(() => {
    if (!loadedRef.current || !params) return;
    const t = setTimeout(() => {
      api.putSettings({ params }).catch(() => {});
    }, 600);
    return () => clearTimeout(t);
  }, [params]);

  /** Best-effort auto-tagging after a generation. Never blocks or breaks generation. */
  const classifyEntry = useCallback(async (entry: HistoryEntry) => {
    setTaggingIds((ids) => [...ids, entry.id]);
    try {
      // The 512px thumbnail is plenty for tagging and far cheaper than full size.
      const imageDataUrl = await shrinkToDataUrl(thumbUrl(entry.images[0].url, 'generated')).catch(() => '');
      const { entry: updated } = await api.classify({
        entryId: entry.id,
        prompt: entry.prompt,
        params: entry.params,
        imageDataUrl: imageDataUrl || undefined,
      });
      setHistory((h) => h.map((e) => (e.id === updated.id ? updated : e)));
    } catch {
      // tagging is best-effort — stay quiet
    } finally {
      setTaggingIds((ids) => ids.filter((id) => id !== entry.id));
    }
  }, []);

  const configuredCategories = health?.categories ?? [];

  /** Entries needing (re-)tagging: missing metadata, or filed under a category no longer approved. */
  const needsTagging = useCallback(
    (h: HistoryEntry): boolean => {
      if (!h.tags?.length || !h.description) return true;
      if (configuredCategories.length && !(h.category && configuredCategories.includes(h.category))) return true;
      return false;
    },
    [configuredCategories]
  );

  const untaggedCount = useMemo(() => history.filter(needsTagging).length, [history, needsTagging]);

  /** Sequentially tag every library entry that still needs (re-)tagging. */
  const backfillTags = useCallback(async () => {
    if (backfill) return;
    const targets = history.filter(needsTagging);
    if (!targets.length) return;
    setBackfill({ done: 0, total: targets.length });
    for (let i = 0; i < targets.length; i += 1) {
      await classifyEntry(targets[i]);
      setBackfill({ done: i + 1, total: targets.length });
    }
    setBackfill(null);
    notify('Library tagging complete');
  }, [history, backfill, needsTagging, classifyEntry, notify]);

  /** The chat's ⚡ Generate: one generation from the typed prompt (+ attached
      images + output settings). The library is the permanent record; the chat
      bubble points at it. */
  const runChatGeneration = useCallback(
    async (prompt: string, images: { mime: string; data: string }[]): Promise<string> => {
      if (!params) throw new Error('Output settings are still loading — try again in a moment.');
      const { entry } = await api.generate({ prompt, images, params, private: genPrivate });
      setHistory((h) => [entry, ...h]);
      setHistoryTotal((t) => t + 1);
      notify('Image generated — saved to your library');
      void classifyEntry(entry);
      return entry.images[0].url;
    },
    [params, genPrivate, notify, classifyEntry]
  );

  const designer = useDesignerChat({ notify, params, generate: runChatGeneration });

  const openChat = useCallback(() => {
    setChatOpen(true);
    setChatMenuOpen(false);
  }, []);

  /** Remember the generate-privately choice for next time. */
  const toggleGenPrivate = useCallback(() => {
    setGenPrivate((p) => {
      const next = !p;
      try {
        localStorage.setItem('muso-gen-private', next ? '1' : '0');
      } catch {
        // private mode — the choice just won't persist
      }
      return next;
    });
  }, []);

  /** Flip an entry's gallery privacy (owner or admin — the server enforces). */
  const togglePrivate = useCallback(
    async (entry: HistoryEntry) => {
      const next = !entry.private;
      try {
        const { entry: updated } = await api.setPrivate(entry.id, next);
        setHistory((h) => h.map((e) => (e.id === updated.id ? updated : e)));
        notify(next ? 'Now private — only you see it in the library' : 'Now public');
      } catch (e) {
        notify((e as Error).message, 'error');
      }
    },
    [notify]
  );

  const toggleSave = useCallback(
    async (entry: HistoryEntry) => {
      const next = !entry.saved;
      setHistory((h) => h.map((e) => (e.id === entry.id ? { ...e, saved: next } : e)));
      try {
        await api.setSaved(entry.id, next);
      } catch (e) {
        // roll the optimistic update back
        setHistory((h) => h.map((e) => (e.id === entry.id ? { ...e, saved: !next } : e)));
        notify((e as Error).message, 'error');
      }
    },
    [notify]
  );

  const deleteHistory = useCallback(
    async (id: string) => {
      if (!window.confirm('Delete this image? The file will be removed permanently.')) return;
      try {
        await api.deleteHistory(id);
        setHistory((h) => h.filter((e) => e.id !== id));
        setHistoryTotal((t) => Math.max(0, t - 1));
      } catch (e) {
        notify((e as Error).message, 'error');
      }
    },
    [notify]
  );

  /** Gallery "use prompt": load it into the chat's message box. */
  const usePrompt = useCallback(
    (entry: HistoryEntry) => {
      designer.setInput(entry.template || entry.prompt);
      openChat();
      notify('Prompt loaded into the chat');
    },
    [designer, openChat, notify]
  );

  /** Gallery "use as reference": attach the generation to the chat. */
  const useAsReference = useCallback(
    (entry: HistoryEntry) => {
      const first = entry.images[0];
      if (!first) return;
      openChat();
      void designer.attachFromUrl(thumbUrl(first.url, 'generated'), entry.prompt.replace(/\s+/g, ' ').slice(0, 40) || 'image');
      notify('Attached to the chat — send it, or hit ⚡ Generate');
    },
    [designer, openChat, notify]
  );

  /** Fetch the next page of older history and append it (deduped, newest-first). */
  const loadMoreHistory = useCallback(async () => {
    if (loadingMore) return;
    setLoadingMore(true);
    try {
      const { history: page, total } = await api.listHistory({ offset: history.length });
      setHistory((h) => {
        const seen = new Set(h.map((e) => e.id));
        return [...h, ...page.filter((e) => !seen.has(e.id))];
      });
      setHistoryTotal(total);
    } catch (e) {
      notify((e as Error).message, 'error');
    } finally {
      setLoadingMore(false);
    }
  }, [history.length, loadingMore, notify]);

  // A shared link can point at an image older than the loaded page — fetch just it.
  useEffect(() => {
    const imgId = hashParams().get('img');
    if (!imgId || history.some((h) => h.id === imgId)) return;
    api
      .getHistoryEntry(imgId)
      .then(({ entry }) => setHistory((h) => (h.some((e) => e.id === entry.id) ? h : [...h, entry])))
      .catch(() => {});
  }, [history]);

  /** Fire-and-forget analytics: views, downloads, clicks. */
  const recordImageEvent = useCallback((id: string, event: 'view' | 'download' | 'click') => {
    api
      .recordImageEvent(id, event)
      .then(({ entry }) => {
        setHistory((h) => h.map((e) => (e.id === entry.id ? entry : e)));
      })
      .catch(() => {});
  }, []);

  const voteImage = useCallback(
    async (id: string, vote: 'like' | 'dislike' | null) => {
      // Optimistic local update, then reconcile with the server response.
      setHistory((h) => h.map((e) => (e.id === id ? applyVoteLocally(e, vote) : e)));
      try {
        const { entry } = await api.setVote(id, vote);
        setHistory((h) => h.map((e) => (e.id === entry.id ? entry : e)));
      } catch (e) {
        notify((e as Error).message, 'error');
      }
    },
    [notify]
  );

  /** Free phone-shaped variant of a generation (center-crop, linked). */
  const makeVariant = useCallback(
    async (id: string): Promise<HistoryEntry | null> => {
      try {
        const { entry } = await api.makeVariant(id);
        setHistory((h) => [entry, ...h.filter((e) => e.id !== entry.id)]);
        setHistoryTotal((t) => t + 1);
        notify('Mobile variant created');
        return entry;
      } catch (e) {
        notify((e as Error).message, 'error');
        return null;
      }
    },
    [notify]
  );

  /** Admin correction of auto-tagging: tags + category on any entry. */
  const setEntryMeta = useCallback(
    async (id: string, meta: { tags: string[]; category: string }) => {
      try {
        const { entry } = await api.setEntryMeta(id, meta);
        setHistory((h) => h.map((e) => (e.id === entry.id ? entry : e)));
        notify('Image metadata updated');
      } catch (e) {
        notify((e as Error).message, 'error');
      }
    },
    [notify]
  );

  /** The library is shared, but only your own images (or any, for admins)
      may be deleted. Open mode (no accounts yet) allows everything. */
  const canDeleteEntry = useCallback(
    (entry: HistoryEntry) => !me || me.role === 'admin' || entry.userId === me.id,
    [me]
  );

  // Accounts exist but no session: visitors get the public image library —
  // browsing is free, creating (and everything else) requires signing in.
  if (authChecked && !me && !openMode) {
    return (
      <div className="app">
        <header className="topbar">
          <div className="brand">
            <span className="brand-mark">夢</span>
            <span className="brand-text">
              <span className="brand-name">Musō</span>
              <span className="brand-tag">moo-SOH · “reverie, daydream” · 夢想</span>
            </span>
          </div>
          <div className="topbar-account">
            <button className="btn btn-small" onClick={() => setSignInOpen(true)}>
              Sign in
            </button>
          </div>
        </header>

        <div className="workspace">
          <main className="stage-wrap">
            <ImagesLibrary
              history={history}
              historyTotal={historyTotal}
              hasMore={history.length < historyTotal}
              loadingMore={loadingMore}
              onLoadMore={loadMoreHistory}
              taggingIds={[]}
              untaggedCount={0}
              backfill={null}
              onBackfill={() => {}}
              categories={health?.categories ?? []}
              onImageEvent={recordImageEvent}
              onVote={() => {}}
              onToggleSave={() => {}}
              onUsePrompt={() => {}}
              onUseAsReference={() => {}}
              onDelete={() => {}}
              canDelete={() => false}
              onTogglePrivate={() => {}}
              loggedIn={false}
            />
          </main>
        </div>

        {signInOpen && (
          <AuthGate
            notify={notify}
            bootstrap={false}
            signupOpen={signupOpen}
            onAuthed={() => window.location.reload()}
          />
        )}
        {toast && <div className={`toast toast-${toast.kind}`}>{toast.text}</div>}
      </div>
    );
  }

  const isAdmin = me?.role === 'admin';
  const navTabs = isAdmin ? TABS : TABS.filter((t) => t.id !== 'admin');
  const showKeyBanner = Boolean(health && !health.openrouter) && !keyBannerDismissed;

  return (
    <div className="app">
      <header className="topbar">
        {/* The mark doubles as a home button: one tap back to the image
            library from wherever you are. */}
        <button
          className="brand"
          onClick={() => setTab('images')}
          title="Go to the image library"
          aria-label="Musō — go to the image library"
        >
          <span className="brand-mark">夢</span>
          <span className="brand-text">
            <span className="brand-name">Musō</span>
            <span className="brand-tag">moo-SOH · “reverie, daydream” · 夢想</span>
          </span>
        </button>
        {!isMobile && (
          <nav className="maintabs" aria-label="Main navigation">
            {navTabs.map((t) => (
              <button key={t.id} className={`tab ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
                {t.label}
              </button>
            ))}
          </nav>
        )}
        <div className="topbar-account">
          {me ? (
            <>
              <button
                className="account-pill"
                onClick={() => setAccountOpen(true)}
                title={`Signed in as ${me.username}${me.role === 'admin' ? ' (admin)' : ''} — open account settings`}
                aria-label={`Open account settings for ${me.username}`}
              >
                <span className="account-pill-avatar" aria-hidden="true">
                  {me.username.slice(0, 1).toUpperCase()}
                </span>
                {me.username}
              </button>
              <button className="signout-btn" onClick={logout} title="Sign out" aria-label="Sign out">
                <svg
                  viewBox="0 0 24 24"
                  width="15"
                  height="15"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                  <polyline points="16 17 21 12 16 7" />
                  <line x1="21" y1="12" x2="9" y2="12" />
                </svg>
              </button>
            </>
          ) : (
            openMode && (
              <button className="btn btn-small" onClick={() => setBootstrapGate(true)}>
                Create owner account
              </button>
            )
          )}
        </div>
      </header>

      {showKeyBanner && (
        <div className="key-banner" role="status">
          <span>
            ⚠ No OpenRouter API key is configured — generation is unavailable. Set one in{' '}
            <strong>Admin → Keys</strong>, or add <code>OPENROUTER_API_KEY</code> to the <code>.env</code> file and
            restart the server.
          </span>
          <button className="key-banner-close" onClick={() => setKeyBannerDismissed(true)} aria-label="Dismiss">
            ✕
          </button>
        </div>
      )}

      <div ref={workspaceRef} className="workspace">
        <main className="stage-wrap">
          {tab === 'admin' && isAdmin && me ? (
            <AdminPanel notify={notify} me={me} />
          ) : (
            <ImagesLibrary
              history={history}
              historyTotal={historyTotal}
              hasMore={history.length < historyTotal}
              loadingMore={loadingMore}
              onLoadMore={loadMoreHistory}
              taggingIds={taggingIds}
              untaggedCount={untaggedCount}
              backfill={backfill}
              onBackfill={backfillTags}
              categories={health?.categories ?? []}
              onImageEvent={recordImageEvent}
              onVote={voteImage}
              onToggleSave={toggleSave}
              onUsePrompt={usePrompt}
              onUseAsReference={useAsReference}
              onDelete={deleteHistory}
              canDelete={canDeleteEntry}
              onTogglePrivate={togglePrivate}
              isAdmin={isAdmin}
              onSetMeta={setEntryMeta}
              onMakeVariant={makeVariant}
            />
          )}
        </main>
      </div>

      {/* The round floating front door: opens and closes the assistant with
          an animation. Hidden while the window is open (it covers the corner). */}
      {!chatOpen && (
        <button
          className="chat-fab"
          onClick={openChat}
          title="Open the design assistant"
          aria-label="Open the design assistant"
        >
          ✦
        </button>
      )}

      {/* The design assistant window — always mounted so opening/closing
          animates and the conversation never resets. */}
      <div
        className={`chat-pop ${chatOpen ? '' : 'chat-pop-hidden'}`}
        role="dialog"
        aria-label="Design assistant"
        aria-hidden={!chatOpen}
      >
          <div className="chat-pop-head">
            <span className="chat-pop-title">✦ Design assistant</span>
            <span className="chat-pop-actions">
              <span className="chat-pop-menu-wrap">
                <button
                  className="chat-pop-icon"
                  onClick={() => setChatMenuOpen((o) => !o)}
                  aria-expanded={chatMenuOpen}
                  aria-label="Assistant options"
                  title="Options"
                >
                  ⋯
                </button>
                {chatMenuOpen && (
                  <>
                    <div className="designer-menu-backdrop" onClick={() => setChatMenuOpen(false)} />
                    <div className="chat-pop-menu" role="menu" aria-label="Assistant options">
                      <button
                        role="menuitem"
                        onClick={() => {
                          designer.newChat();
                          setChatMenuOpen(false);
                        }}
                      >
                        ✎ New chat
                      </button>
                      <button
                        role="menuitem"
                        onClick={() => {
                          designer.setHistoryOpen(!designer.historyOpen);
                          setChatMenuOpen(false);
                        }}
                      >
                        History{designer.conversations.length > 0 ? ` (${designer.conversations.length})` : ''}
                      </button>
                      <button
                        role="menuitem"
                        onClick={() => {
                          setChatSettingsOpen((o) => !o);
                          setChatMenuOpen(false);
                        }}
                      >
                        ⚙ Output settings{chatSettingsOpen ? ' ▾' : ''}
                      </button>
                    </div>
                  </>
                )}
              </span>
              <button
                className="chat-pop-icon"
                onClick={() => {
                  setChatOpen(false);
                  setChatMenuOpen(false);
                }}
                aria-label="Minimize assistant"
                title="Minimize — your conversation is kept"
              >
                ─
              </button>
            </span>
          </div>
        <div className="chat-pop-body">
          <PromptDesigner chat={designer} references={references} hideToolbar />

          {/* Output settings: a full-body sheet (window height minus the
              header) that slides in over the chat, on a distinctly lighter
              surface, with a prominent close. */}
          {params && (
            <div
              className={`chat-settings ${chatSettingsOpen ? 'open' : ''}`}
              aria-hidden={!chatSettingsOpen}
              aria-label="Output settings"
            >
              <div className="chat-settings-head">
                <span className="chat-settings-title">Output settings</span>
                <button
                  type="button"
                  className="chat-settings-close"
                  onClick={() => setChatSettingsOpen(false)}
                  title="Close output settings (Esc)"
                >
                  ✕ Close
                </button>
              </div>
              <div className="chat-settings-scroll">
                <OutputPanel
                  params={params}
                  onParamsChange={setParams}
                  imageModel={health?.imageModel}
                  assistantModel={health?.assistantModel}
                />
                <label className="check">
                  <input type="checkbox" checked={genPrivate} onChange={toggleGenPrivate} />
                  <span>Generate privately — new images only show to you in the library</span>
                </label>
              </div>
            </div>
          )}
        </div>
      </div>

      {isMobile && (
        <nav className="bottomnav" aria-label="Main navigation">
          {navTabs.map((t) => (
            <button key={t.id} className={`tab ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
              <span className="glyph">{t.glyph}</span>
              {t.label}
            </button>
          ))}
        </nav>
      )}

      {bootstrapGate && (
        <AuthGate notify={notify} bootstrap signupOpen={signupOpen} onAuthed={() => window.location.reload()} />
      )}

      {me && accountOpen && (
        <AccountPanel user={me} notify={notify} onUserChange={setMe} onClose={() => setAccountOpen(false)} />
      )}

      {toast && <div className={`toast toast-${toast.kind}`}>{toast.text}</div>}
    </div>
  );
}
