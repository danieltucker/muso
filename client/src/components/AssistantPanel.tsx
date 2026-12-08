import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { extractVariables } from '../template';
import type { AssistantMessage, Health, Notify } from '../types';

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
];

function promptBlocks(content: string): string[] {
  return [...content.matchAll(/```prompt\s*\n([\s\S]*?)```/g)]
    .map((m) => m[1].trim())
    .filter(Boolean);
}

export default function AssistantPanel({ health, template, onUsePrompt, notify }: Props) {
  const [provider, setProvider] = useState('gemini');
  const [models, setModels] = useState<Record<string, string>>({});
  const [suggestions, setSuggestions] = useState<string[]>([]);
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
  const hasKey = health ? Boolean(health.providers[provider]) : false;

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
                title={configured ? `${p.label} is configured` : `${p.label}: no API key in .env`}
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
            list="assistant-model-suggestions"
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
          {!hasKey && health && (
            <span className="note warn">No API key for {providerInfo?.label} — add it to .env to use this provider.</span>
          )}
        </div>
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
        {busy && (
          <div className="bubble assistant muted">Thinking…</div>
        )}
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
