import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { extractVariables } from '../template';
import type { AssistantMessage, AssistantSettings, Health, Notify } from '../types';

interface Props {
  health: Health | null;
  template: string;
  onUsePrompt: (prompt: string) => void;
  notify: Notify;
}

const PROVIDERS = [
  { id: 'gemini', label: 'Gemini', placeholder: 'gemini-3.8-flash' },
  { id: 'openai', label: 'OpenAI', placeholder: 'gpt-5' },
  { id: 'anthropic', label: 'Anthropic', placeholder: 'claude-sonnet-4-5' },
  { id: 'openrouter', label: 'OpenRouter', placeholder: 'e.g. anthropic/claude-sonnet-4.5' },
];

const DEFAULT_BASE_URL = 'https://openrouter.ai/api/v1';

function promptBlocks(content: string): string[] {
  return [...content.matchAll(/```prompt\s*\n([\s\S]*?)```/g)]
    .map((m) => m[1].trim())
    .filter(Boolean);
}

export default function AssistantPanel({ health, template, onUsePrompt, notify }: Props) {
  const [provider, setProvider] = useState('gemini');
  const [models, setModels] = useState<Record<string, string>>({});
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [custom, setCustom] = useState<AssistantSettings['custom']>({
    baseUrl: DEFAULT_BASE_URL,
    hasKey: false,
  });
  const [baseUrlDraft, setBaseUrlDraft] = useState(DEFAULT_BASE_URL);
  const [keyDraft, setKeyDraft] = useState('');
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    Promise.all([api.getSettings(), api.models()])
      .then(([settings, meta]) => {
        setProvider(settings.settings.assistant.provider);
        setModels(settings.settings.assistant.models);
        setSuggestions(meta.assistantModels);
        const loaded = settings.settings.assistant.custom;
        if (loaded) {
          setCustom(loaded);
          setBaseUrlDraft(loaded.baseUrl);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages, busy]);

  function persistAssistant(patch: { provider?: string; models?: Record<string, string> }) {
    const nextProvider = patch.provider ?? provider;
    const nextModels = { ...models, ...(patch.models || {}) };
    setProvider(nextProvider);
    setModels(nextModels);
    api
      .putSettings({ assistant: { provider: nextProvider, models: nextModels } })
      .catch(() => {});
  }

  async function saveBaseUrl() {
    try {
      const { settings } = await api.putSettings({ assistant: { custom: { baseUrl: baseUrlDraft } } });
      setCustom(settings.assistant.custom);
      setBaseUrlDraft(settings.assistant.custom.baseUrl);
    } catch (e) {
      notify((e as Error).message, 'error');
    }
  }

  async function saveKey() {
    const key = keyDraft.trim();
    if (!key) return;
    try {
      const { settings } = await api.putSettings({ assistant: { custom: { apiKey: key } } });
      setCustom(settings.assistant.custom);
      setKeyDraft('');
      notify('OpenRouter key saved on this machine');
    } catch (e) {
      notify((e as Error).message, 'error');
    }
  }

  async function removeKey() {
    try {
      const { settings } = await api.putSettings({ assistant: { custom: { apiKey: null } } });
      setCustom(settings.assistant.custom);
      notify('Stored OpenRouter key removed');
    } catch (e) {
      notify((e as Error).message, 'error');
    }
  }

  function systemPrompt(): string {
    const varNames = extractVariables(template);
    const lines = [
      'You are a prompt-engineering assistant inside Muso, a local image-generation studio built around Google Nano Banana models.',
      'Help the user rewrite, sharpen and expand image prompts: subject, composition, lighting, style, camera terms, materials, mood.',
    ];
    if (varNames.length) {
      lines.push(
        `The user's prompt template contains variables: ${varNames.map((n) => `{{${n}}}`).join(', ')}. Always keep these placeholders exactly as-is.`
      );
    }
    lines.push(
      'When you propose a concrete rewritten prompt, wrap the final prompt in a fenced code block labeled `prompt` so it can be applied with one tap. Keep explanations outside the block brief.'
    );
    return lines.join('\n');
  }

  async function send(text?: string) {
    const content = (text ?? input).trim();
    if (!content || busy) return;
    const nextMessages: AssistantMessage[] = [...messages, { role: 'user', content }];
    setMessages(nextMessages);
    setInput('');
    setBusy(true);
    try {
      const res = await api.assist({
        provider,
        model: models[provider],
        system: systemPrompt(),
        messages: nextMessages,
      });
      setMessages((m) => [...m, { role: 'assistant', content: res.text }]);
    } catch (e) {
      const message = (e as Error).message;
      setMessages((m) => [...m, { role: 'assistant', content: `⚠️ ${message}` }]);
      notify(message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const providerInfo = PROVIDERS.find((p) => p.id === provider);
  const hasProviderKey = health ? Boolean(health.providers[provider]) : false;

  const keyPlaceholder = custom.hasKey
    ? '•••• stored — type to replace'
    : health?.providers.openrouter
      ? 'Using OPENROUTER_API_KEY from .env'
      : 'sk-or-…';

  return (
    <div className="chat">
      <section className="panel-section">
        <h3 className="panel-title">Assistant</h3>
        <div className="row" style={{ marginBottom: 8 }}>
          {PROVIDERS.map((p) => {
            const configured = health ? Boolean(health.providers[p.id]) : false;
            return (
              <button
                key={p.id}
                className={`chip provider-choice ${provider === p.id ? 'active' : ''}`}
                onClick={() => persistAssistant({ provider: p.id })}
                title={configured ? `${p.label} is configured` : `${p.label}: not configured yet`}
              >
                {p.label} {configured ? '✓' : '—'}
              </button>
            );
          })}
        </div>

        <div className="field">
          <span className="field-label">Model</span>
          <input
            type="text"
            list={provider === 'gemini' ? 'assistant-model-suggestions' : undefined}
            value={models[provider] || ''}
            onChange={(e) => persistAssistant({ models: { [provider]: e.target.value } })}
            placeholder={providerInfo?.placeholder}
            spellCheck={false}
          />
          <datalist id="assistant-model-suggestions">
            {suggestions.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </div>

        {provider === 'openrouter' && (
          <>
            <div className="field">
              <span className="field-label">Base URL</span>
              <input
                type="text"
                value={baseUrlDraft}
                onChange={(e) => setBaseUrlDraft(e.target.value)}
                onBlur={saveBaseUrl}
                onKeyDown={(e) => e.key === 'Enter' && saveBaseUrl()}
                placeholder={DEFAULT_BASE_URL}
                spellCheck={false}
              />
              <span className="note">Any OpenAI-compatible endpoint works — press Enter to save.</span>
            </div>
            <div className="field">
              <span className="field-label">API key</span>
              <div className="row">
                <input
                  type="password"
                  value={keyDraft}
                  onChange={(e) => setKeyDraft(e.target.value)}
                  onBlur={saveKey}
                  onKeyDown={(e) => e.key === 'Enter' && saveKey()}
                  placeholder={keyPlaceholder}
                  autoComplete="off"
                  spellCheck={false}
                />
                {custom.hasKey && (
                  <button className="btn btn-small btn-ghost btn-danger" onClick={removeKey}>
                    Remove
                  </button>
                )}
              </div>
              <span className="note">
                {custom.hasKey
                  ? 'A key is stored on this machine (server/data — gitignored, never sent to the browser after saving).'
                  : health?.providers.openrouter
                    ? 'Falling back to OPENROUTER_API_KEY from .env.'
                    : 'Paste your OpenRouter key — stored locally on the server, not in the repo.'}
              </span>
            </div>
          </>
        )}

        {!hasProviderKey && health && provider !== 'openrouter' && (
          <p className="note warn">No API key for {providerInfo?.label} — add it to .env to use this provider.</p>
        )}

        <div className="row">
          <button className="btn btn-small" onClick={() => send()} disabled={!template.trim() || busy}>
            ✦ Improve current prompt
          </button>
        </div>
      </section>

      <div className="chat-log">
        {messages.length === 0 && (
          <p className="note">
            Ask for help refining your prompt — “make it more cinematic”, “turn this into a product shot”, or just paste
            a draft. Suggested prompts arrive in a block you can apply with one tap.
          </p>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`bubble ${m.role}`}>
            {m.content}
            {m.role === 'assistant' &&
              promptBlocks(m.content).map((block, j) => (
                <div className="prompt-block" key={j}>
                  <pre>{block}</pre>
                  <div className="row">
                    <button className="btn btn-small btn-primary" onClick={() => onUsePrompt(block)}>
                      Use as prompt
                    </button>
                    <button
                      className="btn btn-small"
                      onClick={() => onUsePrompt(template.trim() ? `${template.trim()}\n\n${block}` : block)}
                    >
                      Append to current
                    </button>
                  </div>
                </div>
              ))}
          </div>
        ))}
        {busy && <div className="bubble assistant muted">Thinking…</div>}
        <div ref={endRef} />
      </div>

      <div className="chat-input">
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
          placeholder="Ask the assistant… (Enter to send, Shift+Enter for a new line)"
          rows={2}
        />
        <button className="btn btn-primary" onClick={() => send()} disabled={busy || !input.trim()}>
          Send
        </button>
      </div>
    </div>
  );
}
