import { type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { pastedImages } from '../lib/image';
import { renderMarkdown } from '../lib/md';
import { timeAgo } from '../lib/recents';
import { thumbUrl } from '../lib/thumb';
import { MAX_ATTACHMENTS, type DesignerChatApi } from '../lib/useDesignerChat';
import ImageViewer from './ImageViewer';
import type { DesignerConversation, ReferenceMeta } from '../types';

interface Props {
  /** the shared conversation */
  chat: DesignerChatApi;
  /** server reference images for the ▣ attach menu */
  references: ReferenceMeta[];
  /** the floating window's ⋯ menu owns New chat / History — hide the toolbar row */
  hideToolbar?: boolean;
  /** output settings sheet, rendered between the log and the quick actions */
  settingsSlot?: ReactNode;
}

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
    prompt), and using it keeps that structure exactly. */
function tidyPrompt(block: string): string {
  return block
    .split('\n')
    .map((l) => l.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** One-line preview of a conversation for the history list. */
function conversationPreview(c: DesignerConversation): string {
  const first = c.messages.find((m) => m.role === 'user') ?? c.messages[0];
  return (first?.content ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

export default function PromptDesigner({ chat, references, hideToolbar, settingsSlot }: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [histQuery, setHistQuery] = useState('');
  // Full-size view of a bubble image (generated result or attachment),
  // portaled to <body> so it escapes the chat window's stacking context.
  const [viewer, setViewer] = useState<{ url: string; name: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);

  // Keep the newest message in view inside the chat log.
  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [chat.messages, chat.busy, chat.generating, chat.attachments]);

  // The message box grows with what you type (up to a cap) so long prompts
  // stay readable; Enter still sends, Shift+Enter adds a line.
  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    const max = 168;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, max)}px`;
    ta.style.overflowY = ta.scrollHeight > max ? 'auto' : 'hidden';
  }, [chat.input]);

  // Pasting an image anywhere inside the open chat window attaches it, like
  // the ✚ button. Text pastes are left to the composer.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target;
      if (!(target instanceof Element) || !target.closest('.chat-pop:not(.chat-pop-hidden)')) return;
      const files = pastedImages(e);
      if (!files.length) return;
      e.preventDefault();
      void chat.attachFiles(files);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [chat]);

  // Dragging image files over the chat window highlights it; dropping
  // attaches them, same pipeline as ✚ and paste. Only real file drags are
  // handled (in-app image drags carry no Files and are left alone).
  useEffect(() => {
    const inChat = (t: EventTarget | null) =>
      t instanceof Element && Boolean(t.closest('.chat-pop:not(.chat-pop-hidden)'));
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const onDragOver = (e: DragEvent) => {
      if (!inChat(e.target) || !hasFiles(e)) return;
      e.preventDefault(); // allow the drop
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      setDragOver(true);
    };
    const onDragLeave = (e: DragEvent) => {
      const related = e.relatedTarget;
      if (!(related instanceof Element) || !inChat(related)) setDragOver(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!inChat(e.target) || !hasFiles(e)) return;
      e.preventDefault();
      setDragOver(false);
      void chat.attachFiles(e.dataTransfer?.files ?? null);
    };
    document.addEventListener('dragover', onDragOver);
    document.addEventListener('dragleave', onDragLeave);
    document.addEventListener('drop', onDrop);
    return () => {
      document.removeEventListener('dragover', onDragOver);
      document.removeEventListener('dragleave', onDragLeave);
      document.removeEventListener('drop', onDrop);
    };
  }, [chat]);

  const hasText = Boolean(chat.input.trim());
  const q = histQuery.trim().toLowerCase();
  const visibleConversations = q
    ? chat.conversations.filter(
        (c) => c.title.toLowerCase().includes(q) || c.messages.some((m) => m.content.toLowerCase().includes(q))
      )
    : chat.conversations;

  return (
    <>
      {!hideToolbar && (
        <div className="designer-toolbar">
          <button type="button" className="btn btn-small btn-ghost" onClick={chat.newChat} title="Start a fresh conversation (this one stays in History)">
            ✎ New chat
          </button>
          <span className="designer-toolbar-spacer" />
          <button
            type="button"
            className="btn btn-small btn-ghost"
            onClick={() => chat.setHistoryOpen(!chat.historyOpen)}
            aria-expanded={chat.historyOpen}
            title="Previous conversations"
          >
            History{chat.conversations.length > 0 ? ` (${chat.conversations.length})` : ''}
          </button>
        </div>
      )}

      {chat.historyOpen && (
        <div className="designer-history">
          {chat.conversations.length > 1 && (
            <input
              type="text"
              className="designer-history-search"
              value={histQuery}
              onChange={(e) => setHistQuery(e.target.value)}
              placeholder="Search conversations…"
              aria-label="Search conversations"
            />
          )}
          {chat.conversations.length === 0 && <p className="note">No saved conversations yet.</p>}
          {chat.conversations.length > 0 && visibleConversations.length === 0 && (
            <p className="note">Nothing matches “{histQuery.trim()}”.</p>
          )}
          {visibleConversations.map((c) => (
            <div className={`designer-history-item ${c.id === chat.currentId ? 'active' : ''}`} key={c.id}>
              <button
                type="button"
                className="designer-history-open"
                title={`Open “${c.title}”`}
                onClick={() => chat.openConversation(c)}
              >
                <span className="designer-history-title">{c.title}</span>
                <span className="designer-history-preview">{conversationPreview(c)}</span>
                <span className="designer-history-when">
                  {c.updatedAt ? timeAgo(c.updatedAt) : ''}
                  {c.updatedAt ? ' · ' : ''}
                  {c.messages.length} message{c.messages.length === 1 ? '' : 's'}
                </span>
              </button>
              <button
                type="button"
                className="designer-history-del"
                aria-label={`Delete conversation “${c.title}”`}
                title="Delete this conversation"
                onClick={() => chat.deleteConversation(c.id)}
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
        {chat.messages.length === 0 && (
          <p className="note designer-empty">
            Describe what you want to see — then hit <b>Generate</b> to make it, or <b>Send</b> to chat it out
            with the assistant. Attach images (✚, ▣, drag & drop, or paste) to guide either.
          </p>
        )}
        {chat.messages.map((m, i) => (
          <div key={i} className={`bubble ${m.role}`}>
            {!!m.images?.length && (
              <div className="bubble-images">
                {m.images.map((src, j) => (
                  <button
                    key={j}
                    type="button"
                    className="bubble-img"
                    title="View full size"
                    aria-label="View full-size image"
                    onClick={() => setViewer({ url: src, name: m.role === 'assistant' ? 'Generated image' : 'Attached image' })}
                  >
                    {/* The tiny tier paints the 64px preview; the full bytes
                        wait for the modal. Data URLs (attachments) pass through. */}
                    <img src={thumbUrl(src, 'generated', 'tiny')} alt="" loading="lazy" decoding="async" />
                  </button>
                ))}
              </div>
            )}
            {m.role === 'assistant' ? (
              promptSegments(m.content).map((seg, j) => {
                if (seg.block === undefined) return <div className="md" key={j}>{renderMarkdown(seg.text)}</div>;
                const tidy = tidyPrompt(seg.block);
                return (
                  <div className="prompt-block" key={j}>
                    <pre>{tidy}</pre>
                    <div className="row">
                      <button
                        className="btn btn-small btn-primary"
                        title="Generate this prompt right away"
                        onClick={() => chat.generate(tidy)}
                      >
                        Generate
                      </button>
                      <button className="btn btn-small" title="Put it in the message box" onClick={() => chat.useBlock(tidy)}>
                        Use
                      </button>
                      <button className="btn btn-small" title="Add it to what you've typed" onClick={() => chat.addBlock(tidy)}>
                        Add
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
        {(chat.busy || chat.generating) && (
          <div className="bubble assistant muted">{chat.generating ? 'Generating…' : 'Designing…'}</div>
        )}
      </div>

      {settingsSlot}

      {chat.attachments.length > 0 && (
        <>
          <div className="designer-quick">
            <button type="button" className="btn btn-small" disabled={chat.busy} onClick={() => chat.send()}>
              ✦ Prompt from image
            </button>
          </div>
          <div className="designer-attachments">
            {chat.attachments.map((src, i) => (
              <div className="designer-attachment" key={`${i}-${src.length}`}>
                <img src={src} alt="" />
                <button aria-label="Remove attachment" title="Remove" onClick={() => chat.removeAttachment(i)}>
                  ✕
                </button>
              </div>
            ))}
          </div>
        </>
      )}

      {/* The action row: refine the typed prompt, or generate from it directly.
          Generate lights up once there's something typed. */}
      <div className="designer-quick designer-actions">
        <button
          type="button"
          className="btn btn-small"
          disabled={!hasText || chat.busy}
          title={hasText ? 'Refine the typed prompt' : 'Type a prompt first'}
          onClick={() =>
            chat.send(
              `Please improve this image-generation prompt — make it more vivid and specific while keeping its meaning. Structure the result as 2–4 short paragraphs separated by blank lines (subject/scene, lighting/mood, composition/style):\n\n${chat.input}`
            )
          }
        >
          ✦ Improve
        </button>
        <button
          type="button"
          className="btn btn-small"
          disabled={!hasText || chat.busy}
          title={hasText ? 'Three distinct takes on the typed prompt' : 'Type a prompt first'}
          onClick={() =>
            chat.send(
              `Suggest three distinct creative variations of this prompt, each a meaningfully different take (lighting, palette, style, composition or mood — whatever fits best). Open each variation with a short one-line description in bold naming what makes it different, on its own line above the block, then give the full prompt in its own \`\`\`prompt block, written as 2–4 short paragraphs separated by blank lines:\n\n${chat.input}`
            )
          }
        >
          ✦ Variations
        </button>
        <button
          type="button"
          className="btn btn-small btn-primary"
          disabled={!hasText || chat.generating || !chat.paramsReady}
          title={
            !hasText
              ? 'Type a prompt first'
              : chat.generating
                ? 'Generating…'
                : !chat.paramsReady
                  ? 'Settings are still loading…'
                  : 'Generate an image from the typed prompt'
          }
          onClick={() => chat.generate()}
        >
          {chat.generating ? 'Generating…' : 'Generate'}
        </button>
      </div>

      <div className="designer-ask">
        <button
          type="button"
          className="designer-attach"
          onClick={() => fileRef.current?.click()}
          disabled={chat.busy}
          title="Attach an image from this device"
          aria-label="Attach an image from this device"
        >
          ✚
        </button>
        {references.length > 0 && (
          <button
            type="button"
            className="designer-attach"
            onClick={() => setMenuOpen((o) => !o)}
            disabled={chat.busy}
            title="Attach one of your reference images"
            aria-label="Attach a reference image"
            aria-expanded={menuOpen}
          >
            ▣
          </button>
        )}
        <textarea
          ref={taRef}
          rows={1}
          value={chat.input}
          onChange={(e) => chat.setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              chat.send();
            }
          }}
          placeholder={
            chat.attachments.length
              ? 'Ask about the attached image…'
              : chat.messages.length > 0
                ? 'Reply — or Generate what you typed…'
                : 'Describe your image — or ask the assistant…'
          }
          aria-label="Chat with the prompt designer"
          spellCheck={false}
        />
        <button
          className="btn btn-primary"
          onClick={() => chat.send()}
          disabled={chat.busy || (!chat.input.trim() && !chat.attachments.length)}
        >
          {chat.busy ? '…' : 'Send'}
        </button>

        {menuOpen && references.length > 0 && (
          <>
            <div className="designer-menu-backdrop" onClick={() => setMenuOpen(false)} />
            <div className="designer-menu" role="menu" aria-label="Attach a reference image">
              <div className="designer-menu-label">Reference images</div>
              <div className="designer-menu-refs">
                {references.map((ref) => (
                  <button
                    type="button"
                    role="menuitem"
                    key={ref.id}
                    title={`Attach @${ref.token} — ${ref.name}`}
                    onClick={() => {
                      setMenuOpen(false);
                      void chat.attachFromUrl(thumbUrl(ref.url, 'references'), ref.name);
                    }}
                  >
                    <img src={thumbUrl(ref.url, 'references')} alt="" loading="lazy" decoding="async" />
                    <span>@{ref.token}</span>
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
          setMenuOpen(false);
          void chat.attachFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {viewer && createPortal(<ImageViewer image={viewer} onClose={() => setViewer(null)} />, document.body)}
    </>
  );
}

export { MAX_ATTACHMENTS };
