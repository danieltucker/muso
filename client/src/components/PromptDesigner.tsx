import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { extractMentions, extractVariables } from '../template';
import type { AssistantMessage, Notify } from '../types';

interface Props {
  template: string;
  onUsePrompt: (prompt: string) => void;
  notify: Notify;
}

function promptBlocks(content: string): string[] {
  return [...content.matchAll(/```prompt\s*\n([\s\S]*?)```/g)]
    .map((m) => m[1].trim())
    .filter(Boolean);
}

export default function PromptDesigner({ template, onUsePrompt, notify }: Props) {
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);

  // Keep the newest message in view inside the chat window.
  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [messages, busy]);

  function systemPrompt(): string {
    const varNames = extractVariables(template);
    const mentions = extractMentions(template);
    const lines = [
      'You are the prompt designer inside Muso, a local image-generation studio. Your job is to guide the user toward an excellent image prompt — ask about subject, composition, lighting, style, camera terms, materials and mood when things are vague, and propose concrete rewrites when asked.',
      'Images are generated with Nano Banana models through OpenRouter, which respond well to specific visual language.',
    ];
    if (template.trim()) {
      lines.push(
        `The user's current prompt is attached below — treat it as the basis for whatever they ask (including bare "improve this" requests); they do not need to resend it:\n---\n${template}\n---`
      );
    }
    if (varNames.length || mentions.length) {
      const keep: string[] = [];
      if (varNames.length) keep.push(`variables: ${varNames.map((n) => `{{${n}}}`).join(', ')}`);
      if (mentions.length) keep.push(`image mentions: ${mentions.map((n) => `@${n}`).join(', ')}`);
      lines.push(`The prompt contains ${keep.join(' and ')}. Always keep these exactly as-is.`);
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
    if (text === undefined) setInput('');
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

  const hasPrompt = Boolean(template.trim());

  return (
    <>
      <div className="chat-log" ref={logRef}>
        {messages.length === 0 && (
          <p className="note designer-empty">
            Chat with the designer — describe what you’re after, ask for a rewrite, or start with a suggestion below.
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
                      Use prompt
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
      </div>

      {hasPrompt && (
        <div className="designer-quick">
          <button
            type="button"
            className="btn btn-small"
            disabled={busy}
            onClick={() =>
              send(
                `Please improve this image-generation prompt — make it more vivid and specific while keeping its meaning. Keep any {{variables}} and @image mentions exactly as they are:\n\n${template}`
              )
            }
          >
            ✦ Improve
          </button>
          <button
            type="button"
            className="btn btn-small"
            disabled={busy}
            onClick={() =>
              send(
                `Suggest three distinct creative variations of this prompt, each in its own \`\`\`prompt block:\n\n${template}`
              )
            }
          >
            ✦ Variations
          </button>
        </div>
      )}

      <div className="designer-ask">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
          placeholder={
            messages.length > 0
              ? 'Reply to the designer…'
              : hasPrompt
                ? 'Ask for an improvement — e.g. “more cinematic, golden hour”'
                : 'Write a prompt first, then chat with the designer'
          }
          aria-label="Chat with the prompt designer"
          spellCheck={false}
        />
        <button className="btn btn-primary" onClick={() => send()} disabled={busy || !input.trim()}>
          {busy ? '…' : 'Send'}
        </button>
      </div>
    </>
  );
}
