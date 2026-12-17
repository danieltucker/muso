import { useEffect, useRef, useState } from 'react';
import { pastedImages } from '../lib/image';
import { renderMarkdown } from '../lib/md';
import { timeAgo } from '../lib/recents';
import { thumbUrl } from '../lib/thumb';
import { MAX_ATTACHMENTS, type DesignerChatApi } from '../lib/useDesignerChat';
import type { DesignerConversation, SourceImage } from '../types';

interface Props {
  /** the shared conversation (docked card and floating window are the same chat) */
  chat: DesignerChatApi;
  /** reference images the user can attach to the conversation */
  images: SourceImage[];
  /** the floating window's ⋯ menu owns New chat / History — hide the toolbar row */
  hideToolbar?: boolean;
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

/** One-line preview of a conversation for the history list. */
function conversationPreview(c: DesignerConversation): string {
  const first = c.messages.find((m) => m.role === 'user') ?? c.messages[0];
  return (first?.content ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

export default function PromptDesigner({ chat, images, hideToolbar }: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [histQuery, setHistQuery] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const logRef = useRef<HTMLDivElement>(null);

  // Keep the newest message in view inside the chat log.
  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [chat.messages, chat.busy, chat.attachments]);

  // Pasting an image anywhere inside the assistant attaches it, like the ✚
  // button. Text pastes are left to the input.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target;
      if (!(target instanceof Element) || !target.closest('.assistant, .chat-pop')) return;
      const files = pastedImages(e);
      if (!files.length) return;
      e.preventDefault();
      void chat.attachFiles(files);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [chat]);

  // Dragging image files over the assistant highlights it; dropping attaches
  // them, same pipeline as ✚ and paste. Only real file drags are handled
  // (in-app image drags carry no Files and are left alone).
  useEffect(() => {
    const inAssistant = (t: EventTarget | null) =>
      t instanceof Element && Boolean(t.closest('.assistant, .chat-pop'));
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const onDragOver = (e: DragEvent) => {
      if (!inAssistant(e.target) || !hasFiles(e)) return;
      e.preventDefault(); // allow the drop
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      setDragOver(true);
    };
    const onDragLeave = (e: DragEvent) => {
      // Keep the highlight while moving between children; clear only when the
      // drag truly leaves it (relatedTarget null = window).
      const related = e.relatedTarget;
      if (!(related instanceof Element) || !inAssistant(related)) setDragOver(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!inAssistant(e.target) || !hasFiles(e)) return;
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

  const hasPrompt = Boolean(chat.template.trim());
  const q = histQuery.trim().toLowerCase();
  const visibleConversations = q
    ? chat.conversations.filter(
        (c) =>
          c.title.toLowerCase().includes(q) ||
          c.messages.some((m) => m.content.toLowerCase().includes(q))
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
            Think out loud — describe what you’re after, or tap ✦ Improve / ✦ Variations to refine the prompt
            above. Attach an image (✚, ▣, drag & drop, or just paste it) and ask for a prompt.
          </p>
        )}
        {chat.messages.map((m, i) => (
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
                // Display and apply both use the model's paragraph structure,
                // only whitespace-normalized — nothing is moved between lines.
                const tidy = tidyPrompt(seg.block);
                return (
                  <div className="prompt-block" key={j}>
                    <pre>{tidy}</pre>
                    <div className="row">
                      <button className="btn btn-small btn-primary" onClick={() => chat.generate(tidy)}>
                        ⚡ Generate
                      </button>
                      {hasPrompt ? (
                        <>
                          <button
                            className="btn btn-small"
                            title="Swap the editor for this prompt"
                            onClick={() => chat.applyPrompt(tidy, 'replace')}
                          >
                            Replace
                          </button>
                          <button className="btn btn-small" onClick={() => chat.applyPrompt(tidy, 'append')}>
                            Append
                          </button>
                        </>
                      ) : (
                        <button className="btn btn-small" onClick={() => chat.applyPrompt(tidy, 'replace')}>
                          Apply
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            ) : (
              m.content
            )}
          </div>
        ))}
        {chat.busy && <div className="bubble assistant muted">Designing…</div>}
      </div>

      {chat.attachments.length > 0 && (
        <div className="designer-quick">
          <button type="button" className="btn btn-small" disabled={chat.busy} onClick={() => chat.send()}>
            ✦ Prompt from image
          </button>
        </div>
      )}

      {hasPrompt && (
        <div className="designer-quick">
          <button
            type="button"
            className="btn btn-small"
            disabled={chat.busy}
            onClick={() =>
              chat.send(
                `Please improve this image-generation prompt — make it more vivid and specific while keeping its meaning. Structure the result as 2–4 short paragraphs separated by blank lines (subject/scene, lighting/mood, composition/style). Keep any {{variables}} and @image mentions exactly as they are:\n\n${chat.template}`
              )
            }
          >
            ✦ Improve
          </button>
          <button
            type="button"
            className="btn btn-small"
            disabled={chat.busy}
            onClick={() =>
              chat.send(
                `Suggest three distinct creative variations of this prompt, each a meaningfully different take (lighting, palette, style, composition or mood — whatever fits best). Open each variation with a short one-line description in bold naming what makes it different, on its own line above the block, then give the full prompt in its own \`\`\`prompt block, written as 2–4 short paragraphs separated by blank lines. Keep any {{variables}} and @image mentions exactly as they are:\n\n${chat.template}`
              )
            }
          >
            ✦ Variations
          </button>
        </div>
      )}

      {chat.attachments.length > 0 && (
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
      )}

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
        {images.length > 0 && (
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
        <input
          type="text"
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
                ? 'Reply to the designer…'
                : hasPrompt
                  ? 'Ask for an improvement — e.g. “more cinematic, golden hour”'
                  : 'Write a prompt first, then chat with the designer'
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

        {/* The menu lives inside .designer-ask so its absolute positioning
            anchors to the ask row. */}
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
                    onClick={() => {
                      setMenuOpen(false);
                      void chat.attachFromUrl(img.persisted ? thumbUrl(img.url, 'references') : img.url, img.name);
                    }}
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
          setMenuOpen(false);
          void chat.attachFiles(e.target.files);
          e.target.value = '';
        }}
      />
    </>
  );
}

export { MAX_ATTACHMENTS };
