// Prompt assistant — plain chat-completion calls to Gemini, OpenAI or Anthropic.
import { ApiError } from './gemini.js';

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';

function requireKey(name) {
  const value = process.env[name];
  if (!value) {
    throw new ApiError(400, `${name} is not set. Add it to your .env file to use this provider.`);
  }
  return value;
}

async function errorFromResponse(res, prefix) {
  let message = `${prefix} (HTTP ${res.status}).`;
  try {
    const body = await res.json();
    message = body?.error?.message || body?.error || message;
    if (typeof message !== 'string') message = `${prefix} (HTTP ${res.status}).`;
  } catch {
    // keep default message
  }
  return message;
}

export async function assist({ provider = 'gemini', model, system, messages, custom }) {
  if (!Array.isArray(messages) || !messages.length) {
    throw new ApiError(400, 'No messages were sent to the assistant.');
  }
  switch (provider) {
    case 'gemini':
      return assistGemini({ model, system, messages });
    case 'openai':
      return assistOpenAI({ model, system, messages });
    case 'anthropic':
      return assistAnthropic({ model, system, messages });
    case 'openrouter':
      return assistOpenAICompatible({ model, system, messages, custom });
    default:
      throw new ApiError(400, `Unknown assistant provider "${provider}". Use gemini, openai, anthropic or openrouter.`);
  }
}

async function assistGemini({ model, system, messages }) {
  requireKey('GEMINI_API_KEY');
  if (!model) throw new ApiError(400, 'No assistant model selected for Gemini. Set one in the assistant panel.');

  const contents = messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: String(m.content ?? '') }],
  }));
  const body = { contents };
  if (system) body.system_instruction = { parts: [{ text: system }] };

  const res = await fetch(`${GEMINI_BASE}/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new ApiError(res.status, await errorFromResponse(res, 'Gemini assistant request failed'));

  const json = await res.json();
  const text = (json.candidates?.[0]?.content?.parts || [])
    .map((part) => part.text || '')
    .join('');
  return { text: text.trim(), provider: 'gemini', model };
}

async function assistOpenAI({ model, system, messages }) {
  requireKey('OPENAI_API_KEY');
  if (!model) throw new ApiError(400, 'No assistant model selected for OpenAI. Set one in the assistant panel.');

  const msgs = [];
  if (system) msgs.push({ role: 'system', content: system });
  for (const m of messages) msgs.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content ?? '') });

  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages: msgs }),
  });
  if (!res.ok) throw new ApiError(res.status, await errorFromResponse(res, 'OpenAI assistant request failed'));

  const json = await res.json();
  const text = json.choices?.[0]?.message?.content || '';
  return { text: text.trim(), provider: 'openai', model };
}

async function assistAnthropic({ model, system, messages }) {
  requireKey('ANTHROPIC_API_KEY');
  if (!model) throw new ApiError(400, 'No assistant model selected for Anthropic. Set one in the assistant panel.');

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': process.env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      max_tokens: 4096,
      ...(system ? { system } : {}),
      messages: messages.map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content ?? '') })),
    }),
  });
  if (!res.ok) throw new ApiError(res.status, await errorFromResponse(res, 'Anthropic assistant request failed'));

  const json = await res.json();
  const text = (json.content || [])
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('');
  return { text: text.trim(), provider: 'anthropic', model };
}

const DEFAULT_OPENROUTER_BASE = 'https://openrouter.ai/api/v1';

/**
 * OpenRouter — and any other OpenAI-compatible endpoint. The base URL, model
 * and API key are configured in the app (stored server-side) or via env vars.
 */
async function assistOpenAICompatible({ model, system, messages, custom }) {
  const apiKey = custom?.apiKey || process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    throw new ApiError(
      400,
      'No OpenRouter API key. Paste one in the assistant panel, or set OPENROUTER_API_KEY in .env.'
    );
  }
  if (!model) {
    throw new ApiError(
      400,
      'No assistant model selected for OpenRouter. Set one in the assistant panel, e.g. "anthropic/claude-sonnet-4.5".'
    );
  }
  const baseUrl = String(
    custom?.baseUrl || process.env.OPENROUTER_BASE_URL || DEFAULT_OPENROUTER_BASE
  )
    .trim()
    .replace(/\/+$/, '');

  const msgs = [];
  if (system) msgs.push({ role: 'system', content: system });
  for (const m of messages) {
    msgs.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content ?? '') });
  }

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages: msgs }),
  });
  if (!res.ok) throw new ApiError(res.status, await errorFromResponse(res, 'OpenRouter assistant request failed'));

  const json = await res.json();
  const text = json.choices?.[0]?.message?.content || '';
  return { text: text.trim(), provider: 'openrouter', model };
}
