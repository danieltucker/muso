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
  setLaneOverrides,
  resolveLane,
  testLane,
  generateImages,
  designPrompt,
  classifyImage,
  screenReference,
} from './lib/openrouter.js';
import { parseDimensions } from './lib/imagedims.js';
import { originOf, isIndexable, wallpaperPageHtml, sitemapXml, injectHomeMeta } from './lib/seo.js';
import {
  hashPassword,
  verifyPassword,
  generateTotpSecret,
  verifyTotp,
  totpUri,
  publicUser,
} from './lib/auth.js';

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

// Lane config (Admin → Keys): per-lane endpoint URL, API key and model,
// each falling back to .env then the built-in defaults. Loaded once here;
// the PUT/test routes re-sync after changes.
function syncLaneOverrides() {
  setLaneOverrides(store.getKeys());
}
syncLaneOverrides();

/** Admin-only view of a lane: configured values + where each came from.
 *  The key itself never leaves the server — only a masked tail. */
function laneStatus(lane) {
  const r = resolveLane(lane);
  return {
    url: r.adminUrl,
    model: r.adminModel,
    keyHint: r.key ? `••••${r.key.slice(-4)}` : '',
    keySource: r.keySource,
    keyRequired: r.keyRequired,
    effective: {
      url: r.url,
      model: r.model,
      urlSource: r.urlSource,
      modelSource: r.modelSource,
    },
  };
}
function keyStatusResponse() {
  return { image: laneStatus('image'), chat: laneStatus('chat') };
}

// Behind a reverse proxy (Dockhand/Traefik) req.ip and client protocol come
// from X-Forwarded-*; opt in per deployment so rate limits and IP attribution
// see real clients instead of the proxy. Off by default (direct LAN use).
const TRUST_PROXY = (process.env.TRUST_PROXY || '').trim();
if (TRUST_PROXY) app.set('trust proxy', TRUST_PROXY === 'true' ? true : Number(TRUST_PROXY) || TRUST_PROXY);

// Body size limits: tiny by default so anonymous callers can't amplify memory
// with giant payloads; generous only where big payloads are legitimate
// (image uploads, generation references, designer attachments, saved chats).
const BIG_JSON = express.json({ limit: '24mb' });
const MEDIUM_JSON = express.json({ limit: '4mb' });
app.use(['/api/references', '/api/generate', '/api/assistant'], BIG_JSON);
app.use(['/api/classify', '/api/designer/conversations'], MEDIUM_JSON);
app.use(express.json({ limit: '96kb' }));

// Basic hardening headers. The CSP is strict on scripts (the built client has
// no inline scripts) but allows inline styles, which React's style props need.
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self'",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; ')
  );
  next();
});

/** Spend data is admin-only intel: strip cost from every non-admin response. */
function redactCost(entry, req) {
  if (!entry || req.user?.role === 'admin') return entry;
  const { cost: _cost, ...rest } = entry;
  return rest;
}

// ── Request logging ─────────────────────────────────────────────────────────

app.use((req, res, next) => {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  if (req.path.startsWith('/api/') && !req.path.startsWith('/api/health')) {
    try {
      // userId (when signed in) powers per-user activity + daily-active stats.
      const u = currentUser(req);
      store.addIpLog({ ip, method: req.method, path: req.path, userId: u?.id });
    } catch {
      // logging is best-effort
    }
  }
  next();
});

// Small helper so async handlers funnel errors through the middleware.
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ── Sessions & auth gate ──────────────────────────────────────────────────────
const SESSION_COOKIE = 'muso_session';
const SESSION_MAX_AGE_S = 30 * 24 * 60 * 60;
const OPEN_SIGNUP = String(process.env.OPEN_SIGNUP ?? 'true').toLowerCase() !== 'false';

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

const sessionToken = (req) => parseCookies(req)[SESSION_COOKIE] || '';

function currentUser(req) {
  const sess = store.getSession(sessionToken(req));
  const u = sess ? store.findUserById(sess.userId) : null;
  // A banned account reads as signed out (banning also drops its sessions).
  return u && !u.banned ? u : null;
}

// Secure cookies only make sense when the app is served over HTTPS (behind a
// proxy); on a plain-HTTP LAN the flag would break sign-in entirely.
const COOKIE_SECURE = String(process.env.COOKIE_SECURE || '').toLowerCase() === 'true';

function setSessionCookie(res, token) {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_MAX_AGE_S}${
      COOKIE_SECURE ? '; Secure' : ''
    }`
  );
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
}

// While no accounts exist the app runs open (single-tenant legacy mode); the
// first registration creates the admin owner and claims the pre-account data.
app.use((req, res, next) => {
  req.user = currentUser(req);
  next();
});

function requireAuth(req, res, next) {
  if (store.listUsers().length === 0) return next();
  if (!req.user) {
    return res.status(401).json({ error: 'Sign in to use Musō.', code: 'auth-required' });
  }
  next();
}

/** The image library is shared: any signed-in user may view any entry. */
function historyEntry(req, id) {
  return store.listHistory().find((h) => h.id === id) ?? null;
}

/** Entries may only be modified by their owner, an admin — or anything in
    open mode (no accounts yet). */
function editableHistoryEntry(req, id) {
  const entry = historyEntry(req, id);
  if (!entry) return null;
  if (req.user && req.user.role !== 'admin' && entry.userId !== req.user.id) return null;
  return entry;
}

// Fixed scrypt pair computed once at boot: unknown usernames still burn the
// same hashing time as real ones (removes the login timing oracle).
const { salt: DUMMY_SALT, hash: DUMMY_HASH } = hashPassword('muso-timing-equalizer');

// Login brute-force protection, same shape as the admin gate.
const authAttempts = new Map();
const AUTH_MAX_FAILS = 8;
const AUTH_LOCK_MS = 15 * 60 * 1000;

function authLockedMinutes(req) {
  const rec = authAttempts.get(req.ip || req.socket?.remoteAddress || 'unknown');
  if (!rec || rec.lockedUntil <= Date.now()) return 0;
  return Math.max(1, Math.ceil((rec.lockedUntil - Date.now()) / 60000));
}

function noteAuthFail(req) {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  const rec = authAttempts.get(ip) || { fails: 0, lockedUntil: 0 };
  rec.fails += 1;
  if (rec.fails >= AUTH_MAX_FAILS) {
    rec.lockedUntil = Date.now() + AUTH_LOCK_MS;
    rec.fails = 0;
  }
  authAttempts.set(ip, rec);
}

function clearAuthFails(req) {
  authAttempts.delete(req.ip || req.socket?.remoteAddress || 'unknown');
}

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

/** Gate for the admin panel: ADMIN_KEY, or a signed-in user with the admin role. */
function requireAdmin(req, res, next) {
  if (req.user?.role === 'admin') return next();
  const key = process.env.ADMIN_KEY;
  if (!key) {
    return res.status(403).json({
      error: 'The admin panel is disabled. Set ADMIN_KEY in .env, or sign in with an admin account.',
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

// ── Credit-burn guard ────────────────────────────────────────────────────────
// The endpoints that call OpenRouter get a generous per-user sliding window:
// plenty for human use, but a runaway loop or a stolen session can't drain
// the balance. In-memory and LAN-scale, like the lockout maps above.
const creditHits = new Map(); // key → timestamps (last 60s)
const CREDIT_WINDOW_MS = 60_000;

function creditGuard(limitPerMin) {
  return (req, res, next) => {
    const key = req.user?.id || req.ip || 'anonymous';
    const now = Date.now();
    const hits = (creditHits.get(key) || []).filter((t) => now - t < CREDIT_WINDOW_MS);
    if (hits.length >= limitPerMin) {
      return res.status(429).json({ error: 'Too many requests — give it a minute before trying again.' });
    }
    hits.push(now);
    creditHits.set(key, hits);
    if (creditHits.size > 1000) {
      for (const [k, v] of creditHits) if (!v.length || now - v[v.length - 1] > CREDIT_WINDOW_MS) creditHits.delete(k);
    }
    next();
  };
}

// Raster-only: generated files never land on disk as .svg (a served SVG can
// carry script from our origin); anything unexpected falls back to png.
const EXT_BY_MIME = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

// ── Meta ────────────────────────────────────────────────────────────────────

app.get('/api/health', (req, res) => {
  const image = resolveLane('image');
  const chat = resolveLane('chat');
  // A lane is ready when it has a key, or points at its own (local) endpoint.
  const ready = (l) => Boolean(l.key) || !l.keyRequired;
  res.json({
    ok: true,
    openrouter: ready(image) || ready(chat),
    imageModel: image.model,
    assistantModel: chat.model,
    adminEnabled: Boolean(process.env.ADMIN_KEY),
    categories: store.getConfig().categories,
  });
});

// ── Auth ──────────────────────────────────────────────────────────────────────
app.get('/api/auth/me', (req, res) => {
  res.json({
    user: publicUser(req.user),
    openMode: store.listUsers().length === 0,
    signupOpen: OPEN_SIGNUP,
  });
});

app.post(
  '/api/auth/register',
  wrap(async (req, res) => {
    const locked = authLockedMinutes(req);
    if (locked) {
      throw new ApiError(429, `Too many attempts — locked for about ${locked} minute${locked === 1 ? '' : 's'}.`);
    }
    const { username, password } = req.body || {};
    const name = String(username || '').trim();
    if (!/^[A-Za-z0-9_-]{3,32}$/.test(name)) {
      throw new ApiError(400, 'Username must be 3-32 letters, numbers, hyphens or underscores.');
    }
    if (String(password || '').length < 8) throw new ApiError(400, 'Password must be at least 8 characters.');
    if (store.findUserByUsername(name)) throw new ApiError(409, 'That username is taken.');
    const first = store.listUsers().length === 0;
    if (!first && !OPEN_SIGNUP) {
      throw new ApiError(403, 'Sign-ups are disabled (OPEN_SIGNUP=false). Ask an admin to create your account.');
    }
    const { salt, hash } = hashPassword(password);
    // The first account becomes the admin owner and claims pre-account data.
    const user = store.addUser({ username: name, passwordHash: hash, salt, role: first ? 'admin' : 'user' });
    const claimed = first ? store.claimLegacy(user.id) : null;
    const token = store.createSession(user.id);
    setSessionCookie(res, token);
    res.json({ user: publicUser(user), claimed });
  })
);

app.post(
  '/api/auth/login',
  wrap(async (req, res) => {
    const locked = authLockedMinutes(req);
    if (locked) {
      throw new ApiError(429, `Too many attempts — locked for about ${locked} minute${locked === 1 ? '' : 's'}.`);
    }
    const { username, password, totp } = req.body || {};
    const user = store.findUserByUsername(String(username || '').trim());
    if (!user) {
      // Run the same scrypt cost as a real check so response timing can't
      // reveal whether a username exists.
      verifyPassword(String(password || ''), DUMMY_SALT, DUMMY_HASH);
      noteAuthFail(req);
      throw new ApiError(401, 'Invalid username or password.');
    }
    if (!verifyPassword(String(password || ''), user.salt, user.passwordHash)) {
      noteAuthFail(req);
      throw new ApiError(401, 'Invalid username or password.');
    }
    if (user.banned) {
      throw new ApiError(403, 'This account has been banned.');
    }
    if (user.totpSecret) {
      const code = String(totp || '').trim();
      if (!/^\d{6}$/.test(code)) {
        throw new ApiError(401, 'Enter the 6-digit code from your authenticator app.', 'totp-required');
      }
      if (!verifyTotp(user.totpSecret, code)) {
        noteAuthFail(req);
        throw new ApiError(401, 'That code did not match.');
      }
    }
    clearAuthFails(req);
    store.updateUser(user.id, { lastLoginAt: new Date().toISOString() });
    const token = store.createSession(user.id);
    setSessionCookie(res, token);
    res.json({ user: publicUser(store.findUserById(user.id)) });
  })
);

app.post('/api/auth/logout', (req, res) => {
  const token = sessionToken(req);
  if (token) store.deleteSession(token);
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.post(
  '/api/auth/password',
  requireAuth,
  wrap(async (req, res) => {
    const { current, next: newPassword } = req.body || {};
    if (!verifyPassword(String(current || ''), req.user.salt, req.user.passwordHash)) {
      throw new ApiError(401, 'Current password is incorrect.');
    }
    if (String(newPassword || '').length < 8) throw new ApiError(400, 'New password must be at least 8 characters.');
    const { salt, hash } = hashPassword(newPassword);
    store.updateUser(req.user.id, { passwordHash: hash, salt });
    // keep this session alive, drop every other one
    store.deleteSessionsExcept(sessionToken(req));
    res.json({ ok: true });
  })
);

app.post('/api/auth/2fa/start', requireAuth, (req, res) => {
  const secret = generateTotpSecret();
  store.updateUser(req.user.id, { totpPending: secret });
  res.json({ secret, uri: totpUri(secret, req.user.username) });
});

app.post(
  '/api/auth/2fa/enable',
  requireAuth,
  wrap(async (req, res) => {
    const pending = req.user.totpPending;
    if (!pending) throw new ApiError(400, 'Start 2FA enrolment first.');
    if (!verifyTotp(pending, String(req.body?.code || ''))) {
      throw new ApiError(400, 'That code did not match — check your authenticator app and try again.');
    }
    store.updateUser(req.user.id, { totpSecret: pending, totpPending: null });
    res.json({ user: publicUser(store.findUserById(req.user.id)) });
  })
);

app.post(
  '/api/auth/2fa/disable',
  requireAuth,
  wrap(async (req, res) => {
    if (!verifyPassword(String(req.body?.password || ''), req.user.salt, req.user.passwordHash)) {
      throw new ApiError(401, 'Password is incorrect.');
    }
    store.updateUser(req.user.id, { totpSecret: null, totpPending: null });
    res.json({ user: publicUser(store.findUserById(req.user.id)) });
  })
);

// ── Generation ──────────────────────────────────────────────────────────────

app.post(
  '/api/generate',
  requireAuth,
  creditGuard(30),
  wrap(async (req, res) => {
    const { prompt, template, images = [], params = {}, private: makePrivate = false } = req.body || {};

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
      model: resolveLane('image').model,
      prompt: String(prompt),
      template: String(template || ''),
      params,
      images: files,
      cost: result.cost,
      userId: req.user?.id || null,
      private: Boolean(makePrivate),
    };
    store.addHistory(entry);

    res.json({ entry: redactCost(entry, req) });
  })
);

// ── Prompt library ──────────────────────────────────────────────────────────

app.get('/api/prompts', requireAuth, (req, res) => {
  const all = store.listPrompts();
  res.json({ prompts: all.filter((p) => !req.user || p.userId === req.user.id) });
});

app.post(
  '/api/prompts',
  requireAuth,
  wrap(async (req, res) => {
    const { name, template, notes, variables } = req.body || {};
    if (!template || !String(template).trim()) throw new ApiError(400, 'Cannot save an empty prompt.');
    const prompt = store.savePrompt({ name, template, notes, variables, userId: req.user?.id || null });
    res.json({ prompt });
  })
);

app.put(
  '/api/prompts/:id',
  requireAuth,
  wrap(async (req, res) => {
    const existing = store.listPrompts().find((p) => p.id === req.params.id);
    if (!existing || (req.user && existing.userId !== req.user.id)) throw new ApiError(404, 'Prompt not found.');
    const prompt = store.updatePrompt(req.params.id, req.body || {});
    if (!prompt) throw new ApiError(404, 'Prompt not found.');
    res.json({ prompt });
  })
);

app.delete('/api/prompts/:id', requireAuth, (req, res) => {
  const existing = store.listPrompts().find((p) => p.id === req.params.id);
  if (!existing || (req.user && existing.userId !== req.user.id)) throw new ApiError(404, 'Prompt not found.');
  store.deletePrompt(req.params.id);
  res.json({ ok: true });
});

// ── Variables ───────────────────────────────────────────────────────────────

app.get('/api/variables', requireAuth, (req, res) => {
  res.json({ variables: store.getVariables(req.user?.id) });
});

app.put('/api/variables', requireAuth, (req, res) => {
  const variables = store.putVariables(req.user?.id, req.body?.variables || {});
  res.json({ variables });
});

// ── Settings (output parameters) ────────────────────────────────────────────

app.get('/api/settings', requireAuth, (req, res) => {
  res.json({ settings: store.getSettings(req.user?.id) });
});

app.put('/api/settings', requireAuth, (req, res) => {
  res.json({ settings: store.putSettings(req.user?.id, req.body || {}) });
});

// ── History ─────────────────────────────────────────────────────────────────

// Paginated so huge libraries never load at once. Newest first; the client
// walks older pages with offset. The library is public: signed-out visitors
// browse it too (browsing is free — generating and curating need an account).
// Private generations are the exception: they list only for their owner
// (direct links via /api/history/:id and the admin panel still reach them).
app.get('/api/history', (req, res) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const viewer = req.user;
  const all = store.listHistory().filter((h) => !h.private || (viewer && h.userId === viewer.id));
  res.json({
    history: all.slice(offset, offset + limit).map((h) => redactCost(h, req)),
    total: all.length,
  });
});

app.get('/api/history/:id', (req, res) => {
  const entry = historyEntry(req, req.params.id);
  if (!entry) throw new ApiError(404, 'History entry not found.');
  res.json({ entry: redactCost(entry, req) });
});

// Two fields are writable here: the shared ★ Saved flag (shared curation —
// any signed-in user may set it) and the 🔒 private flag (ownership intel —
// only the owner or an admin may change it). Metadata (tags, description,
// category) is set server-side by tagging.
app.put('/api/history/:id', requireAuth, (req, res) => {
  const body = req.body || {};
  if (!historyEntry(req, req.params.id)) throw new ApiError(404, 'History entry not found.');
  if (body.private !== undefined && !editableHistoryEntry(req, req.params.id)) {
    throw new ApiError(404, 'History entry not found.');
  }
  const patch = {};
  if (body.saved !== undefined) patch.saved = Boolean(body.saved);
  if (body.private !== undefined) patch.private = Boolean(body.private);
  const entry = store.updateHistory(req.params.id, patch);
  if (!entry) throw new ApiError(404, 'History entry not found.');
  res.json({ entry: redactCost(entry, req) });
});

// View/download/click analytics also count signed-out visitors — the public
// gallery is where the numbers come from.
app.post('/api/history/:id/event', (req, res) => {
  if (!historyEntry(req, req.params.id)) throw new ApiError(404, 'History entry not found.');
  const entry = store.recordEvent(req.params.id, String(req.body?.event || ''));
  if (!entry) throw new ApiError(404, 'History entry not found.');
  res.json({ entry: redactCost(entry, req) });
});

app.post('/api/history/:id/vote', requireAuth, (req, res) => {
  if (!historyEntry(req, req.params.id)) throw new ApiError(404, 'History entry not found.');
  const entry = store.setVote(req.params.id, req.body?.vote ?? null);
  if (!entry) throw new ApiError(404, 'History entry not found.');
  res.json({ entry: redactCost(entry, req) });
});

app.delete('/api/history/:id', requireAuth, (req, res) => {
  if (!editableHistoryEntry(req, req.params.id)) throw new ApiError(404, 'History entry not found.');
  store.deleteHistory(req.params.id);
  res.json({ ok: true });
});

// ── Prompt designer ─────────────────────────────────────────────────────────

app.post(
  '/api/assistant',
  requireAuth,
  creditGuard(60),
  wrap(async (req, res) => {
    const { system, messages } = req.body || {};
    const result = await designPrompt({ system, messages });
    res.json(result);
  })
);

// ── Designer conversations (saved per user so chats can be revisited) ────────
app.get('/api/designer/conversations', requireAuth, (req, res) => {
  res.json({ conversations: store.listConversations(req.user?.id) });
});

app.post(
  '/api/designer/conversations',
  requireAuth,
  wrap(async (req, res) => {
    const { id, title, messages } = req.body || {};
    if (!Array.isArray(messages) || !messages.length) throw new ApiError(400, 'Nothing to save yet.');
    const conversation = store.saveConversation(req.user?.id, {
      id: id ? String(id) : undefined,
      title: String(title || ''),
      messages,
    });
    res.json({ conversation });
  })
);

app.delete('/api/designer/conversations/:id', requireAuth, (req, res) => {
  store.deleteConversation(req.user?.id, req.params.id);
  res.json({ ok: true });
});

// ── Auto-tagging: tags/description/category for a generation ────────────────

app.post(
  '/api/classify',
  requireAuth,
  creditGuard(60),
  wrap(async (req, res) => {
    const { entryId, prompt, params, imageDataUrl } = req.body || {};
    // Owner or admin: the admin panel's backfill retags the whole shared library.
    const entry = editableHistoryEntry(req, entryId);
    if (!entry) throw new ApiError(404, 'History entry not found.');
    const result = await classifyImage({
      prompt: String(prompt || entry.prompt || ''),
      params: params || {},
      // Same data-URL allowlist the designer enforces: never relay arbitrary
      // client URLs to the provider.
      imageDataUrl:
        typeof imageDataUrl === 'string' && imageDataUrl.startsWith('data:image') ? imageDataUrl : '',
      categories: store.getConfig().categories,
    });
    const updated = store.updateHistory(entryId, result);
    res.json({ entry: redactCost(updated, req) });
  })
);

// ── Admin panel (requires ADMIN_KEY in .env + X-Admin-Key header) ───────────

// ── User management (admin) ──────────────────────────────────────────────────
app.get('/api/admin/users', requireAdmin, (req, res) => {
  res.json({ users: store.listUsers().map(publicUser) });
});

app.post(
  '/api/admin/users',
  requireAdmin,
  wrap(async (req, res) => {
    const { username, password, role } = req.body || {};
    const name = String(username || '').trim();
    if (!/^[A-Za-z0-9_-]{3,32}$/.test(name)) {
      throw new ApiError(400, 'Username must be 3-32 letters, numbers, hyphens or underscores.');
    }
    if (String(password || '').length < 8) throw new ApiError(400, 'Password must be at least 8 characters.');
    if (store.findUserByUsername(name)) throw new ApiError(409, 'That username is taken.');
    const { salt, hash } = hashPassword(password);
    const user = store.addUser({
      username: name,
      passwordHash: hash,
      salt,
      role: role === 'admin' ? 'admin' : 'user',
    });
    res.json({ user: publicUser(user) });
  })
);

/** Reset a user's password and end all of their sessions. */
app.post(
  '/api/admin/users/:id/password',
  requireAdmin,
  wrap(async (req, res) => {
    const user = store.findUserById(req.params.id);
    if (!user) throw new ApiError(404, 'User not found.');
    const password = String(req.body?.password || '');
    if (password.length < 8) throw new ApiError(400, 'Password must be at least 8 characters.');
    const { salt, hash } = hashPassword(password);
    store.updateUser(user.id, { passwordHash: hash, salt });
    store.deleteSessionsForUser(user.id);
    res.json({ ok: true });
  })
);

/** Ban or unban an account. Banning ends all of the user's sessions. */
app.post(
  '/api/admin/users/:id/ban',
  requireAdmin,
  wrap(async (req, res) => {
    const user = store.findUserById(req.params.id);
    if (!user) throw new ApiError(404, 'User not found.');
    if (req.user?.id === user.id) throw new ApiError(400, 'You cannot ban your own account.');
    const banned = req.body?.banned !== false;
    store.updateUser(user.id, { banned, bannedAt: banned ? new Date().toISOString() : null });
    if (banned) store.deleteSessionsForUser(user.id);
    res.json({ user: publicUser(store.findUserById(user.id)) });
  })
);

/** Phone-shaped entries: portrait ratio (w/h ≤ 0.8 covers 4:5 … 9:19.5). */
function isPhoneShaped(entry) {
  const f = entry?.images?.[0];
  if (!f?.width || !f?.height) return false;
  return f.width / f.height <= 0.8;
}

/** One mobile variant per generation, linked back to its source. */
function mobileVariantOf(history, id) {
  return history.find((e) => e.variantOf === id && isPhoneShaped(e)) ?? null;
}

/** Make a phone-shaped variant of a generation: the source image and its
    prompt go back to OpenRouter as references and the model re-renders a
    portrait (9:16, 2K) version — a better take, not the same crop. Costs
    credits like any generation; one variant per entry. */
app.post(
  '/api/history/:id/variant',
  requireAuth,
  creditGuard(30),
  wrap(async (req, res) => {
    const source = store.listHistory().find((h) => h.id === req.params.id);
    if (!source) throw new ApiError(404, 'History entry not found.');
    const all = store.listHistory();
    if (mobileVariantOf(all, source.id)) {
      throw new ApiError(409, 'This image already has a mobile variant.');
    }
    const src = source.images?.[0];
    if (!src?.width || !src?.height) throw new ApiError(400, 'The source image has no dimensions yet.');
    const target = 9 / 16;
    if (src.width / src.height <= target) {
      throw new ApiError(400, 'This image is already phone-shaped.');
    }
    const srcBuf = fs.readFileSync(path.join(GENERATED_DIR, path.basename(src.file)));
    const result = await generateImages({
      prompt: source.prompt,
      images: [{ mime: src.mime || 'image/png', data: srcBuf.toString('base64') }],
      params: { ...source.params, aspectRatio: '9:16', resolution: '2K' },
    });
    if (!result.images.length) {
      throw new ApiError(502, 'OpenRouter returned no images for the mobile variant.');
    }
    const img = result.images[0];
    const ext = EXT_BY_MIME[img.mime] || 'png';
    const file = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
    const buf = Buffer.from(img.data, 'base64');
    fs.writeFileSync(path.join(GENERATED_DIR, file), buf);
    const dims = parseDimensions(buf, img.mime);
    const entry = {
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      model: resolveLane('image').model,
      prompt: source.prompt,
      template: source.template || '',
      params: { ...source.params, aspectRatio: '9:16', resolution: '2K' },
      images: [{ file, url: `/generated/${file}`, mime: img.mime, width: dims?.width ?? null, height: dims?.height ?? null }],
      cost: result.cost,
      userId: req.user?.id || null,
      variantOf: source.id,
      // A variant inherits the source's privacy.
      private: Boolean(source.private),
    };
    store.addHistory(entry);
    // redactCost: spend stays admin-only like every other entry response.
    res.json({ entry: redactCost(entry, req) });
  })
);

/** Admins correct auto-tagging mistakes: tags + category on any entry.
    store.updateHistory normalizes both (lowercase tags, capped; trimmed category). */
app.put(
  '/api/admin/history/:id',
  requireAdmin,
  wrap(async (req, res) => {
    const entry = store.listHistory().find((h) => h.id === req.params.id);
    if (!entry) throw new ApiError(404, 'History entry not found.');
    const updated = store.updateHistory(entry.id, {
      tags: req.body?.tags,
      category: req.body?.category,
    });
    if (!updated) throw new ApiError(404, 'History entry not found.');
    res.json({ entry: updated });
  })
);

/** Everything an admin can see about one account: their images, references and IPs. */
app.get('/api/admin/users/:id/activity', requireAdmin, (req, res) => {
  const user = store.findUserById(req.params.id);
  if (!user) throw new ApiError(404, 'User not found.');
  const history = store.listHistory().filter((h) => h.userId === user.id).slice(0, 200);
  const references = store.listReferences(true).filter((r) => r.userId === user.id);
  // Aggregate the request log into one row per distinct IP for this user.
  const ips = new Map();
  for (const e of store.getIpLog()) {
    if (e.userId !== user.id) continue;
    const rec = ips.get(e.ip) || { ip: e.ip, count: 0, lastAt: e.at };
    rec.count += 1;
    if (e.at > rec.lastAt) rec.lastAt = e.at;
    ips.set(e.ip, rec);
  }
  res.json({ history, references, ips: [...ips.values()].sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1)) });
});

app.get('/api/admin/analytics', requireAdmin, (req, res) => {
  res.json(store.getAnalytics());
});

// ── Lane config: endpoint + key + model per lane (admin-managed) ────────────
// Config lives in the data dir (runtime volume), never in the image or repo.
// Responses only ever expose a masked key hint. Blank fields fall back to
// .env / defaults; a lane set to null clears the whole lane.
const URL_RE = /^https?:\/\/[^\s]{4,290}$/;
const KEY_RE = /^[\x21-\x7e]{8,300}$/; // printable ASCII, single token
const MODEL_RE = /^\S{1,200}$/;

function cleanLaneField(value, re, what) {
  if (value === undefined) return undefined; // untouched
  if (value === null || value === '') return ''; // clear → fall back
  const v = String(value).trim();
  if (!re.test(v)) {
    throw new ApiError(400, `That ${what} doesn’t look right${re === URL_RE ? ' — expected an http(s):// URL' : ''}.`);
  }
  return v;
}

app.get('/api/admin/keys', requireAdmin, (req, res) => {
  res.json(keyStatusResponse());
});

app.put('/api/admin/keys', requireAdmin, (req, res) => {
  const body = req.body || {};
  const patch = {};
  for (const lane of ['image', 'chat']) {
    const p = body[lane];
    if (p === undefined) continue;
    if (p === null) {
      patch[lane] = null;
      continue;
    }
    if (!p || typeof p !== 'object') throw new ApiError(400, 'Each lane takes { url, key, model }.');
    patch[lane] = {
      url: cleanLaneField(p.url, URL_RE, 'endpoint URL'),
      key: cleanLaneField(p.key, KEY_RE, 'API key'),
      model: cleanLaneField(p.model, MODEL_RE, 'model name'),
    };
  }
  store.putKeys(patch);
  syncLaneOverrides();
  res.json(keyStatusResponse());
});

/** Probe a lane's endpoint (GET {url}/models). Optional `config` tests
    values that haven't been saved yet — blank fields use the current ones. */
app.post(
  '/api/admin/keys/test',
  requireAdmin,
  wrap(async (req, res) => {
    const lane = req.body?.lane === 'chat' ? 'chat' : 'image';
    const config = req.body?.config && typeof req.body.config === 'object' ? req.body.config : undefined;
    res.json(await testLane(lane, config));
  })
);

app.get('/api/admin/state', requireAdmin, (req, res) => {
  res.json({
    categories: store.getConfig().categories,
    references: store.listReferences(true),
  });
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

app.get('/api/references', requireAuth, (req, res) => {
  const all = store.listReferences();
  res.json({ references: all.filter((r) => !req.user || r.userId === req.user.id) });
});

app.post(
  '/api/references',
  requireAuth,
  creditGuard(30),
  wrap(async (req, res) => {
    const { name, mime, data } = req.body || {};
    if (!data || typeof data !== 'string') throw new ApiError(400, 'No image data provided.');
    // The 14-image limit is enforced server-side too (the client enforces it
    // in the UI; a scripted client must not be able to fill the disk).
    const active = store.listReferences().filter((r) => !req.user || r.userId === req.user.id).length;
    if (active >= 14) throw new ApiError(400, 'The limit is 14 reference images.');
    let reference;
    try {
      // Record who uploaded it — attribution for a shared/hosted instance.
      reference = store.addReference({ name, mime, data, ip: req.ip, userId: req.user?.id || null });
    } catch (e) {
      throw new ApiError(400, e.message || 'Could not save the reference image.');
    }
    // Screen the upload for adult content (best-effort; nsfw stays null if unavailable).
    const chatLane = resolveLane('chat');
    if (chatLane.key || !chatLane.keyRequired) {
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
app.delete('/api/references/:id', requireAuth, (req, res) => {
  const all = store.listReferences(true);
  const existing = all.find((r) => r.id === req.params.id);
  if (!existing || (req.user && existing.userId !== req.user.id)) {
    throw new ApiError(404, 'Reference not found.');
  }
  const entry = store.markReferenceRemoved(req.params.id, true);
  if (!entry) throw new ApiError(404, 'Reference not found.');
  res.json({ reference: entry });
});

// ── On-demand thumbnails: a preview ladder ──────────────────────────────────
// Small views never pull full-size bytes. Three tiers, each generated and
// cached on first request, served with immutable caching afterwards:
//   tiny   (160px)  — blur-up backdrop that paints instantly behind previews
//   medium (512px)  — the default grid/list preview (flat layout, oldest URLs)
//   large  (1280px) — big-grid tiles, crisp on retina without full-size bytes
// Full-size originals stay reserved for the lightbox, stage hero and downloads.

const THUMB_TIERS = {
  tiny: { dim: 160, quality: 55, sub: 'tiny' },
  medium: { dim: 512, quality: 80, sub: '' },
  large: { dim: 1280, quality: 82, sub: 'large' },
};
const THUMB_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

async function getThumbPath(srcDir, outDir, file, tier = 'medium') {
  const t = THUMB_TIERS[tier] || THUMB_TIERS.medium;
  // basename strips any directory components; the extension allowlist rejects
  // anything else — together they close off path traversal.
  const base = path.basename(String(file || ''));
  const ext = path.extname(base).toLowerCase();
  if (!THUMB_EXT.has(ext)) throw new ApiError(400, 'Unsupported image type for thumbnails.');
  const src = path.join(srcDir, base);
  if (!fs.existsSync(src)) throw new ApiError(404, 'Image not found.');
  const dir = t.sub ? path.join(outDir, t.sub) : outDir;
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, `${base.slice(0, -ext.length)}.jpg`);
  if (!fs.existsSync(out)) {
    const tmp = `${out}.${process.pid}.tmp`;
    try {
      await sharp(src, { failOn: 'none' })
        .rotate()
        .resize(t.dim, t.dim, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: t.quality })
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

const thumbRoute = (srcDir, outDir, tier) =>
  wrap(async (req, res) => {
    const out = await getThumbPath(srcDir, outDir, req.params.file, tier);
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(out);
  });

app.get('/api/thumb/generated/:file', thumbRoute(GENERATED_DIR, GENERATED_THUMBS_DIR, 'medium'));
app.get('/api/thumb/references/:file', thumbRoute(REFERENCES_DIR, REFERENCES_THUMBS_DIR, 'medium'));
app.get('/api/thumb/tiny/generated/:file', thumbRoute(GENERATED_DIR, GENERATED_THUMBS_DIR, 'tiny'));
app.get('/api/thumb/tiny/references/:file', thumbRoute(REFERENCES_DIR, REFERENCES_THUMBS_DIR, 'tiny'));
app.get('/api/thumb/large/generated/:file', thumbRoute(GENERATED_DIR, GENERATED_THUMBS_DIR, 'large'));
app.get('/api/thumb/large/references/:file', thumbRoute(REFERENCES_DIR, REFERENCES_THUMBS_DIR, 'large'));

// ── SEO: crawlable surface for a client-rendered app ────────────────────────
// The SPA is invisible to crawlers, so the indexable pages live here:
// robots.txt, a sitemap of every public wallpaper, and a server-rendered
// page per image (/wallpaper/<id>) with title, description, OG tags and
// JSON-LD. Private and NSFW entries still render (direct links keep working)
// but are marked noindex and kept out of the sitemap.

app.get('/robots.txt', (req, res) => {
  res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${originOf(req)}/sitemap.xml\n`);
});

app.get('/sitemap.xml', (req, res) => {
  res.type('application/xml').send(sitemapXml(store.listHistory(), originOf(req)));
});

app.get('/wallpaper/:id', (req, res) => {
  const entry = store.listHistory().find((h) => h.id === req.params.id);
  if (!entry || !entry.images?.[0]?.file) {
    return res
      .status(404)
      .type('html')
      .send('<!doctype html><meta charset="utf-8"><title>Not found — Musō</title><p>That wallpaper no longer exists. <a href="/">Back to Musō</a></p>');
  }
  // Private generations and NSFW flags stay out of search indexes.
  if (!isIndexable(entry)) res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.type('html').send(wallpaperPageHtml(entry, originOf(req), { noindex: !isIndexable(entry) }));
});

// ── Static: generated images, references + built client ─────────────────────

fs.mkdirSync(GENERATED_DIR, { recursive: true });
fs.mkdirSync(REFERENCES_DIR, { recursive: true });
app.use('/generated', express.static(GENERATED_DIR, { maxAge: '7d', immutable: true }));
app.use('/references', express.static(REFERENCES_DIR, { maxAge: '7d', immutable: true }));

// The built shell is cached and re-read only when it changes on disk.
let shellCache = { mtimeMs: -1, html: '' };
function readShell() {
  const file = path.join(CLIENT_DIST, 'index.html');
  const mtimeMs = fs.statSync(file).mtimeMs;
  if (mtimeMs !== shellCache.mtimeMs) shellCache = { mtimeMs, html: fs.readFileSync(file, 'utf8') };
  return shellCache.html;
}

if (fs.existsSync(CLIENT_DIST)) {
  // Home gets absolute canonical/OG tags injected per request (the static
  // shell can't know the deployment's origin), with the newest public image
  // as the share/OG preview.
  app.get('/', (req, res) => {
    const preview = store.listHistory().find((e) => isIndexable(e) && !e.variantOf);
    const ogImage = preview ? `${originOf(req)}/generated/${encodeURIComponent(preview.images[0].file)}` : '';
    res.type('html').send(injectHomeMeta(readShell(), originOf(req), ogImage));
  });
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
  res.status(status).json({
    error: err.message || 'Unexpected server error.',
    ...(err.code ? { code: err.code } : {}),
  });
});

app.listen(PORT, () => {
  const image = resolveLane('image');
  const chat = resolveLane('chat');
  console.log(`\n  Musō 夢想 — image studio`);
  console.log(`  → http://localhost:${PORT}`);
  console.log(`  (open http://<this-mac's-LAN-ip>:${PORT} on your phone)`);
  console.log(`  image lane:    ${image.model} @ ${image.url}`);
  console.log(`  designer lane: ${chat.model} @ ${chat.url}`);
  const ready = (l) => Boolean(l.key) || !l.keyRequired;
  if (!ready(image) || !ready(chat)) {
    console.log(`  ⚠ A lane has no API key — set keys in Admin → Keys, or add OPENROUTER_API_KEY to .env`);
  }
  console.log('');
});
