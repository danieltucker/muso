import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { extractVariables } from '../template';
import type { AssistantMessage, Notify } from '../types';

interface Props {
  template: string;
  onUsePrompt: (prompt: string) => void;
  assistantModel?: string;
  notify: Notify;
}

function promptBlocks(content: string): string[] {
  return [...content.matchAll(/```prompt\s*\n([\s\S]*?)```/g)]
    .map((m) => m[1].trim())
    .filter(Boolean);
}

export default function PromptDesigner({ template, onUsePrompt, assistantModel, notify }: Props) {
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages, busy]);

  function systemPrompt(): string {
    const varNames = extractVariables(template);
    const lines = [
      'You are the prompt designer inside Muso, a local image-generation studio. Your job is to guide the user toward an excellent image prompt — ask about subject, composition, lighting, style, camera terms, materials and mood when things are vague, and propose concrete rewrites when asked.',
      'Images are generated with Nano Banana models through OpenRouter, which respond well to specific visual language.',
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
      const res = await api.assist({ system: systemPrompt(), messages: nextMessages });
      setMessages((m) => [...m, { role: 'assistant', content: res.text }]);
    } catch (e) {
      const message = (e as Error).message;
      setMessages((m) => [...m, { role: 'assistant', content: `⚠️ ${message}` }]);
      notify(message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel-section">
      <h3 className="panel-title">
        Prompt designer
        {assistantModel && <span className="panel-title-sub">{assistantModel}</span>}
      </h3>

      <div className="row" style={{ marginBottom: 8 }}>
        <button className="btn btn-small" onClick={() => send()} disabled={!template.trim() || busy}>
          ✦ Improve current prompt
        </button>
        <button
          className="btn btn-small"
          onClick={() => send(`Suggest three distinct creative variations of this prompt, each in its own \`\`\`prompt block:\n\n${template}`)}
          disabled={!template.trim() || busy}
        >
          ✦ Variations
        </button>
      </div>

      <div className="chat-log">
        {messages.length === 0 && (
          <p className="note">
            Stuck? Ask for help — “make it more cinematic”, “turn this into a product shot”, or just describe the image
            in loose terms and let the designer guide you. Suggested prompts arrive in a block you can apply with one
            tap.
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
                      Append
                    </button>
                  </div>
                </div>
              ))}
          </div>
        ))}
        {busy && <div className="bubble assistant muted">Designing…</div>}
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
          placeholder="Ask the designer… (Enter to send)"
          rows={2}
        />
        <button className="btn btn-primary" onClick={() => send()} disabled={busy || !input.trim()}>
          Send
        </button>
      </div>
    </section>
  );
}
