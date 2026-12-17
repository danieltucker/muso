// The design assistant's conversation and generation flow, at app level.
// Chat-first: the message box is the working prompt — ⚡ Generate turns it
// (plus any attached images and the output settings) into an image, Send
// talks to the assistant. Generations are logged into the conversation, so
// recent prompts live on as part of the history.

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { shrinkFileToDataUrl, shrinkToDataUrl } from './image';
import type { AssistantMessage, DesignerConversation, GenParams, Notify } from '../types';

export const MAX_ATTACHMENTS = 4;

export interface DesignerChatApi {
  messages: AssistantMessage[];
  input: string;
  setInput: (v: string) => void;
  busy: boolean;
  generating: boolean;
  /** output settings are ready (loaded) — Generate needs them */
  paramsReady: boolean;
  attachments: string[];
  conversations: DesignerConversation[];
  historyOpen: boolean;
  setHistoryOpen: (open: boolean) => void;
  /** id of the conversation currently open (null = fresh chat) */
  currentId: string | null;
  send: (text?: string) => void;
  /** ⚡ Generate: turn the typed prompt (or a suggestion block) into an image */
  generate: (text?: string) => void;
  newChat: () => void;
  openConversation: (c: DesignerConversation) => void;
  deleteConversation: (id: string) => void;
  /** attach picked/pasted/dropped files (downscaled) */
  attachFiles: (list: FileList | File[] | null) => Promise<void>;
  /** attach a server URL (reference thumb or full image) */
  attachFromUrl: (url: string, name?: string) => Promise<void>;
  removeAttachment: (i: number) => void;
  /** put a suggested prompt into the message box (replace / append) */
  useBlock: (prompt: string) => void;
  addBlock: (prompt: string) => void;
}

interface Options {
  notify: Notify;
  params: GenParams | null;
  /** run the generation; resolves with the stored image URL for the chat bubble */
  generate: (prompt: string, images: { mime: string; data: string }[]) => Promise<string>;
}

/** Split a data URL into the { mime, data } pair the generate API expects. */
function splitDataUrl(dataUrl: string): { mime: string; data: string } | null {
  const comma = dataUrl.indexOf(',');
  if (comma === -1) return null;
  const mime = dataUrl.slice(5, comma).split(';')[0] || 'image/png';
  return { mime, data: dataUrl.slice(comma + 1) };
}

export function useDesignerChat({ notify, params, generate: runGenerate }: Options): DesignerChatApi {
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [generating, setGenerating] = useState(false);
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

  /** Upsert the current chat on the server (text only — attachments and
      generated-image bubbles keep their text, not their bytes). */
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
    return [
      'You are the prompt designer inside Muso, a local image-generation studio. Your job is to guide the user toward an excellent image prompt — ask about subject, composition, lighting, style, camera terms, materials and mood when things are vague, and propose concrete rewrites when asked.',
      'Images are generated with Nano Banana models through OpenRouter, which respond well to specific visual language.',
      'The user can attach images to their messages. When images are attached, ground everything in what they actually show; if asked for a prompt based on an image, write one that would recreate it — subject, style, lighting, composition and mood — inside a `prompt` block.',
      'When you propose a concrete prompt, wrap it in a fenced code block labeled `prompt` so it can be used with one tap. Keep explanations outside the block brief. When offering multiple variations, open each with a short bold one-line label saying what makes it different, directly above its block.',
      'Write every prompt as 2–4 short paragraphs separated by blank lines, grouped by purpose — for example: subject and scene; then lighting, color and mood; then composition, camera and style. Never break lines mid-sentence; the blank line between paragraphs is the only break a prompt should contain.',
    ].join('\n');
  }, []);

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

  /** ⚡ Generate — the typed prompt (or a suggestion block), plus any attached
      images, become a generation. The prompt is logged into the conversation
      (so it lives on in History); the image bubble is session-only — the
      library is the permanent record. */
  const generate = useCallback(
    (text?: string) => {
      const prompt = (text ?? input).trim();
      if (busy || generating || !prompt || !params) return;
      const images = attachments.map(splitDataUrl).filter((x): x is { mime: string; data: string } => Boolean(x));
      const userMsg: AssistantMessage = { role: 'user', content: prompt };
      setMessages((m) => [...m, userMsg]);
      persist([...messages, userMsg]);
      setInput('');
      setAttachments([]);
      setGenerating(true);
      runGenerate(prompt, images)
        .then((url) => {
          setMessages((m) => [...m, { role: 'assistant', content: '⚡ Generated — saved to your library.', images: [url] }]);
        })
        .catch((e) => {
          const message = (e as Error).message;
          setMessages((m) => [...m, { role: 'assistant', content: `⚠️ ${message}` }]);
          notify(message, 'error');
        })
        .finally(() => setGenerating(false));
    },
    [input, busy, generating, attachments, messages, params, persist, runGenerate, notify]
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

  const deleteConversation = useCallback((id: string) => {
    api
      .deleteConversation(id)
      .then(() => setConversations((list) => list.filter((x) => x.id !== id)))
      .catch(() => {});
    if (convIdRef.current === id) {
      convIdRef.current = null;
      setCurrentId(null);
    }
  }, []);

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

  const useBlock = useCallback((prompt: string) => {
    setInput(prompt);
  }, []);

  const addBlock = useCallback((prompt: string) => {
    setInput((prev) => (prev.trim() ? `${prev.trim()}\n\n${prompt}` : prompt));
  }, []);

  return {
    messages,
    input,
    setInput,
    busy,
    generating,
    paramsReady: Boolean(params),
    attachments,
    conversations,
    historyOpen,
    setHistoryOpen,
    currentId,
    send,
    generate,
    newChat,
    openConversation,
    deleteConversation,
    attachFiles,
    attachFromUrl,
    removeAttachment,
    useBlock,
    addBlock,
  };
}
