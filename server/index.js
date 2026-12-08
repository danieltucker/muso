import dotenv from 'dotenv';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { store, GENERATED_DIR, REFERENCES_DIR } from './lib/store.js';
import { ApiError, openRouterConfig, generateImages, designPrompt, classifyImage } from './lib/openrouter.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIST = path.resolve(__dirname, '..', 'client', 'dist');
const PORT = Number(process.env.PORT) || 5180;

// Load the project-root .env no matter what cwd the process starts in
// (npm workspaces run scripts from server/). A .env in the cwd still works
// as a fallback; the root file takes precedence.
dotenv.config({ path: path.resolve(__dirname, '..', '.env') });
dotenv.config();

const app = express();
app.use(express.json({ limit: '64mb' }));

// Small helper so async handlers funnel errors through the middleware.
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const EXT_BY_MIME = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
};

// ── Meta ────────────────────────────────────────────────────────────────────

app.get('/api/health', (req, res) => {
  const config = openRouterConfig();
  res.json({
    ok: true,
    openrouter: Boolean(config.apiKey),
    imageModel: config.imageModel,
    assistantModel: config.assistantModel,
  });
});

// ── Generation ──────────────────────────────────────────────────────────────

app.post(
  '/api/generate',
  wrap(async (req, res) => {
    const { prompt, template, images = [], params = {} } = req.body || {};

    if (!prompt || !String(prompt).trim()) throw new ApiError(400, 'Prompt is empty — write something first.');
    if (images.length > 14) throw new ApiError(400, 'At most 14 reference images are supported.');

    const result = await generateImages({
      prompt: String(prompt),
      images: images.map((img) => ({ mime: img.mime, data: img.data })),
      params,
    });

    if (!result.images.length) {
      throw new ApiError(502, 'OpenRouter returned no images. Try rephrasing the prompt or check the model in .env.');
    }

    const files = result.images.map((img) => {
      const ext = EXT_BY_MIME[img.mime] || 'png';
      const name = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
      fs.writeFileSync(path.join(GENERATED_DIR, name), Buffer.from(img.data, 'base64'));
      return { file: name, url: `/generated/${name}`, mime: img.mime };
    });

    const entry = {
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      model: openRouterConfig().imageModel,
      prompt: String(prompt),
      template: String(template || ''),
      params,
      images: files,
      cost: result.cost,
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
    const { name, template, notes, variables } = req.body || {};
    if (!template || !String(template).trim()) throw new ApiError(400, 'Cannot save an empty prompt.');
    const prompt = store.savePrompt({ name, template, notes, variables });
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

// ── Settings (output parameters) ────────────────────────────────────────────

app.get('/api/settings', (req, res) => {
  res.json({ settings: store.getSettings() });
});

app.put('/api/settings', (req, res) => {
  res.json({ settings: store.putSettings(req.body || {}) });
});

// ── History ─────────────────────────────────────────────────────────────────

app.get('/api/history', (req, res) => {
  res.json({ history: store.listHistory() });
});

app.put('/api/history/:id', (req, res) => {
  const entry = store.updateHistory(req.params.id, req.body || {});
  if (!entry) throw new ApiError(404, 'History entry not found.');
  res.json({ entry });
});

app.delete('/api/history/:id', (req, res) => {
  store.deleteHistory(req.params.id);
  res.json({ ok: true });
});

// ── Prompt designer ─────────────────────────────────────────────────────────

app.post(
  '/api/assistant',
  wrap(async (req, res) => {
    const { system, messages } = req.body || {};
    const result = await designPrompt({ system, messages });
    res.json(result);
  })
);

// ── Auto-tagging: tags/description/category for a generation ────────────────

app.post(
  '/api/classify',
  wrap(async (req, res) => {
    const { entryId, prompt, params, imageDataUrl } = req.body || {};
    const entry = store.listHistory().find((h) => h.id === entryId);
    if (!entry) throw new ApiError(404, 'History entry not found.');
    const result = await classifyImage({
      prompt: String(prompt || entry.prompt || ''),
      params: params || {},
      imageDataUrl: typeof imageDataUrl === 'string' ? imageDataUrl : '',
    });
    const updated = store.updateHistory(entryId, result);
    res.json({ entry: updated });
  })
);

// ── Reference images ────────────────────────────────────────────────────────

app.get('/api/references', (req, res) => {
  res.json({ references: store.listReferences() });
});

app.post(
  '/api/references',
  wrap(async (req, res) => {
    const { name, mime, data } = req.body || {};
    if (!data || typeof data !== 'string') throw new ApiError(400, 'No image data provided.');
    let reference;
    try {
      reference = store.addReference({ name, mime, data });
    } catch (e) {
      throw new ApiError(400, e.message || 'Could not save the reference image.');
    }
    res.json({ reference });
  })
);

app.delete('/api/references/:id', (req, res) => {
  const ok = store.deleteReference(req.params.id);
  if (!ok) throw new ApiError(404, 'Reference not found.');
  res.json({ ok: true });
});

// ── Static: generated images, references + built client ─────────────────────

fs.mkdirSync(GENERATED_DIR, { recursive: true });
fs.mkdirSync(REFERENCES_DIR, { recursive: true });
app.use('/generated', express.static(GENERATED_DIR, { maxAge: '7d', immutable: true }));
app.use('/references', express.static(REFERENCES_DIR, { maxAge: '7d', immutable: true }));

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
  const config = openRouterConfig();
  console.log(`\n  Musō 夢想 — image studio`);
  console.log(`  → http://localhost:${PORT}`);
  console.log(`  (open http://<this-mac's-LAN-ip>:${PORT} on your phone)`);
  console.log(`  image model:    ${config.imageModel}`);
  console.log(`  designer model: ${config.assistantModel}`);
  if (!config.apiKey) console.log(`  ⚠ OPENROUTER_API_KEY is not set — add it to .env`);
  console.log('');
});
