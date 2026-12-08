import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { store, publicSettings, GENERATED_DIR } from './lib/store.js';
import { IMAGE_MODELS, ASSISTANT_MODEL_SUGGESTIONS, ApiError, generateImages } from './lib/gemini.js';
import { assist } from './lib/assistants.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIST = path.resolve(__dirname, '..', 'client', 'dist');
const PORT = Number(process.env.PORT) || 5180;

const app = express();
app.use(express.json({ limit: '64mb' }));

// Small helper so async handlers funnel errors through the middleware.
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ── Meta ────────────────────────────────────────────────────────────────────

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    providers: {
      gemini: Boolean(process.env.GEMINI_API_KEY),
      openai: Boolean(process.env.OPENAI_API_KEY),
      anthropic: Boolean(process.env.ANTHROPIC_API_KEY),
      openrouter: Boolean(process.env.OPENROUTER_API_KEY || store.getSettings().assistant.custom.apiKey),
    },
  });
});

app.get('/api/models', (req, res) => {
  res.json({
    models: IMAGE_MODELS,
    assistantModels: ASSISTANT_MODEL_SUGGESTIONS,
  });
});

// ── Generation ──────────────────────────────────────────────────────────────

app.post(
  '/api/generate',
  wrap(async (req, res) => {
    const { prompt, images = [], params = {}, previousInteractionId = null } = req.body || {};

    if (!prompt || !String(prompt).trim()) throw new ApiError(400, 'Prompt is empty — write something first.');
    if (images.length > 14) throw new ApiError(400, 'Nano Banana supports at most 14 reference images.');

    const result = await generateImages({
      prompt: String(prompt),
      images: images.map((img) => ({ mime: img.mime, data: img.data })),
      params,
      previousInteractionId,
    });

    if (!result.images.length) {
      throw new ApiError(
        502,
        result.text
          ? `The model returned text instead of an image: ${result.text.slice(0, 300)}`
          : 'The model returned no image. Try rephrasing the prompt.'
      );
    }

    const files = result.images.map((img) => {
      const ext = img.mime === 'image/jpeg' ? 'jpg' : 'png';
      const name = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
      fs.writeFileSync(path.join(GENERATED_DIR, name), Buffer.from(img.data, 'base64'));
      return { file: name, url: `/generated/${name}`, mime: img.mime };
    });

    const entry = {
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      model: params.model || 'gemini-nano-banana-3',
      prompt: String(prompt),
      params,
      images: files,
      interactionId: result.interactionId,
      notes: result.text || '',
    };
    store.addHistory(entry);

    res.json({ entry });
  })
);

// ── Prompt library ──────────────────────────────────────────────────────────

app.get('/api/prompts', (req, res) => {
  res.json({ prompts: store.listPrompts() });
});

app.post(
  '/api/prompts',
  wrap(async (req, res) => {
    const { name, template, notes } = req.body || {};
    if (!template || !String(template).trim()) throw new ApiError(400, 'Cannot save an empty prompt.');
    const prompt = store.savePrompt({ name, template, notes });
    res.json({ prompt });
  })
);

app.put(
  '/api/prompts/:id',
  wrap(async (req, res) => {
    const prompt = store.updatePrompt(req.params.id, req.body || {});
    if (!prompt) throw new ApiError(404, 'Prompt not found.');
    res.json({ prompt });
  })
);

app.delete('/api/prompts/:id', (req, res) => {
  store.deletePrompt(req.params.id);
  res.json({ ok: true });
});

// ── Variables ───────────────────────────────────────────────────────────────

app.get('/api/variables', (req, res) => {
  res.json({ variables: store.getVariables() });
});

app.put('/api/variables', (req, res) => {
  const variables = store.putVariables(req.body?.variables || {});
  res.json({ variables });
});

// ── Settings ────────────────────────────────────────────────────────────────

app.get('/api/settings', (req, res) => {
  res.json({ settings: publicSettings(store.getSettings()) });
});

app.put('/api/settings', (req, res) => {
  res.json({ settings: publicSettings(store.putSettings(req.body || {})) });
});

// ── History ─────────────────────────────────────────────────────────────────

app.get('/api/history', (req, res) => {
  res.json({ history: store.listHistory() });
});

app.delete('/api/history/:id', (req, res) => {
  store.deleteHistory(req.params.id);
  res.json({ ok: true });
});

// ── Prompt assistant ────────────────────────────────────────────────────────

app.post(
  '/api/assistant',
  wrap(async (req, res) => {
    const { provider, model, system, messages } = req.body || {};
    // The OpenRouter key/base URL live in server-side settings, never in the request.
    const result = await assist({
      provider,
      model,
      system,
      messages,
      custom: store.getSettings().assistant.custom,
    });
    res.json(result);
  })
);

// ── Static: generated images + built client ─────────────────────────────────

fs.mkdirSync(GENERATED_DIR, { recursive: true });
app.use('/generated', express.static(GENERATED_DIR, { maxAge: '7d', immutable: true }));

if (fs.existsSync(CLIENT_DIST)) {
  app.use(express.static(CLIENT_DIST));
  app.get(/^\/(?!api|generated).*/, (req, res) => {
    res.sendFile(path.join(CLIENT_DIST, 'index.html'));
  });
} else {
  app.get('/', (req, res) => {
    res
      .status(200)
      .type('html')
      .send(
        '<html><body style="font-family:sans-serif;background:#111;color:#eee;padding:3rem">' +
          '<h1>Musō 夢想</h1><p>API server is running. The UI hasn’t been built yet.</p>' +
          '<p>For development run <code>npm run dev</code> in the project root and open the Vite URL, ' +
          'or run <code>npm run build</code> then reload this page.</p></body></html>'
      );
  });
}

// ── Errors ──────────────────────────────────────────────────────────────────

app.use((req, res) => {
  res.status(404).json({ error: `Not found: ${req.method} ${req.path}` });
});

app.use((err, req, res, next) => {
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: err.message || 'Unexpected server error.' });
});

app.listen(PORT, () => {
  console.log(`\n  Musō 夢想 — image studio`);
  console.log(`  → http://localhost:${PORT}`);
  console.log(`  (open http://<this-mac's-LAN-ip>:${PORT} on your phone)\n`);
});
