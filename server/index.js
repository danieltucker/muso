import dotenv from 'dotenv';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

import {
  store,
  GENERATED_DIR,
  REFERENCES_DIR,
  GENERATED_THUMBS_DIR,
  REFERENCES_THUMBS_DIR,
} from './lib/store.js';
import {
  ApiError,
  openRouterConfig,
  generateImages,
  designPrompt,
  classifyImage,
  screenReference,
} from './lib/openrouter.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIST = path.resolve(__dirname, '..', 'client', 'dist');
const PORT = Number(process.env.PORT) || 5180;

// Load environment files no matter what cwd the process starts in:
// project root, then server/ (a common place for it), then cwd. First file
// wins for each variable; nothing is baked into the image.
dotenv.config({ path: path.resolve(__dirname, '..', '.env') });
dotenv.config({ path: path.resolve(__dirname, '.env') });
dotenv.config();

const app = express();
app.use(express.json({ limit: '64mb' }));

// ── IP bans & request logging ───────────────────────────────────────────────

app.use((req, res, next) => {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  if (store.getBans().includes(ip)) {
    return res.status(403).json({ error: 'Access denied.' });
  }
  if (req.path.startsWith('/api/') && !req.path.startsWith('/api/health')) {
    try {
      store.addIpLog({ ip, method: req.method, path: req.path });
    } catch {
      // logging is best-effort
    }
  }
  next();
});

// Small helper so async handlers funnel errors through the middleware.
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ── Admin brute-force protection ─────────────────────────────────────────────
// Failed admin-key attempts are counted per IP. After ADMIN_MAX_FAILS misses
// the address is locked out for ADMIN_LOCK_MS; a correct key clears the count.
// The lock is in-memory (a restart clears it), which is plenty for a LAN app.
const adminAttempts = new Map(); // ip → { fails, lockedUntil }
const ADMIN_MAX_FAILS = 8;
const ADMIN_LOCK_MS = 15 * 60 * 1000;

/** Timing-safe key check: SHA-256 both sides so neither length nor content
 *  leaks through response timing. */
function adminKeyMatches(provided) {
  const expected = process.env.ADMIN_KEY || '';
  if (typeof provided !== 'string' || !provided || !expected) return false;
  const a = crypto.createHash('sha256').update(expected).digest();
  const b = crypto.createHash('sha256').update(provided).digest();
  return crypto.timingSafeEqual(a, b);
}

/** Gate for the admin panel. Enabled only when ADMIN_KEY is set in .env. */
function requireAdmin(req, res, next) {
  const key = process.env.ADMIN_KEY;
  if (!key) {
    return res.status(403).json({
      error: 'The admin panel is disabled. Set ADMIN_KEY in .env and restart the server to enable it.',
    });
  }

  // Keep the attempt map small.
  const now = Date.now();
  if (adminAttempts.size > 500) {
    for (const [addr, rec] of adminAttempts) {
      if (rec.lockedUntil < now && rec.fails === 0) adminAttempts.delete(addr);
    }
  }

  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  const record = adminAttempts.get(ip) || { fails: 0, lockedUntil: 0 };
  if (record.lockedUntil > now) {
    const mins = Math.max(1, Math.ceil((record.lockedUntil - now) / 60000));
    return res.status(429).json({
      error: `Too many failed admin-key attempts — this address is locked for about ${mins} minute${mins === 1 ? '' : 's'}.`,
    });
  }

  if (!adminKeyMatches(req.get('X-Admin-Key'))) {
    record.fails += 1;
    if (record.fails >= ADMIN_MAX_FAILS) {
      record.lockedUntil = now + ADMIN_LOCK_MS;
      record.fails = 0;
    }
    adminAttempts.set(ip, record);
    return res.status(401).json({ error: 'Invalid admin key.' });
  }

  adminAttempts.delete(ip);
  next();
}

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
    adminEnabled: Boolean(process.env.ADMIN_KEY),
    categories: store.getConfig().categories,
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

// Paginated so huge libraries never load at once. Newest first; the client
// walks older pages with offset. (store.listHistory keeps the full list.)
app.get('/api/history', (req, res) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const all = store.listHistory();
  res.json({ history: all.slice(offset, offset + limit), total: all.length });
});

app.get('/api/history/:id', (req, res) => {
  const entry = store.listHistory().find((h) => h.id === req.params.id);
  if (!entry) throw new ApiError(404, 'History entry not found.');
  res.json({ entry });
});

app.put('/api/history/:id', (req, res) => {
  const entry = store.updateHistory(req.params.id, req.body || {});
  if (!entry) throw new ApiError(404, 'History entry not found.');
  res.json({ entry });
});

app.post('/api/history/:id/event', (req, res) => {
  const entry = store.recordEvent(req.params.id, String(req.body?.event || ''));
  if (!entry) throw new ApiError(404, 'History entry not found.');
  res.json({ entry });
});

app.post('/api/history/:id/vote', (req, res) => {
  const entry = store.setVote(req.params.id, req.body?.vote ?? null);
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
      categories: store.getConfig().categories,
    });
    const updated = store.updateHistory(entryId, result);
    res.json({ entry: updated });
  })
);

// ── Admin panel (requires ADMIN_KEY in .env + X-Admin-Key header) ───────────

app.get('/api/admin/state', requireAdmin, (req, res) => {
  res.json({
    ips: store.getIpLog().slice(-100).reverse(),
    bans: store.getBans(),
    categories: store.getConfig().categories,
    references: store.listReferences(true),
  });
});

app.post('/api/admin/bans', requireAdmin, (req, res) => {
  const bans = store.addBan(req.body?.ip);
  res.json({ bans });
});

app.delete('/api/admin/bans', requireAdmin, (req, res) => {
  const bans = store.removeBan(String(req.query.ip || ''));
  res.json({ bans });
});

app.delete('/api/admin/ips', requireAdmin, (req, res) => {
  store.clearIpLog();
  res.json({ ok: true });
});

app.put('/api/admin/categories', requireAdmin, (req, res) => {
  res.json({ config: store.putConfig(req.body || {}) });
});

// Restore a soft-removed reference (back into everyone's prompt view).
app.post('/api/admin/references/:id/restore', requireAdmin, (req, res) => {
  const entry = store.markReferenceRemoved(req.params.id, false);
  if (!entry) throw new ApiError(404, 'Reference not found.');
  res.json({ reference: entry });
});

// Hard delete: file + thumbnail + manifest entry.
app.delete('/api/admin/references/:id', requireAdmin, (req, res) => {
  const ok = store.deleteReference(req.params.id);
  if (!ok) throw new ApiError(404, 'Reference not found.');
  res.json({ ok: true });
});

app.post(
  '/api/admin/references/:id/scan',
  requireAdmin,
  wrap(async (req, res) => {
    const reference = store.listReferences().find((r) => r.id === req.params.id);
    if (!reference) throw new ApiError(404, 'Reference not found.');
    const buf = fs.readFileSync(path.join(REFERENCES_DIR, path.basename(reference.file)));
    const result = await screenReference({
      name: reference.name,
      imageDataUrl: `data:${reference.mime};base64,${buf.toString('base64')}`,
    });
    if (!result) throw new ApiError(502, 'The model did not return a valid screening result.');
    res.json({ reference: store.updateReference(reference.id, result) });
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
      // Record who uploaded it — attribution for a shared/hosted instance.
      reference = store.addReference({ name, mime, data, ip: req.ip });
    } catch (e) {
      throw new ApiError(400, e.message || 'Could not save the reference image.');
    }
    // Screen the upload for adult content (best-effort; nsfw stays null if unavailable).
    if (openRouterConfig().apiKey) {
      try {
        const result = await screenReference({
          name: reference.name,
          imageDataUrl: `data:${reference.mime};base64,${data}`,
        });
        if (result) reference = store.updateReference(reference.id, result) || reference;
      } catch {
        // screening is best-effort
      }
    }
    res.json({ reference });
  })
);

// Removing from the prompt is a SOFT delete: the prompt view hides the
// reference but the file stays on the server (admin can restore or purge).
app.delete('/api/references/:id', (req, res) => {
  const entry = store.markReferenceRemoved(req.params.id, true);
  if (!entry) throw new ApiError(404, 'Reference not found.');
  res.json({ reference: entry });
});

// ── On-demand thumbnails ─────────────────────────────────────────────────────
// Small views (grids, lists, menus) request these instead of full-size files.
// The first request for an image generates and caches a ≤512px JPEG; later
// requests are served from disk with immutable caching.

const THUMB_MAX_DIM = 512;
const THUMB_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

async function getThumbPath(srcDir, outDir, file) {
  // basename strips any directory components; the extension allowlist rejects
  // anything else — together they close off path traversal.
  const base = path.basename(String(file || ''));
  const ext = path.extname(base).toLowerCase();
  if (!THUMB_EXT.has(ext)) throw new ApiError(400, 'Unsupported image type for thumbnails.');
  const src = path.join(srcDir, base);
  if (!fs.existsSync(src)) throw new ApiError(404, 'Image not found.');
  const out = path.join(outDir, `${base.slice(0, -ext.length)}.jpg`);
  if (!fs.existsSync(out)) {
    const tmp = `${out}.${process.pid}.tmp`;
    try {
      await sharp(src, { failOn: 'none' })
        .rotate()
        .resize(THUMB_MAX_DIM, THUMB_MAX_DIM, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 80 })
        .toFile(tmp);
      fs.renameSync(tmp, out); // atomic publish
    } catch {
      try {
        fs.unlinkSync(tmp);
      } catch {
        // nothing to clean
      }
      throw new ApiError(502, 'Could not build a thumbnail for this image.');
    }
  }
  return out;
}

const thumbRoute = (srcDir, outDir) =>
  wrap(async (req, res) => {
    const out = await getThumbPath(srcDir, outDir, req.params.file);
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(out);
  });

app.get('/api/thumb/generated/:file', thumbRoute(GENERATED_DIR, GENERATED_THUMBS_DIR));
app.get('/api/thumb/references/:file', thumbRoute(REFERENCES_DIR, REFERENCES_THUMBS_DIR));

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
