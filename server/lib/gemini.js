// Google Gemini — Nano Banana image generation via the Interactions API.
// Docs: https://ai.google.dev/gemini-api/docs/image-generation

const BASE = 'https://generativelanguage.googleapis.com/v1beta';
const API_REVISION = '2026-05-20';

export const DEFAULT_IMAGE_MODEL = 'gemini-nano-banana-3';

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Catalog shown in the UI. Capabilities gate which controls are offered.
export const IMAGE_MODELS = [
  {
    id: 'gemini-nano-banana-3',
    name: 'Nano Banana 3',
    badge: 'New',
    description:
      'Latest high-efficiency model. Native alpha transparency, layer decomposition, object segmentation, 1K–8K output.',
    sizes: ['1K', '2K', '4K', '8K'],
    newRatios: true,
    transparency: true,
    thinking: true,
    grounding: true,
  },
  {
    id: 'gemini-3-pro-image',
    name: 'Nano Banana Pro',
    description:
      'Premium model with a reasoning core for complex scenes, brand consistency and high-fidelity text.',
    sizes: ['1K', '2K', '4K'],
    newRatios: false,
    transparency: false,
    thinking: true,
    grounding: true,
  },
  {
    id: 'gemini-nano-banana-2.1',
    name: 'Nano Banana 2.1',
    description: 'Flash-level speed and cost with strong quality, typography and multi-turn consistency.',
    sizes: ['1K', '2K', '4K'],
    newRatios: true,
    transparency: false,
    thinking: false,
    grounding: true,
  },
  {
    id: 'gemini-3.1-flash-image',
    name: 'Nano Banana 2',
    description: 'Previous-generation workhorse, optimized for speed and multi-reference consistency.',
    sizes: ['0.5K', '1K', '2K', '4K'],
    newRatios: true,
    transparency: false,
    thinking: false,
    grounding: true,
  },
  {
    id: 'gemini-3.1-flash-lite-image',
    name: 'Nano Banana 2 Lite',
    description: 'Fastest and cheapest Gemini image model. Best for quick drafts at scale.',
    sizes: ['1K', '2K', '4K'],
    newRatios: false,
    transparency: false,
    thinking: false,
    grounding: false,
  },
  {
    id: 'gemini-2.5-flash-image',
    name: 'Nano Banana (legacy)',
    description: 'The original Nano Banana. Kept for comparison only.',
    sizes: ['1K', '2K'],
    newRatios: false,
    transparency: false,
    thinking: false,
    grounding: false,
  },
];

// Suggested text models for the prompt assistant (editable free-text in the UI).
export const ASSISTANT_MODEL_SUGGESTIONS = [
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-carbon',
];

function requireGeminiKey() {
  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    throw new ApiError(
      400,
      'GEMINI_API_KEY is not set. Copy .env.example to .env, add your key from https://aistudio.google.com/apikey, and restart the server.'
    );
  }
  return key;
}

async function errorFromResponse(res, prefix) {
  let message = `${prefix} (HTTP ${res.status}).`;
  try {
    const body = await res.json();
    if (body?.error?.message) message = body.error.message;
  } catch {
    // keep default message
  }
  return message;
}

/**
 * Generate (or edit) images with a Nano Banana model.
 * Returns { images: [{ data (base64), mime }], text, interactionId }.
 */
export async function generateImages({ prompt, images = [], params = {}, previousInteractionId = null }) {
  const input = [{ type: 'text', text: prompt }];
  for (const img of images) {
    input.push({ type: 'image', mime_type: img.mime, data: img.data });
  }

  const responseFormat = { type: 'image' };
  if (params.aspectRatio) responseFormat.aspect_ratio = params.aspectRatio;
  if (params.imageSize) responseFormat.image_size = params.imageSize;
  if (params.mimeType) responseFormat.mime_type = params.mimeType;
  if (params.background && params.background !== 'auto') responseFormat.background = params.background;

  const body = {
    model: params.model || DEFAULT_IMAGE_MODEL,
    input,
    response_format: responseFormat,
  };
  if (params.thinkingLevel) body.generation_config = { thinking_level: params.thinkingLevel };
  if (params.grounding) body.tools = [{ type: 'google_search' }];
  if (previousInteractionId) body.previous_interaction_id = previousInteractionId;

  const res = await fetch(`${BASE}/interactions`, {
    method: 'POST',
    headers: {
      'x-goog-api-key': requireGeminiKey(),
      'Content-Type': 'application/json',
      'Api-Revision': API_REVISION,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    throw new ApiError(res.status, await errorFromResponse(res, 'Gemini request failed'));
  }

  const resp = await res.json();

  const outImages = [];
  const texts = [];
  for (const step of resp.steps || []) {
    if (step?.type !== 'model_output') continue;
    for (const block of step.content || []) {
      if (block?.type === 'image' && block.data) {
        outImages.push({ data: block.data, mime: block.mime_type || 'image/png' });
      } else if (block?.type === 'text' && block.text) {
        texts.push(block.text);
      }
    }
  }
  // SDK-style convenience field, in case the REST shape ever includes it.
  if (!outImages.length && resp.output_image?.data) {
    outImages.push({ data: resp.output_image.data, mime: resp.output_image.mime_type || 'image/png' });
  }

  return {
    images: outImages,
    text: texts.join('\n').trim(),
    interactionId: resp.response_id ?? resp.id ?? null,
  };
}
