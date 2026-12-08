import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import { extractVariables, substitute } from './template';
import AssistantPanel from './components/AssistantPanel';
import ImagesPanel from './components/ImagesPanel';
import ModelPanel from './components/ModelPanel';
import PromptPanel from './components/PromptPanel';
import Stage from './components/Stage';
import { useMediaQuery } from './components/ui';
import type { GenParams, Health, HistoryEntry, ImageModel, SourceImage, Variables } from './types';

type Tab = 'prompt' | 'images' | 'model' | 'assistant' | 'gallery';

const TABS: { id: Tab; label: string; glyph: string }[] = [
  { id: 'prompt', label: 'Prompt', glyph: '✎' },
  { id: 'images', label: 'Images', glyph: '▣' },
  { id: 'model', label: 'Model', glyph: '⚙' },
  { id: 'assistant', label: 'Assistant', glyph: '✦' },
  { id: 'gallery', label: 'Gallery', glyph: '▦' },
];

export default function App() {
  const isMobile = useMediaQuery('(max-width: 959px)');
  const [tab, setTab] = useState<Tab>('prompt');

  const [health, setHealth] = useState<Health | null>(null);
  const [models, setModels] = useState<ImageModel[]>([]);
  const [params, setParams] = useState<GenParams | null>(null);
  const [template, setTemplate] = useState('');
  const [variables, setVariables] = useState<Variables>({});
  const [images, setImages] = useState<SourceImage[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [current, setCurrent] = useState<HistoryEntry | null>(null);
  const [threadId, setThreadId] = useState<string | null>(null);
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
        const [healthRes, modelsRes, settingsRes, variablesRes, historyRes] = await Promise.all([
          api.health(),
          api.models(),
          api.getSettings(),
          api.getVariables(),
          api.listHistory(),
        ]);
        setHealth(healthRes);
        setModels(modelsRes.models);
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

  // Debounced persistence of model params and variables
  useEffect(() => {
    if (!loadedRef.current || !params) return;
    const t = setTimeout(() => {
      api.putSettings({ params }).catch(() => {});
    }, 600);
    return () => clearTimeout(t);
  }, [params]);

  useEffect(() => {
    if (!loadedRef.current) return;
    const t = setTimeout(() => {
      api.putVariables(variables).catch(() => {});
    }, 600);
    return () => clearTimeout(t);
  }, [variables]);

  const missingVars = useMemo(
    () => extractVariables(template).filter((name) => !String(variables[name] ?? '').trim()),
    [template, variables]
  );

  const modelNames = useMemo(() => Object.fromEntries(models.map((m) => [m.id, m.name])), [models]);

  const generate = useCallback(async () => {
    if (!params || generating || !template.trim()) return;
    setGenerating(true);
    try {
      const { entry } = await api.generate({
        prompt: substitute(template, variables),
        images: images.map(({ mime, data }) => ({ mime, data })),
        params,
        previousInteractionId: threadId,
      });
      setCurrent(entry);
      setHistory((h) => [entry, ...h]);
      if (entry.interactionId) setThreadId(entry.interactionId);
      if (isMobile) setTab('gallery');
      notify('Image generated');
    } catch (e) {
      notify((e as Error).message, 'error');
    } finally {
      setGenerating(false);
    }
  }, [params, generating, template, variables, images, threadId, isMobile, notify]);

  const deleteHistory = useCallback(
    async (id: string) => {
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

  const continueEditing = useCallback(
    (entry: HistoryEntry) => {
      if (!entry.interactionId) return;
      setThreadId(entry.interactionId);
      setTab('prompt');
      notify('Next generation will continue editing that image');
    },
    [notify]
  );

  const usePromptFromAssistant = useCallback(
    (prompt: string) => {
      setTemplate(prompt);
      setTab('prompt');
      notify('Prompt updated from the assistant');
    },
    [notify]
  );

  const activeTab: Tab = !isMobile && tab === 'gallery' ? 'prompt' : tab;
  const visibleTabs = isMobile ? TABS : TABS.filter((t) => t.id !== 'gallery');
  const showSide = !(isMobile && tab === 'gallery');
  const showStage = !isMobile || tab === 'gallery';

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
            <>
              <span
                className={`provider-chip ${health.providers.gemini ? 'on' : 'warn'}`}
                title="Gemini — required for image generation"
              >
                Gemini
              </span>
              <span className={`provider-chip ${health.providers.openai ? 'on' : 'off'}`} title="OpenAI — prompt assistant">
                OpenAI
              </span>
              <span
                className={`provider-chip ${health.providers.anthropic ? 'on' : 'off'}`}
                title="Anthropic — prompt assistant"
              >
                Anthropic
              </span>
              <span
                className={`provider-chip ${health.providers.openrouter ? 'on' : 'off'}`}
                title="OpenRouter — prompt assistant"
              >
                OpenRouter
              </span>
            </>
          )}
        </div>
      </header>

      <div className="workspace">
        {showSide && (
          <aside className="side">
            {!isMobile && (
              <nav className="tabs">
                {visibleTabs.map((t) => (
                  <button
                    key={t.id}
                    className={`tab ${activeTab === t.id ? 'active' : ''}`}
                    onClick={() => setTab(t.id)}
                  >
                    {t.label}
                  </button>
                ))}
              </nav>
            )}
            <div className="side-body">
              {activeTab === 'prompt' &&
                (params ? (
                  <PromptPanel
                    template={template}
                    onTemplateChange={setTemplate}
                    variables={variables}
                    onVariablesChange={setVariables}
                    missingVars={missingVars}
                    notify={notify}
                  />
                ) : (
                  <p className="note">Loading…</p>
                ))}
              {activeTab === 'images' && <ImagesPanel images={images} onImagesChange={setImages} notify={notify} />}
              {activeTab === 'model' &&
                (params ? (
                  <ModelPanel models={models} params={params} onParamsChange={setParams} />
                ) : (
                  <p className="note">Loading…</p>
                ))}
              {activeTab === 'assistant' && (
                <AssistantPanel health={health} template={template} onUsePrompt={usePromptFromAssistant} notify={notify} />
              )}
            </div>
            <div className="side-foot">
              {threadId && (
                <div className="chip accent thread-chip">
                  <span>Continuing thread {threadId.slice(0, 8)}…</span>
                  <button title="Stop continuing the thread" onClick={() => setThreadId(null)}>
                    ✕
                  </button>
                </div>
              )}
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

        {showStage && (
          <main className="stage-wrap">
            <Stage
              current={current}
              generating={generating}
              generatingModelName={models.find((m) => m.id === params?.model)?.name || params?.model || 'Nano Banana'}
              history={history}
              modelNames={modelNames}
              onContinue={continueEditing}
              onDelete={deleteHistory}
            />
          </main>
        )}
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
