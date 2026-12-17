import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import { applyImageMentions, buildResolution, rollRandoms, substitute } from './template';
import { MAX_REFERENCE_IMAGES, ensureImageData, processImageFile, shrinkToDataUrl } from './lib/image';
import { loadDraft, pushRecent, saveDraft } from './lib/recents';
import { thumbUrl } from './lib/thumb';
import { useDesignerChat } from './lib/useDesignerChat';
import { hashParams, hashTab } from './lib/urlstate';
import ImagesLibrary from './components/ImagesLibrary';
import AdminPanel from './components/AdminPanel';
import AccountPanel from './components/AccountPanel';
import AuthGate from './components/AuthGate';
import ConfirmDialog from './components/ConfirmDialog';
import PromptDesigner from './components/PromptDesigner';
import PromptPanel from './components/PromptPanel';
import Stage from './components/Stage';
import { useMediaQuery } from './components/ui';
import type { GenParams, Health, HistoryEntry, SourceImage, User, Variables } from './types';

type Tab = 'prompt' | 'images' | 'admin';

const TABS: { id: Tab; label: string; glyph: string }[] = [
  { id: 'prompt', label: 'Prompt', glyph: '✎' },
  { id: 'images', label: 'Images', glyph: '▣' },
  { id: 'admin', label: 'Admin', glyph: '⚙' },
];

/** Read the active tab from the URL hash, so refreshes and shared links land in the right place. */
function tabFromLocation(): Tab {
  const h = hashTab();
  return TABS.some((t) => t.id === h) ? (h as Tab) : 'prompt';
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
  // view, open image) describe the library view only — on any other tab the
  // hash is just `#<tab>`, so prompt/admin URLs stay clean. Sort and view come
  // back via the device preference when the images tab remounts.
  useEffect(() => {
    const [, query = ''] = window.location.hash.replace(/^#/, '').split('?');
    const suffix = tab === 'images' && query ? `?${query}` : '';
    const next = tab === 'prompt' && !suffix ? '' : `#${tab}${suffix}`;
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

  // Phones scroll the whole workspace as one flow — start every tab (and the
  // post-generation trip to the library) at its top.
  useEffect(() => {
    workspaceRef.current?.scrollTo({ top: 0 });
  }, [tab]);

  const [health, setHealth] = useState<Health | null>(null);
  const [keyBannerDismissed, setKeyBannerDismissed] = useState(false);
  const [params, setParams] = useState<GenParams | null>(null);
  const [template, setTemplate] = useState<string>(loadDraft);
  const [variables, setVariables] = useState<Variables>([]);
  const [images, setImages] = useState<SourceImage[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [current, setCurrent] = useState<HistoryEntry | null>(null);
  const [lastRandom, setLastRandom] = useState<Record<string, string>>({});
  const [taggingIds, setTaggingIds] = useState<string[]>([]);
  const [backfill, setBackfill] = useState<{ done: number; total: number } | null>(null);
  const [recentTick, setRecentTick] = useState(0);
  // The design assistant's floating window (openable from any tab; the
  // conversation itself lives in the shared hook below).
  const [chatPopOpen, setChatPopOpen] = useState(false);
  const [chatPopMenuOpen, setChatPopMenuOpen] = useState(false);
  const [generating, setGenerating] = useState(false);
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
    if (tab === 'admin' && authChecked && me?.role !== 'admin') setTab('prompt');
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

  // Keep the working prompt in localStorage so a refresh never loses it.
  useEffect(() => {
    const t = setTimeout(() => saveDraft(template), 300);
    return () => clearTimeout(t);
  }, [template]);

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
          // viewer needs (no account data). Prompting requires signing in.
          const [healthRes, historyRes] = await Promise.all([api.health(), api.listHistory()]);
          setHealth(healthRes);
          setHistory(historyRes.history);
          setHistoryTotal(historyRes.total);
          loadedRef.current = true;
          return;
        }
        const [settingsRes, variablesRes, historyRes, referencesRes] = await Promise.all([
          api.getSettings(),
          api.getVariables(),
          api.listHistory(),
          api.listReferences(),
        ]);
        setParams(settingsRes.settings.params);
        setVariables(variablesRes.variables);
        setHistory(historyRes.history);
        setHistoryTotal(historyRes.total);
        // The stage shows MY latest generation — the library is shared but
        // the workspace isn't. (Open mode has no owner: newest overall.)
        if (historyRes.history.length) {
          const owner = meRes.user;
          const mine = owner ? historyRes.history.find((h) => h.userId === owner.id) : historyRes.history[0];
          if (mine) setCurrent(mine);
        }
        // Rehydrate persisted reference images (metadata only — bytes are fetched on demand).
        setImages(
          referencesRes.references.map((r) => ({
            id: r.id,
            token: r.token,
            name: r.name,
            mime: r.mime,
            data: '',
            url: r.url,
            persisted: true,
            nsfw: r.nsfw ?? null,
          }))
        );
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

  // Debounced persistence of variables
  useEffect(() => {
    if (!loadedRef.current) return;
    const t = setTimeout(() => {
      api.putVariables(variables).catch(() => {});
    }, 600);
    return () => clearTimeout(t);
  }, [variables]);

  const missingVars = useMemo(() => buildResolution(variables).missing, [variables]);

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
      setCurrent((c) => (c?.id === updated.id ? updated : c));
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

  /** Run one generation for the given template text — shared by the composer
      button and the designer's Generate action. */
  const runGenerate = useCallback(
    async (tpl: string) => {
      if (!params || generating || !tpl.trim()) return;
      setGenerating(true);
      // Bring the stage — and its "Generating…" message — into view.
      workspaceRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      try {
        // Rehydrated references carry no bytes yet — fetch them before sending.
        const readyImages = await Promise.all(images.map((img) => ensureImageData(img).catch(() => img)));
        const picks = rollRandoms(variables);
        const { map } = buildResolution(variables, picks);
        const prompt = applyImageMentions(substitute(tpl, map), readyImages);
        const { entry } = await api.generate({
          prompt,
          template: tpl,
          images: readyImages.filter((img) => img.data).map(({ mime, data }) => ({ mime, data })),
          params,
          private: genPrivate,
        });
        setCurrent(entry);
        setHistory((h) => [entry, ...h]);
        setHistoryTotal((t) => t + 1);
        setLastRandom(picks);
        pushRecent(tpl);
        setRecentTick((n) => n + 1);
        if (isMobile) setTab('images');
        notify('Image generated');
        void classifyEntry(entry);
      } catch (e) {
        notify((e as Error).message, 'error');
      } finally {
        setGenerating(false);
      }
    },
    [params, generating, variables, images, isMobile, notify, classifyEntry, genPrivate]
  );

  const generate = useCallback(() => {
    void runGenerate(template);
  }, [runGenerate, template]);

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
        setCurrent((c) => (c?.id === updated.id ? updated : c));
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
      setCurrent((c) => (c?.id === entry.id ? { ...c, saved: next } : c));
      try {
        await api.setSaved(entry.id, next);
      } catch (e) {
        // roll the optimistic update back
        setHistory((h) => h.map((e) => (e.id === entry.id ? { ...e, saved: !next } : e)));
        setCurrent((c) => (c?.id === entry.id ? { ...c, saved: !next } : c));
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
        const remaining = history.filter((e) => e.id !== id);
        setHistory(remaining);
        setHistoryTotal((t) => Math.max(0, t - 1));
        // If the stage image was the one deleted, fall back to the newest
        // entry the viewer owns (open mode: newest overall).
        setCurrent((c) => (c?.id === id ? (remaining.find((e) => !me || e.userId === me.id) ?? null) : c));
      } catch (e) {
        notify((e as Error).message, 'error');
      }
    },
    [history, me, notify]
  );

  const usePrompt = useCallback(
    (entry: HistoryEntry) => {
      setTemplate(entry.template || entry.prompt);
      setTab('prompt');
      notify('Prompt loaded into the editor');
    },
    [notify]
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

  /** The designer's primary action generates straight away: apply the prompt,
      show the stage's "Generating…" state and tuck the floating window away. */
  const generateFromDesigner = useCallback(
    (prompt: string) => {
      setTemplate(prompt);
      setTab('prompt');
      setChatPopOpen(false);
      void runGenerate(prompt);
    },
    [runGenerate]
  );

  /** One conversation, two homes: the docked card in the prompt panel and the
      floating window (any tab) render the same chat — and it survives tab
      switches, generation jumps and window toggles. */
  const designer = useDesignerChat({
    template,
    setTemplate,
    notify,
    onGenerate: generateFromDesigner,
    onApplied: () => {
      setTab('prompt');
      setChatPopOpen(false);
    },
  });

  /** Fire-and-forget analytics: views, downloads, clicks. */
  const recordImageEvent = useCallback((id: string, event: 'view' | 'download' | 'click') => {
    api
      .recordImageEvent(id, event)
      .then(({ entry }) => {
        setHistory((h) => h.map((e) => (e.id === entry.id ? entry : e)));
        setCurrent((c) => (c?.id === entry.id ? entry : c));
      })
      .catch(() => {});
  }, []);

  const voteImage = useCallback(
    async (id: string, vote: 'like' | 'dislike' | null) => {
      // Optimistic local update, then reconcile with the server response.
      setHistory((h) => h.map((e) => (e.id === id ? applyVoteLocally(e, vote) : e)));
      setCurrent((c) => (c?.id === id ? applyVoteLocally(c, vote) : c));
      try {
        const { entry } = await api.setVote(id, vote);
        setHistory((h) => h.map((e) => (e.id === entry.id ? entry : e)));
        setCurrent((c) => (c?.id === entry.id ? entry : c));
      } catch (e) {
        notify((e as Error).message, 'error');
      }
    },
    [notify]
  );

  const useAsReference = useCallback(
    async (entry: HistoryEntry) => {
      const first = entry.images[0];
      if (!first) return;
      if (images.length >= MAX_REFERENCE_IMAGES) {
        notify(`The limit is ${MAX_REFERENCE_IMAGES} reference images`, 'error');
        return;
      }
      try {
        const res = await fetch(first.url);
        if (!res.ok) throw new Error('Could not fetch the image');
        const blob = await res.blob();
        const file = new File([blob], first.file, { type: first.mime || blob.type });
        const processed = await processImageFile(file, images.map((i) => i.token));
        let finalToken = processed.token;
        try {
          const { reference } = await api.uploadReference({
            name: processed.name,
            mime: processed.mime,
            data: processed.data,
          });
          finalToken = reference.token;
          setImages((prev) => [
            ...prev,
            { ...processed, id: reference.id, token: reference.token, url: reference.url, persisted: true },
          ]);
        } catch {
          setImages((prev) => [...prev, processed]);
        }
        setTab('prompt');
        notify(`Added to reference images — reference it as @${finalToken}`);
      } catch (e) {
        notify((e as Error).message, 'error');
      }
    },
    [images, notify]
  );

  /** The prompt page's reference section can pull the stage's image in. */
  const useCurrentAsReference = useCallback(() => {
    if (current) void useAsReference(current);
  }, [current, useAsReference]);

  // The workspace Clear button uses an in-app dialog with a persistent
  // "don't ask again" opt-out (localStorage), not window.confirm.
  const [skipClearConfirm, setSkipClearConfirm] = useState(() => {
    try {
      return localStorage.getItem('muso.skipClearConfirm') === '1';
    } catch {
      return false;
    }
  });
  const [clearDialogOpen, setClearDialogOpen] = useState(false);

  const doClearWorkspace = useCallback(() => {
    setTemplate('');
    setCurrent(null);
    // newChat is a stable callback, so the stale-looking closure is safe.
    designer.newChat();
    notify('Prompt, image and designer chat cleared');
  }, [notify, designer]);

  const requestClear = useCallback(() => {
    if (skipClearConfirm) {
      doClearWorkspace();
      return;
    }
    setClearDialogOpen(true);
  }, [skipClearConfirm, doClearWorkspace]);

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
        setCurrent((c) => (c?.id === entry.id ? entry : c));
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
  // browsing is free, prompting (and everything else) requires signing in.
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

        <div className="workspace library-mode">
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
  const isFull = tab === 'images' || tab === 'admin';
  // On phones the stage (current image) sits above the composer on the prompt
  // tab — but only when there is something to show: a generated image, or an
  // in-flight generation. Otherwise the composer keeps the full screen.
  const mobileStage = isMobile && tab === 'prompt' && Boolean(current || generating);
  const showStage = isFull || !isMobile || mobileStage;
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

      <div
        ref={workspaceRef}
        className={`workspace ${isFull ? 'library-mode' : ''} ${mobileStage ? 'stacked' : ''}`}
      >
        {!isFull && (
          <aside className="side">
            <div className="side-body">
              {tab === 'prompt' &&
                (params ? (
                  <PromptPanel
                    template={template}
                    onTemplateChange={setTemplate}
                    variables={variables}
                    onVariablesChange={setVariables}
                    images={images}
                    onImagesChange={setImages}
                    missingVars={missingVars}
                    lastRandom={lastRandom}
                    assistantModel={health?.assistantModel}
                    notify={notify}
                    onGenerate={generate}
                    hasCurrent={Boolean(current)}
                    onUseCurrentAsReference={useCurrentAsReference}
                    onClearRequest={requestClear}
                    generating={generating}
                    canGenerate={Boolean(params) && Boolean(template.trim())}
                    genPrivate={genPrivate}
                    onToggleGenPrivate={toggleGenPrivate}
                    recentTick={recentTick}
                    params={params}
                    onParamsChange={setParams}
                    imageModel={health?.imageModel}
                    designer={designer}
                  />
                ) : (
                  <p className="note">Loading…</p>
                ))}
            </div>
          </aside>
        )}

        {showStage && (
          <main className="stage-wrap">
            {tab === 'images' ? (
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
            ) : tab === 'admin' && isAdmin && me ? (
              <AdminPanel notify={notify} me={me} />
            ) : (
              <Stage
                current={current}
                generating={generating}
                onToggleSave={toggleSave}
                onDelete={deleteHistory}
                canDelete={current ? canDeleteEntry(current) : false}
              />
            )}
          </main>
        )}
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

      {/* The design assistant is docked in the prompt panel; everywhere else
          this button opens the same conversation as a floating window. */}
      {tab !== 'prompt' && !chatPopOpen && (
        <button
          className="chat-fab"
          onClick={() => setChatPopOpen(true)}
          title="Open the design assistant"
          aria-label="Open the design assistant"
        >
          ✦
        </button>
      )}

      {chatPopOpen && (
        <div className="chat-pop" role="dialog" aria-label="Design assistant">
          <div className="chat-pop-head">
            <span className="chat-pop-title">✦ Design assistant</span>
            <span className="chat-pop-actions">
              <span className="chat-pop-menu-wrap">
                <button
                  className="chat-pop-icon"
                  onClick={() => setChatPopMenuOpen((o) => !o)}
                  aria-expanded={chatPopMenuOpen}
                  aria-label="Assistant options"
                  title="Options"
                >
                  ⋯
                </button>
                {chatPopMenuOpen && (
                  <>
                    <div className="designer-menu-backdrop" onClick={() => setChatPopMenuOpen(false)} />
                    <div className="chat-pop-menu" role="menu" aria-label="Assistant options">
                      <button
                        role="menuitem"
                        onClick={() => {
                          designer.newChat();
                          setChatPopMenuOpen(false);
                        }}
                      >
                        ✎ New chat
                      </button>
                      <button
                        role="menuitem"
                        onClick={() => {
                          designer.setHistoryOpen(!designer.historyOpen);
                          setChatPopMenuOpen(false);
                        }}
                      >
                        History{designer.conversations.length > 0 ? ` (${designer.conversations.length})` : ''}
                      </button>
                    </div>
                  </>
                )}
              </span>
              <button
                className="chat-pop-icon"
                onClick={() => {
                  setChatPopOpen(false);
                  setChatPopMenuOpen(false);
                }}
                aria-label="Minimize assistant"
                title="Minimize — your conversation is kept"
              >
                ─
              </button>
            </span>
          </div>
          <PromptDesigner chat={designer} images={images} hideToolbar />
        </div>
      )}

      {bootstrapGate && (
        <AuthGate notify={notify} bootstrap signupOpen={signupOpen} onAuthed={() => window.location.reload()} />
      )}

      {me && accountOpen && (
        <AccountPanel user={me} notify={notify} onUserChange={setMe} onClose={() => setAccountOpen(false)} />
      )}

      {clearDialogOpen && (
        <ConfirmDialog
          title="Clear the workspace?"
          body="Clears the prompt editor, hides the current image from the stage and resets the prompt designer chat. The image itself stays in your library."
          confirmLabel="Clear"
          danger
          skipLabel="Don't ask again"
          skipChecked={skipClearConfirm}
          onSkipChange={(v) => {
            setSkipClearConfirm(v);
            try {
              localStorage.setItem('muso.skipClearConfirm', v ? '1' : '0');
            } catch {
              // non-fatal
            }
          }}
          onConfirm={() => {
            setClearDialogOpen(false);
            doClearWorkspace();
          }}
          onCancel={() => setClearDialogOpen(false)}
        />
      )}

      {toast && <div className={`toast toast-${toast.kind}`}>{toast.text}</div>}
    </div>
  );
}
