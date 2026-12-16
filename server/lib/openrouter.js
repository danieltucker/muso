// OpenRouter — the single provider for Muso.
// Image generation uses the OpenRouter Image API (POST /images);
// the prompt designer uses standard chat completions (POST /chat/completions).

const DEFAULT_BASE_URL = 'https://openrouter.ai/api/v1';

// Cap assistant-model output. OpenRouter pre-checks a request's *maximum*
// cost (max output tokens × price) against the account's available credits,
// so without a cap a premium model's full max-output reservation can exceed
// a small balance and get every request rejected. 2048 tokens is far more
// than a designer reply or a tagging/screening JSON needs.
const ASSISTANT_MAX_TOKENS = 2048;

export const DEFAULT_IMAGE_MODEL = 'google/gemini-nano-banana-3';
export const DEFAULT_ASSISTANT_MODEL = 'anthropic/claude-sonnet-4.5';

export class ApiError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    if (code) this.code = code;
  }
}

export function openRouterConfig() {
  return {
    baseUrl: (process.env.OPENROUTER_BASE_URL || DEFAULT_BASE_URL).trim().replace(/\/+$/, ''),
    imageModel: (process.env.IMAGE_MODEL || DEFAULT_IMAGE_MODEL).trim(),
    assistantModel: (process.env.ASSISTANT_MODEL || DEFAULT_ASSISTANT_MODEL).trim(),
  };
}

// ── API keys: one lane each, admin-managed ─────────────────────────────────
// 'image' keys pay for /images calls; 'chat' keys pay for /chat/completions
// (prompt designer, tagging, reference screening). Admins set them in the
// panel (pushed in via setKeyOverrides); anything unset falls back to the
// shared OPENROUTER_API_KEY from the environment.
const laneKeys = { image: '', chat: '' };

export function setKeyOverrides(next) {
  laneKeys.image = typeof next.image === 'string' ? next.image : '';
  laneKeys.chat = typeof next.chat === 'string' ? next.chat : '';
}

/** The effective key for a lane plus where it came from ('admin' | 'env' | ''). */
export function resolveKey(lane) {
  const admin = laneKeys[lane] || '';
  if (admin) return { key: admin, source: 'admin' };
  const env = (process.env.OPENROUTER_API_KEY || '').trim();
  return env ? { key: env, source: 'env' } : { key: '', source: '' };
}

async function post(path, body, lane = 'image') {
  const { baseUrl } = openRouterConfig();
  const { key } = resolveKey(lane);
  if (!key) {
    throw new ApiError(
      400,
      "Can't generate yet — no API key is configured. Set one in Admin → Keys, or add OPENROUTER_API_KEY to the .env file."
    );
  }

  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    let message = `OpenRouter request failed (HTTP ${res.status}).`;
    try {
      const json = await res.json();
      const fromApi = json?.error?.message;
      if (typeof fromApi === 'string' && fromApi) message = fromApi;
    } catch {
      // keep default message
    }
    throw new ApiError(res.status, message);
  }

  return res.json();
}

/**
 * Generate images via the OpenRouter Image API.
 * Only non-default params are sent; models ignore options they don't support.
 * Returns { images: [{ data (base64), mime }], cost }.
 */
export async function generateImages({ prompt, images = [], params = {} }) {
  const { imageModel } = openRouterConfig();

  const body = { model: imageModel, prompt };

  if (images.length) {
    body.input_references = images.map((img) => ({
      type: 'image_url',
      image_url: { url: `data:${img.mime};base64,${img.data}` },
    }));
  }

  if (params.aspectRatio && params.aspectRatio !== 'auto') body.aspect_ratio = params.aspectRatio;
  if (params.resolution && params.resolution !== 'auto') body.resolution = params.resolution;
  if (params.quality && params.quality !== 'auto') body.quality = params.quality;
  if (params.outputFormat && params.outputFormat !== 'auto') body.output_format = params.outputFormat;
  if (params.background && params.background !== 'auto') body.background = params.background;

  const seedText = String(params.seed ?? '').trim();
  if (seedText !== '' && Number.isFinite(Number(seedText))) body.seed = Math.round(Number(seedText));

  // No response_format → inline b64_json. (Signed URLs would expire after 24h.)
  const resp = await post('/images', body, 'image');

  const out = [];
  for (const item of resp.data || []) {
    if (item.b64_json) {
      out.push({ data: item.b64_json, mime: item.media_type || 'image/png' });
    } else if (item.url) {
      // Fallback: download the signed URL so the local gallery keeps working.
      try {
        const r = await fetch(item.url);
        if (!r.ok) continue;
        const buf = Buffer.from(await r.arrayBuffer());
        const mime = item.media_type || r.headers.get('content-type')?.split(';')[0] || 'image/png';
        out.push({ data: buf.toString('base64'), mime });
      } catch {
        // skip unreachable image
      }
    }
  }

  return {
    images: out,
    cost: typeof resp.usage?.cost === 'number' ? resp.usage.cost : null,
  };
}

/**
 * Prompt designer — a chat completion against the configured text model.
 * User messages may carry images (data URLs); they are forwarded as image
 * parts so the model can see them. Only data:image URLs are accepted.
 */
export async function designPrompt({ system, messages }) {
  const { assistantModel } = openRouterConfig();

  const msgs = [];
  if (system) msgs.push({ role: 'system', content: system });
  for (const m of messages) {
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    const text = String(m.content ?? '');
    const images = Array.isArray(m.images)
      ? m.images.filter((u) => typeof u === 'string' && u.startsWith('data:image'))
      : [];
    if (role === 'user' && images.length) {
      msgs.push({
        role,
        content: [{ type: 'text', text }, ...images.map((url) => ({ type: 'image_url', image_url: { url } }))],
      });
    } else {
      msgs.push({ role, content: text });
    }
  }

  const resp = await post(
    '/chat/completions',
    {
      model: assistantModel,
      messages: msgs,
      max_tokens: ASSISTANT_MAX_TOKENS,
    },
    'chat'
  );
  const text = resp.choices?.[0]?.message?.content || '';
  return { text: text.trim(), model: assistantModel };
}

const CLASSIFY_SYSTEM =
  'You organize a personal library of AI-generated images. Respond with ONLY a JSON object — no markdown, no code fences — shaped exactly like: {"tags": ["tag1", "tag2"], "description": "One sentence describing the image.", "category": "Short category name", "nsfw": false}. Provide 3-6 short lowercase tags, a one-sentence description of what the image shows, and one short category name. Set "nsfw" to true only if the image contains nudity, sexual content, or other adult material; otherwise false.';

function parseClassification(text, categories) {
  let t = String(text || '').trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) t = fence[1].trim();
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start === -1 || end === -1) return null;
  let json;
  try {
    json = JSON.parse(t.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!json || typeof json !== 'object') return null;
  const tags = Array.isArray(json.tags)
    ? json.tags.map((tag) => String(tag).toLowerCase().trim()).filter(Boolean).slice(0, 6)
    : [];
  const description = String(json.description ?? '').trim().slice(0, 400);
  let category = String(json.category ?? '').trim().slice(0, 40);
  // Enforce the approved category list when one is configured.
  if (Array.isArray(categories) && categories.length) {
    const match = categories.find((c) => c.toLowerCase() === category.toLowerCase());
    category = match || (categories.includes('Other') ? 'Other' : categories[0]);
  }
  if (!tags.length && !description) return null;
  return { tags, description, category, nsfw: Boolean(json.nsfw) };
}

/**
 * Ask the assistant model (with vision when available) to tag/describe/categorize
 * an image and screen it for adult content. `categories` constrains the category
 * to an approved list.
 */
export async function classifyImage({ prompt, params = {}, imageDataUrl, categories }) {
  const { assistantModel } = openRouterConfig();
  const settings = [params.aspectRatio, params.resolution, params.outputFormat]
    .filter((v) => v && v !== 'auto')
    .join(', ');
  const text =
    `The image was generated from this prompt: ${String(prompt).slice(0, 2000)}` +
    (settings ? `\nSettings: ${settings}.` : '') +
    (imageDataUrl
      ? '\nThe generated image is attached — describe what it actually shows.'
      : '\nNo image attachment is available — tag from the prompt.');

  const content = [{ type: 'text', text }];
  if (imageDataUrl) content.push({ type: 'image_url', image_url: { url: imageDataUrl } });

  const system =
    CLASSIFY_SYSTEM +
    (Array.isArray(categories) && categories.length
      ? ` The "category" value must be exactly one of: ${categories.join(', ')}.`
      : '');

  const resp = await post(
    '/chat/completions',
    {
      model: assistantModel,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content },
      ],
      max_tokens: ASSISTANT_MAX_TOKENS,
    },
    'chat'
  );

  const parsed = parseClassification(resp.choices?.[0]?.message?.content || '', categories);
  if (!parsed) throw new ApiError(502, 'The model did not return valid tagging JSON.');
  return parsed;
}

/** Screen a reference image for adult content. Returns { nsfw, description } or null on failure. */
export async function screenReference({ name, imageDataUrl }) {
  const { assistantModel } = openRouterConfig();
  const resp = await post(
    '/chat/completions',
    {
      model: assistantModel,
      max_tokens: ASSISTANT_MAX_TOKENS,
      messages: [
        {
          role: 'system',
          content:
            'You screen user-uploaded reference images in a personal image studio. Respond with ONLY a JSON object — no markdown — shaped like {"nsfw": false, "description": "one sentence"}. Set "nsfw" to true only if the image contains nudity, sexual content, or other adult material.',
        },
        {
          role: 'user',
          content: [
            { type: 'text', text: `Reference image "${String(name || '').slice(0, 120)}" was uploaded. Screen it.` },
            ...(imageDataUrl ? [{ type: 'image_url', image_url: { url: imageDataUrl } }] : []),
          ],
        },
      ],
    },
    'chat'
  );
  const raw = String(resp.choices?.[0]?.message?.content || '').trim();
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end === -1) return null;
  try {
    const json = JSON.parse(raw.slice(start, end + 1));
    return {
      nsfw: Boolean(json.nsfw),
      description: String(json.description ?? '').trim().slice(0, 400),
    };
  } catch {
    return null;
  }
}
