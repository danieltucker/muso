// The design assistant's conversation, lifted to app level so the docked
// card (prompt tab) and the floating window (any tab) share ONE chat — and
// it survives tab switches, generation jumps and window toggles. Conversations
// persist server-side (text only); the active one lives here.

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { shrinkFileToDataUrl, shrinkToDataUrl } from './image';
import { extractMentions, extractVariables } from '../template';
import type { AssistantMessage, DesignerConversation, Notify } from '../types';

export const MAX_ATTACHMENTS = 4;

export interface DesignerChatApi {
  /** the prompt the assistant is working from */
  template: string;
  messages: AssistantMessage[];
  input: string;
  setInput: (v: string) => void;
  busy: boolean;
  attachments: string[];
  conversations: DesignerConversation[];
  historyOpen: boolean;
  setHistoryOpen: (open: boolean) => void;
  /** id of the conversation currently open (null = fresh chat) */
  currentId: string | null;
  send: (text?: string) => void;
  newChat: () => void;
  openConversation: (c: DesignerConversation) => void;
  deleteConversation: (id: string) => void;
  /** attach picked/pasted/dropped files (downscaled) */
  attachFiles: (list: FileList | File[] | null) => Promise<void>;
  /** attach a server URL (reference thumb or full image) */
  attachFromUrl: (url: string, name?: string) => Promise<void>;
  removeAttachment: (i: number) => void;
  /** apply a designed prompt: 'replace' swaps the editor, 'append' adds it */
  applyPrompt: (prompt: string, mode: 'replace' | 'append') => void;
  /** the primary action: apply + generate */
  generate: (prompt: string) => void;
}

interface Options {
  template: string;
  setTemplate: (t: string) => void;
  notify: Notify;
  /** the ⚡ Generate wiring (apply + run), provided by the app */
  onGenerate: (prompt: string) => void;
  /** after applying from the floating window: jump to the prompt tab, etc. */
  onApplied?: () => void;
}

export function useDesignerChat({ template, setTemplate, notify, onGenerate, onApplied }: Options): DesignerChatApi {
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [attachments, setAttachments] = useState<string[]>([]);
  const [conversations, setConversations] = useState<DesignerConversation[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const convIdRef = useRef<string | null>(null);
  const [currentId, setCurrentId] = useState<string | null>(null);

  // Load the saved conversation list once.
  useEffect(() => {
    api
      .listConversations()
      .then(({ conversations: list }) => setConversations(list))
      .catch(() => {});
  }, []);

  /** Upsert the current chat on the server (text only — attachments are not stored). */
  const persist = useCallback((msgs: AssistantMessage[]) => {
    const title = (msgs.find((m) => m.role === 'user')?.content ?? 'Conversation').slice(0, 60);
    api
      .saveConversation({ id: convIdRef.current ?? undefined, title, messages: msgs })
      .then(({ conversation }) => {
        convIdRef.current = conversation.id;
        setCurrentId(conversation.id);
        setConversations((list) => [conversation, ...list.filter((c) => c.id !== conversation.id)]);
      })
      .catch(() => {});
  }, []);

  const systemPrompt = useCallback(() => {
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
  }, [template]);

  const send = useCallback(
    (text?: string) => {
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
      api
        .assist({ system: systemPrompt(), messages: nextMessages })
        .then((res) => {
          const reply: AssistantMessage = { role: 'assistant', content: res.text };
          setMessages((m) => [...m, reply]);
          persist([...nextMessages, reply]);
        })
        .catch((e) => {
          const message = (e as Error).message;
          setMessages((m) => [...m, { role: 'assistant', content: `⚠️ ${message}` }]);
          notify(message, 'error');
        })
        .finally(() => setBusy(false));
    },
    [input, busy, attachments, messages, systemPrompt, persist, notify]
  );

  const newChat = useCallback(() => {
    convIdRef.current = null;
    setCurrentId(null);
    setMessages([]);
    setAttachments([]);
    setHistoryOpen(false);
  }, []);

  const openConversation = useCallback((c: DesignerConversation) => {
    setMessages(c.messages);
    convIdRef.current = c.id;
    setCurrentId(c.id);
    setHistoryOpen(false);
  }, []);

  const deleteConversation = useCallback(
    (id: string) => {
      api
        .deleteConversation(id)
        .then(() => setConversations((list) => list.filter((x) => x.id !== id)))
        .catch(() => {});
      if (convIdRef.current === id) {
        convIdRef.current = null;
        setCurrentId(null);
      }
    },
    []
  );

  const addAttachmentUrls = useCallback(
    (urls: string[]) => {
      setAttachments((prev) => {
        const room = MAX_ATTACHMENTS - prev.length;
        if (room <= 0) {
          notify(`Up to ${MAX_ATTACHMENTS} images per message`, 'error');
          return prev;
        }
        if (urls.length > room) notify(`Only ${room} more image${room === 1 ? '' : 's'} fit`, 'error');
        return [...prev, ...urls.slice(0, room)];
      });
    },
    [notify]
  );

  const attachFiles = useCallback(
    async (list: FileList | File[] | null) => {
      if (!list?.length) return;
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
      if (urls.length) addAttachmentUrls(urls);
    },
    [attachments.length, notify, addAttachmentUrls]
  );

  const attachFromUrl = useCallback(
    async (url: string, name = 'image') => {
      if (attachments.length >= MAX_ATTACHMENTS) {
        notify(`Up to ${MAX_ATTACHMENTS} images per message`, 'error');
        return;
      }
      try {
        const dataUrl = await shrinkToDataUrl(url, 768);
        addAttachmentUrls([dataUrl]);
      } catch (e) {
        notify(`Could not attach “${name}” — ${(e as Error).message}`, 'error');
      }
    },
    [attachments.length, notify, addAttachmentUrls]
  );

  const removeAttachment = useCallback((i: number) => {
    setAttachments((a) => a.filter((_, j) => j !== i));
  }, []);

  const applyPrompt = useCallback(
    (prompt: string, mode: 'replace' | 'append') => {
      setTemplate(mode === 'append' && template.trim() ? `${template.trim()}\n\n${prompt}` : prompt);
      notify(mode === 'append' ? 'Appended to your prompt' : 'Designer prompt applied');
      onApplied?.();
    },
    [template, setTemplate, notify, onApplied]
  );

  return {
    template,
    messages,
    input,
    setInput,
    busy,
    attachments,
    conversations,
    historyOpen,
    setHistoryOpen,
    currentId,
    send,
    newChat,
    openConversation,
    deleteConversation,
    attachFiles,
    attachFromUrl,
    removeAttachment,
    applyPrompt,
    generate: onGenerate,
  };
}
