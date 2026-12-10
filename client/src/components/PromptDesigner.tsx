import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { pastedImages, shrinkFileToDataUrl, shrinkToDataUrl } from '../lib/image';
import { renderMarkdown } from '../lib/md';
import { timeAgo } from '../lib/recents';
import { thumbUrl } from '../lib/thumb';
import { extractMentions, extractVariables } from '../template';
import type { AssistantMessage, DesignerConversation, Notify, SourceImage } from '../types';

interface Props {
  template: string;
  /** reference images the user can attach to the conversation */
  images: SourceImage[];
  /** Append: load the prompt into the editor without generating */
  onUsePrompt: (prompt: string) => void;
  /** Primary action: apply the prompt, jump to the prompt page, close the
      chat and start the generation */
  onGenerate: (prompt: string) => void;
  notify: Notify;
}

const MAX_ATTACHMENTS = 4;

/** Splits an assistant reply into text segments and prompt blocks in order,
    so a description written above a block (e.g. a variation label) stays
    attached to it. Only ```prompt fences are extracted — other fenced code
    stays in the text for the markdown renderer. */
type Segment = { text: string; block?: undefined } | { block: string; text?: undefined };

function promptSegments(content: string): Segment[] {
  const out: Segment[] = [];
  let last = 0;
  for (const m of content.matchAll(/```prompt\s*\n([\s\S]*?)```/g)) {
    const body = m[1].trim();
    if (!body) continue; // degenerate empty block — leave it to the text
    const text = content.slice(last, m.index);
    if (text.trim()) out.push({ text });
    out.push({ block: body });
    last = (m.index ?? 0) + m[0].length;
  }
  const tail = content.slice(last);
  if (tail.trim()) out.push({ text: tail });
  return out;
}

/** Prompt text is normalized, never re-wrapped: the model structures each
    prompt into short paragraphs separated by blank lines (see the system
    prompt), and applying it keeps that structure exactly. No artificial
    line moves — paragraph breaks are semantic, only the model knows them. */
function tidyPrompt(block: string): string {
  return block
    .split('\n')
    .map((l) => l.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export default function PromptDesigner({ template, images, onUsePrompt, onGenerate, notify }: Props) {
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [attachments, setAttachments] = useState<string[]>([]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  // Saved conversations (server-side, per user) — reopen any of them.
  const [conversations, setConversations] = useState<DesignerConversation[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const convIdRef = useRef<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const logRef = useRef<HTMLDivElement>(null);

  // Keep the newest message in view inside the chat window.
  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [messages, busy, attachments]);

  // Load the saved conversation list once on mount.
  useEffect(() => {
    api
      .listConversations()
      .then(({ conversations: list }) => setConversations(list))
      .catch(() => {});
  }, []);

  // Pasting an image anywhere inside the chat window attaches it, like the
  // ✚ button. Text pastes are left to the input.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target;
      if (!(target instanceof Element) || !target.closest('.chat-drawer')) return;
      const files = pastedImages(e);
      if (!files.length) return;
      e.preventDefault();
      void attachFiles(files);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  });

  // Dragging image files over the chat window highlights it; dropping
  // attaches them, same pipeline as ✚ and paste. Only real file drags are
  // handled (in-app image drags carry no Files and are left alone).
  useEffect(() => {
    const inDrawer = (t: EventTarget | null) =>
      t instanceof Element && Boolean(t.closest('.chat-drawer'));
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const onDragOver = (e: DragEvent) => {
      if (!inDrawer(e.target) || !hasFiles(e)) return;
      e.preventDefault(); // allow the drop
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      setDragOver(true);
    };
    const onDragLeave = (e: DragEvent) => {
      // Keep the highlight while moving between children of the drawer;
      // clear only when the drag truly leaves it (relatedTarget null = window).
      const related = e.relatedTarget;
      if (!(related instanceof Element) || !related.closest('.chat-drawer')) setDragOver(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!inDrawer(e.target) || !hasFiles(e)) return;
      e.preventDefault();
      setDragOver(false);
      void attachFiles(e.dataTransfer?.files ?? null);
    };
    document.addEventListener('dragover', onDragOver);
    document.addEventListener('dragleave', onDragLeave);
    document.addEventListener('drop', onDrop);
    return () => {
      document.removeEventListener('dragover', onDragOver);
      document.removeEventListener('dragleave', onDragLeave);
      document.removeEventListener('drop', onDrop);
    };
  });

  /** Upsert the current chat on the server (text only — attachments are not stored). */
  function persist(msgs: AssistantMessage[]) {
    const title = (msgs.find((m) => m.role === 'user')?.content ?? 'Conversation').slice(0, 60);
    api
      .saveConversation({ id: convIdRef.current ?? undefined, title, messages: msgs })
      .then(({ conversation }) => {
        convIdRef.current = conversation.id;
        setConversations((list) => [conversation, ...list.filter((c) => c.id !== conversation.id)]);
      })
      .catch(() => {});
  }

  function systemPrompt(): string {
    const varNames = extractVariables(template);
    const mentions = extractMentions(template);
    const lines = [
      'You are the prompt designer inside Muso, a local image-generation studio. Your job is to guide the user toward an excellent image prompt — ask about subject, composition, lighting, style, camera terms, materials and mood when things are vague, and propose concrete rewrites when asked.',
      'Images are generated with Nano Banana models through OpenRouter, which respond well to specific visual language.',
      'The user can attach images to their messages. When images are attached, ground everything in what they actually show; if asked for a prompt based on an image, write one that would recreate it — subject, style, lighting, composition and mood — inside a `prompt` block.',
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
      'When you propose a concrete rewritten prompt, wrap the final prompt in a fenced code block labeled `prompt` so it can be applied with one tap. Keep explanations outside the block brief. When offering multiple variations, open each with a short bold one-line label saying what makes it different, directly above its block.'
    );
    lines.push(
      'Write every prompt as 2–4 short paragraphs separated by blank lines, grouped by purpose — for example: subject and scene; then lighting, color and mood; then composition, camera and style. Never break lines mid-sentence; the blank line between paragraphs is the only break a prompt should contain.'
    );
    return lines.join('\n');
  }

  function addAttachments(urls: string[]) {
    setAttachments((prev) => {
      const room = MAX_ATTACHMENTS - prev.length;
      if (room <= 0) {
        notify(`Up to ${MAX_ATTACHMENTS} images per message`, 'error');
        return prev;
      }
      if (urls.length > room) notify(`Only ${room} more image${room === 1 ? '' : 's'} fit`, 'error');
      return [...prev, ...urls.slice(0, room)];
    });
  }

  /** Attach files picked in the file dialog or pasted — downscaled so
      requests stay small. */
  async function attachFiles(list: FileList | File[] | null) {
    if (!list?.length) return;
    setMenuOpen(false);
    const all = Array.from(list);
    const isImage = all.filter((f) => f.type.startsWith('image/'));
    if (isImage.length !== all.length) notify('Only image files can be attached', 'error');
    const room = MAX_ATTACHMENTS - attachments.length;
    if (isImage.length > room) notify(`Up to ${MAX_ATTACHMENTS} images per message`, 'error');
    const urls: string[] = [];
    for (const file of isImage.slice(0, Math.max(0, room))) {
      try {
        urls.push(await shrinkFileToDataUrl(file, 768));
      } catch {
        notify(`Could not read ${file.name}`, 'error');
      }
    }
    if (urls.length) addAttachments(urls);
  }

  /** Attach a picked server URL (thumb-sourced) by fetching + downscaling it. */
  async function attachFromUrl(url: string, name = 'image') {
    if (attachments.length >= MAX_ATTACHMENTS) {
      notify(`Up to ${MAX_ATTACHMENTS} images per message`, 'error');
      return;
    }
    try {
      const dataUrl = await shrinkToDataUrl(url, 768);
      addAttachments([dataUrl]);
    } catch (e) {
      notify(`Could not attach “${name}” — ${(e as Error).message}`, 'error');
    }
  }

  async function send(text?: string) {
    const typed = (text ?? input).trim();
    if (busy || (!typed && !attachments.length)) return;
    const content =
      typed ||
      `Write an image-generation prompt for the attached ${attachments.length > 1 ? 'images' : 'image'} — describe its subject, style, lighting, composition and mood.`;
    const nextMessages: AssistantMessage[] = [
      ...messages,
      attachments.length ? { role: 'user', content, images: attachments } : { role: 'user', content },
    ];
    setMessages(nextMessages);
    if (text === undefined) setInput('');
    setAttachments([]);
    setBusy(true);
    try {
      const res = await api.assist({ system: systemPrompt(), messages: nextMessages });
      const reply: AssistantMessage = { role: 'assistant', content: res.text };
      setMessages((m) => [...m, reply]);
      persist([...nextMessages, reply]);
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
      <div className="designer-toolbar">
        <button
          type="button"
          className="btn btn-small btn-ghost"
          onClick={() => {
            convIdRef.current = null;
            setMessages([]);
            setAttachments([]);
            setHistoryOpen(false);
          }}
          title="Start a fresh conversation (this one stays in History)"
        >
          ✎ New chat
        </button>
        <span className="designer-toolbar-spacer" />
        <button
          type="button"
          className="btn btn-small btn-ghost"
          onClick={() => setHistoryOpen((o) => !o)}
          aria-expanded={historyOpen}
          title="Previous conversations"
        >
          History{conversations.length > 0 ? ` (${conversations.length})` : ''}
        </button>
      </div>

      {historyOpen && (
        <div className="designer-history">
          {conversations.length === 0 && <p className="note">No saved conversations yet.</p>}
          {conversations.map((c) => (
            <div className={`designer-history-item ${c.id === convIdRef.current ? 'active' : ''}`} key={c.id}>
              <button
                type="button"
                className="designer-history-open"
                title={`Open “${c.title}”`}
                onClick={() => {
                  setMessages(c.messages);
                  convIdRef.current = c.id;
                  setHistoryOpen(false);
                }}
              >
                <span className="designer-history-title">{c.title}</span>
                <span className="designer-history-when">
                  {c.updatedAt ? timeAgo(c.updatedAt) : ''} · {c.messages.length} message{c.messages.length === 1 ? '' : 's'}
                </span>
              </button>
              <button
                type="button"
                className="designer-history-del"
                aria-label={`Delete conversation “${c.title}”`}
                title="Delete this conversation"
                onClick={() => {
                  void api
                    .deleteConversation(c.id)
                    .then(() => setConversations((list) => list.filter((x) => x.id !== c.id)))
                    .catch(() => {});
                  if (convIdRef.current === c.id) convIdRef.current = null;
                }}
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      )}

      <div className={`chat-log ${dragOver ? 'drop-over' : ''}`} ref={logRef}>
        {dragOver && (
          <div className="chat-drop-hint" aria-hidden="true">
            ⬇ Drop image files to attach
          </div>
        )}
        {messages.length === 0 && (
          <p className="note designer-empty">
            Chat with the designer — describe what you’re after, attach an image (✚, ▣, drag & drop or just paste it)
            and ask for a prompt, or start with a suggestion below.
          </p>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`bubble ${m.role}`}>
            {!!m.images?.length && (
              <div className="bubble-images">
                {m.images.map((src, j) => (
                  <img key={j} src={src} alt="" />
                ))}
              </div>
            )}
            {m.role === 'assistant' ? (
              promptSegments(m.content).map((seg, j) => {
                if (seg.block === undefined) return <div className="md" key={j}>{renderMarkdown(seg.text)}</div>;
                // Display and Apply both use the model's paragraph structure,
                // only whitespace-normalized — nothing is moved between lines.
                const tidy = tidyPrompt(seg.block);
                return (
                  <div className="prompt-block" key={j}>
                    <pre>{tidy}</pre>
                    <div className="row">
                      <button className="btn btn-small btn-primary" onClick={() => onGenerate(tidy)}>
                        ⚡ Generate
                      </button>
                      <button
                        className="btn btn-small"
                        onClick={() => onUsePrompt(template.trim() ? `${template.trim()}\n\n${tidy}` : tidy)}
                      >
                        Append
                      </button>
                    </div>
                  </div>
                );
              })
            ) : (
              m.content
            )}
          </div>
        ))}
        {busy && <div className="bubble assistant muted">Designing…</div>}
      </div>

      {attachments.length > 0 && (
        <div className="designer-quick">
          <button type="button" className="btn btn-small" disabled={busy} onClick={() => send()}>
            ✦ Prompt from image
          </button>
        </div>
      )}

      {hasPrompt && (
        <div className="designer-quick">
          <button
            type="button"
            className="btn btn-small"
            disabled={busy}
            onClick={() =>
              send(
                `Please improve this image-generation prompt — make it more vivid and specific while keeping its meaning. Structure the result as 2–4 short paragraphs separated by blank lines (subject/scene, lighting/mood, composition/style). Keep any {{variables}} and @image mentions exactly as they are:\n\n${template}`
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
                `Suggest three distinct creative variations of this prompt, each a meaningfully different take (lighting, palette, style, composition or mood — whatever fits best). Open each variation with a short one-line description in bold naming what makes it different, on its own line above the block, then give the full prompt in its own \`\`\`prompt block, written as 2–4 short paragraphs separated by blank lines. Keep any {{variables}} and @image mentions exactly as they are:\n\n${template}`
              )
            }
          >
            ✦ Variations
          </button>
        </div>
      )}

      {attachments.length > 0 && (
        <div className="designer-attachments">
          {attachments.map((src, i) => (
            <div className="designer-attachment" key={`${i}-${src.length}`}>
              <img src={src} alt="" />
              <button
                aria-label="Remove attachment"
                title="Remove"
                onClick={() => setAttachments((a) => a.filter((_, j) => j !== i))}
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="designer-ask">
        <button
          type="button"
          className="designer-attach"
          onClick={() => fileRef.current?.click()}
          disabled={busy}
          title="Attach an image from this device"
          aria-label="Attach an image from this device"
        >
          ✚
        </button>
        {images.length > 0 && (
          <button
            type="button"
            className="designer-attach"
            onClick={() => setMenuOpen((o) => !o)}
            disabled={busy}
            title="Attach one of your reference images"
            aria-label="Attach a reference image"
            aria-expanded={menuOpen}
          >
            ▣
          </button>
        )}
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
            attachments.length
              ? 'Ask about the attached image…'
              : messages.length > 0
                ? 'Reply to the designer…'
                : hasPrompt
                  ? 'Ask for an improvement — e.g. “more cinematic, golden hour”'
                  : 'Write a prompt first, then chat with the designer'
          }
          aria-label="Chat with the prompt designer"
          spellCheck={false}
        />
        <button className="btn btn-primary" onClick={() => send()} disabled={busy || (!input.trim() && !attachments.length)}>
          {busy ? '…' : 'Send'}
        </button>

        {/* The menu lives inside .designer-ask so its absolute positioning
            anchors to the ask row (the drawer clips anything above it). */}
        {menuOpen && images.length > 0 && (
          <>
            <div className="designer-menu-backdrop" onClick={() => setMenuOpen(false)} />
            <div className="designer-menu" role="menu" aria-label="Attach a reference image">
              <div className="designer-menu-label">Reference images</div>
              <div className="designer-menu-refs">
                {images.map((img) => (
                  <button
                    type="button"
                    role="menuitem"
                    key={img.id}
                    title={`Attach @${img.token} — ${img.name}`}
                    onClick={() =>
                      void attachFromUrl(img.persisted ? thumbUrl(img.url, 'references') : img.url, img.name)
                    }
                  >
                    <img src={thumbUrl(img.url, 'references')} alt="" loading="lazy" decoding="async" />
                    <span>@{img.token}</span>
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          void attachFiles(e.target.files);
          e.target.value = '';
        }}
      />
    </>
  );
}