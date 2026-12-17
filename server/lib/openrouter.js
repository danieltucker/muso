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

function envConfig() {
  return {
    baseUrl: (process.env.OPENROUTER_BASE_URL || DEFAULT_BASE_URL).trim().replace(/\/+$/, ''),
    imageModel: (process.env.IMAGE_MODEL || DEFAULT_IMAGE_MODEL).trim(),
    assistantModel: (process.env.ASSISTANT_MODEL || DEFAULT_ASSISTANT_MODEL).trim(),
    apiKey: (process.env.OPENROUTER_API_KEY || '').trim(),
  };
}

// ── Lanes: endpoint + key + model, admin-managed per lane ──────────────────
// Musō has two lanes: 'image' (POST /images — generation, variants) and
// 'chat' (POST /chat/completions — prompt designer, tagging, screening).
// Each can point anywhere: OpenRouter, another gateway, or a local server
// (Ollama / LM Studio on an M4 Mac). Admins configure lanes in the panel
// (pushed in via setLaneOverrides); every unset field falls back to the
// environment, then to the built-in defaults.
const laneConfig = {
  image: { url: '', key: '', model: '' },
  chat: { url: '', key: '', model: '' },
};

export function setLaneOverrides(next) {
  const clean = (v) => (typeof v === 'string' ? v.trim() : '');
  for (const lane of ['image', 'chat']) {
    const src = next?.[lane] || {};
    laneConfig[lane] = { url: clean(src.url), key: clean(src.key), model: clean(src.model) };
  }
}

/**
 * The fully resolved lane: where to send, what to call it, what to sign with.
 * The shared .env key only applies to lanes without their own endpoint — it
 * never rides along to an admin-chosen (possibly local) server. A lane with
 * its own endpoint doesn't require a key (local servers usually ignore it).
 */
export function resolveLane(lane) {
  const env = envConfig();
  const own = laneConfig[lane];
  const envModel = lane === 'image' ? env.imageModel : env.assistantModel;
  const envModelVar = lane === 'image' ? 'IMAGE_MODEL' : 'ASSISTANT_MODEL';
  // The .env key belongs to an endpoint, not to a lane: it still applies when
  // the panel points the lane at that same endpoint (the common "I pasted the
  // OpenRouter URL" case). Only a genuinely different endpoint — a local
  // server, another gateway — is kept keyless so the .env key can't leak.
  const ownUrl = own.url.replace(/\/+$/, '');
  const envKeyApplies = !own.url || ownUrl === env.baseUrl;
  const key = own.key || (envKeyApplies ? env.apiKey : '');
  return {
    url: ownUrl || env.baseUrl,
    model: own.model || envModel,
    key,
    keySource: own.key ? 'admin' : key ? 'env' : '',
    urlSource: own.url ? 'admin' : (process.env.OPENROUTER_BASE_URL || '').trim() ? 'env' : 'default',
    modelSource: own.model ? 'admin' : (process.env[envModelVar] || '').trim() ? 'env' : 'default',
    keyRequired: !own.url,
    adminUrl: own.url,
    adminModel: own.model,
  };
}

/**
 * Probe a lane's endpoint: GET {url}/models — free on OpenRouter, Ollama and
 * LM Studio alike, and it validates URL + key in one hop. `override` lets the
 * admin test values they typed but haven't saved yet; blank fields fall back
 * to the lane's current resolved values.
 */
export async function testLane(lane, override) {
  const base = resolveLane(lane);
  const str = (v) => (typeof v === 'string' ? v.trim() : '');
  const url = (str(override?.url) || base.url).replace(/\/+$/, '');
  const key = str(override?.key) || base.key;
  let res;
  try {
    res = await fetch(`${url}/models`, { headers: key ? { Authorization: `Bearer ${key}` } : {} });
  } catch {
    throw new ApiError(502, `Couldn't reach ${url} — is that server running, and is the address right?`);
  }
  if (!res.ok) {
    throw new ApiError(502, `The endpoint answered HTTP ${res.status} — check the URL${key ? ' and the key' : ''}.`);
  }
  const json = await res.json().catch(() => null);
  const list = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : Array.isArray(json) ? json : [];
  const models = list
    .map((m) => (typeof m === 'string' ? m : String(m?.id ?? m?.name ?? '')))
    .filter(Boolean)
    .slice(0, 300);

  // "Connected" isn't the same as "your key works" — /models is often public.
  // OpenRouter and compatible gateways expose GET /key: ask it when we have a
  // key so the panel can say "key expired" instead of leaving you guessing.
  // Endpoints without /key answer 404 and we simply skip the check.
  let keyCheck = null;
  if (key) {
    try {
      const kr = await fetch(`${url}/key`, { headers: { Authorization: `Bearer ${key}` } });
      if (kr.ok) {
        keyCheck = { status: 'valid' };
      } else if (kr.status === 401 || kr.status === 403) {
        let message = '';
        try {
          message = String((await kr.json())?.error?.message || '');
        } catch {
          // keep empty
        }
        keyCheck = { status: 'rejected', message: message || `HTTP ${kr.status}` };
      }
    } catch {
      // probe failed — treat as unknown, the /models hop already succeeded
    }
  }

  return { ok: true, url, models, key: keyCheck };
}

async function post(path, body, lane = 'image') {
  const { url, key, keyRequired } = resolveLane(lane);
  if (!key && keyRequired) {
    throw new ApiError(
      400,
      "Can't make that call yet — this lane has no API key. Set one in Admin → Keys (or OPENROUTER_API_KEY in .env), or point the lane at a local endpoint there."
    );
  }

  const headers = { 'Content-Type': 'application/json' };
  if (key) headers.Authorization = `Bearer ${key}`;

  const res = await fetch(`${url}${path}`, {
    method: 'POST',
    headers,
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
    // A keyless call getting bounced deserves a plain-language explanation —
    // providers say things like "No cookie auth credentials found".
    if (!key && (res.status === 401 || res.status === 403)) {
      message = `This lane sent no API key and the endpoint rejected it. Set a key for this lane in Admin → Keys, or clear its endpoint URL to fall back to the .env key.`;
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
  const { model } = resolveLane('image');

  const body = { model, prompt };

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
  const { model: assistantModel } = resolveLane('chat');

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
  const { model: assistantModel } = resolveLane('chat');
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
  const { model: assistantModel } = resolveLane('chat');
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
