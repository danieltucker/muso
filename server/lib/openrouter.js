// OpenRouter — the single provider for Muso.
// Image generation uses the OpenRouter Image API (POST /images);
// the prompt designer uses standard chat completions (POST /chat/completions).

const DEFAULT_BASE_URL = 'https://openrouter.ai/api/v1';

export const DEFAULT_IMAGE_MODEL = 'google/gemini-nano-banana-3';
export const DEFAULT_ASSISTANT_MODEL = 'anthropic/claude-sonnet-4.5';

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function openRouterConfig() {
  return {
    baseUrl: (process.env.OPENROUTER_BASE_URL || DEFAULT_BASE_URL).trim().replace(/\/+$/, ''),
    apiKey: process.env.OPENROUTER_API_KEY || '',
    imageModel: (process.env.IMAGE_MODEL || DEFAULT_IMAGE_MODEL).trim(),
    assistantModel: (process.env.ASSISTANT_MODEL || DEFAULT_ASSISTANT_MODEL).trim(),
  };
}

async function post(path, body) {
  const { baseUrl, apiKey } = openRouterConfig();
  if (!apiKey) {
    throw new ApiError(
      400,
      'OPENROUTER_API_KEY is not set. Copy .env.example to .env, add your key from https://openrouter.ai/keys, and restart the server.'
    );
  }

  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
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

  const n = Number(params.n);
  if (Number.isFinite(n) && n > 1) body.n = Math.min(10, Math.round(n));

  const seedText = String(params.seed ?? '').trim();
  if (seedText !== '' && Number.isFinite(Number(seedText))) body.seed = Math.round(Number(seedText));

  // No response_format → inline b64_json. (Signed URLs would expire after 24h.)
  const resp = await post('/images', body);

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

/** Prompt designer — a plain chat completion against the configured text model. */
export async function designPrompt({ system, messages }) {
  const { assistantModel } = openRouterConfig();

  const msgs = [];
  if (system) msgs.push({ role: 'system', content: system });
  for (const m of messages) {
    msgs.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content ?? '') });
  }

  const resp = await post('/chat/completions', { model: assistantModel, messages: msgs });
  const text = resp.choices?.[0]?.message?.content || '';
  return { text: text.trim(), model: assistantModel };
}
