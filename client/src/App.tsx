import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import { applyImageMentions, buildResolution, rollRandoms, substitute } from './template';
import { MAX_REFERENCE_IMAGES, processImageFile } from './lib/image';
import GalleryView from './components/GalleryView';
import ImagesPanel from './components/ImagesPanel';
import OutputPanel from './components/OutputPanel';
import PromptPanel from './components/PromptPanel';
import Stage from './components/Stage';
import { useMediaQuery } from './components/ui';
import type { GenParams, Health, HistoryEntry, SourceImage, Variables } from './types';

type Tab = 'prompt' | 'images' | 'output' | 'gallery';

const TABS: { id: Tab; label: string; glyph: string }[] = [
  { id: 'prompt', label: 'Prompt', glyph: '✎' },
  { id: 'images', label: 'Images', glyph: '▣' },
  { id: 'output', label: 'Output', glyph: '⚙' },
  { id: 'gallery', label: 'Gallery', glyph: '▦' },
];

export default function App() {
  const isMobile = useMediaQuery('(max-width: 959px)');
  const [tab, setTab] = useState<Tab>('prompt');

  const [health, setHealth] = useState<Health | null>(null);
  const [params, setParams] = useState<GenParams | null>(null);
  const [template, setTemplate] = useState('');
  const [variables, setVariables] = useState<Variables>([]);
  const [images, setImages] = useState<SourceImage[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [current, setCurrent] = useState<HistoryEntry | null>(null);
  const [lastRandom, setLastRandom] = useState<Record<string, string>>({});
  const [generating, setGenerating] = useState(false);
  const [toast, setToast] = useState<{ id: number; kind: 'info' | 'error'; text: string } | null>(null);

  const loadedRef = useRef(false);

  const notify = useCallback((text: string, kind: 'info' | 'error' = 'info') => {
    setToast({ id: Date.now(), kind, text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  // Initial load
  useEffect(() => {
    (async () => {
      try {
        const [healthRes, settingsRes, variablesRes, historyRes] = await Promise.all([
          api.health(),
          api.getSettings(),
          api.getVariables(),
          api.listHistory(),
        ]);
        setHealth(healthRes);
        setParams(settingsRes.settings.params);
        setVariables(variablesRes.variables);
        setHistory(historyRes.history);
        if (historyRes.history.length) setCurrent(historyRes.history[0]);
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

  const generate = useCallback(async () => {
    if (!params || generating || !template.trim()) return;
    setGenerating(true);
    try {
      const picks = rollRandoms(variables);
      const { map } = buildResolution(variables, picks);
      const prompt = applyImageMentions(substitute(template, map), images);
      const { entry } = await api.generate({
        prompt,
        template,
        images: images.map(({ mime, data }) => ({ mime, data })),
        params,
      });
      setCurrent(entry);
      setHistory((h) => [entry, ...h]);
      setLastRandom(picks);
      if (isMobile) setTab('gallery');
      notify('Image generated');
    } catch (e) {
      notify((e as Error).message, 'error');
    } finally {
      setGenerating(false);
    }
  }, [params, generating, template, variables, images, isMobile, notify]);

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
        setHistory((h) => h.filter((e) => e.id !== id));
        setCurrent((c) => (c?.id === id ? null : c));
      } catch (e) {
        notify((e as Error).message, 'error');
      }
    },
    [notify]
  );

  const usePrompt = useCallback(
    (entry: HistoryEntry) => {
      setTemplate(entry.template || entry.prompt);
      setTab('prompt');
      notify('Prompt loaded into the editor');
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
        setImages((prev) => [...prev, processed]);
        setTab('images');
        notify(`Added to reference images — reference it as {{${processed.token}}}`);
      } catch (e) {
        notify((e as Error).message, 'error');
      }
    },
    [images, notify]
  );

  const isGallery = tab === 'gallery';

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">夢</span>
          <span className="brand-name">Musō</span>
          <span className="brand-sub">image studio</span>
        </div>
        <div className="providers">
          {health && (
            <span
              className={`provider-chip ${health.openrouter ? 'on' : 'warn'}`}
              title={
                health.openrouter
                  ? `OpenRouter — image: ${health.imageModel} · designer: ${health.assistantModel}`
                  : 'OPENROUTER_API_KEY is not set — add it to .env and restart the server'
              }
            >
              OpenRouter {health.openrouter ? '✓' : '✗ no key'}
            </span>
          )}
        </div>
      </header>

      <div className={`workspace ${isGallery ? 'gallery-mode' : ''}`}>
        {!isGallery && (
          <aside className="side">
            {!isMobile && (
              <nav className="tabs">
                {TABS.map((t) => (
                  <button
                    key={t.id}
                    className={`tab ${tab === t.id ? 'active' : ''}`}
                    onClick={() => setTab(t.id)}
                  >
                    {t.label}
                  </button>
                ))}
              </nav>
            )}
            <div className="side-body">
              {tab === 'prompt' &&
                (params ? (
                  <PromptPanel
                    template={template}
                    onTemplateChange={setTemplate}
                    variables={variables}
                    onVariablesChange={setVariables}
                    images={images}
                    missingVars={missingVars}
                    lastRandom={lastRandom}
                    assistantModel={health?.assistantModel}
                    notify={notify}
                  />
                ) : (
                  <p className="note">Loading…</p>
                ))}
              {tab === 'images' && <ImagesPanel images={images} onImagesChange={setImages} notify={notify} />}
              {tab === 'output' &&
                (params ? (
                  <OutputPanel params={params} onParamsChange={setParams} imageModel={health?.imageModel} />
                ) : (
                  <p className="note">Loading…</p>
                ))}
            </div>
            <div className="side-foot">
              <button
                className="btn btn-primary generate-btn"
                onClick={generate}
                disabled={generating || !template.trim() || !params}
              >
                {generating ? 'Generating…' : 'Generate'}
              </button>
            </div>
          </aside>
        )}

        <main className="stage-wrap">
          {isGallery ? (
            <>
              {!isMobile && (
                <nav className="tabs gallery-tabs" aria-label="Main navigation">
                  {TABS.map((t) => (
                    <button
                      key={t.id}
                      className={`tab ${tab === t.id ? 'active' : ''}`}
                      onClick={() => setTab(t.id)}
                    >
                      {t.label}
                    </button>
                  ))}
                </nav>
              )}
              <GalleryView
                history={history}
                onToggleSave={toggleSave}
                onUsePrompt={usePrompt}
                onUseAsReference={useAsReference}
                onDelete={deleteHistory}
              />
            </>
          ) : (
            <Stage
              current={current}
              generating={generating}
              generatingModel={health?.imageModel || ''}
              onToggleSave={toggleSave}
              onUsePrompt={usePrompt}
              onUseAsReference={useAsReference}
              onDelete={deleteHistory}
            />
          )}
        </main>
      </div>

      {isMobile && (
        <nav className="bottomnav">
          {TABS.map((t) => (
            <button key={t.id} className={`tab ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
              <span className="glyph">{t.glyph}</span>
              {t.label}
            </button>
          ))}
        </nav>
      )}

      {toast && <div className={`toast toast-${toast.kind}`}>{toast.text}</div>}
    </div>
  );
}
