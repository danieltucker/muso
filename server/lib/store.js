import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseDimensions } from './imagedims.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const DATA_DIR = process.env.MUSO_DATA_DIR
  ? path.resolve(process.env.MUSO_DATA_DIR)
  : path.resolve(__dirname, '..', 'data');
export const GENERATED_DIR = path.join(DATA_DIR, 'generated');
export const REFERENCES_DIR = path.join(DATA_DIR, 'references');
// On-demand thumbnails (server/lib thumbs): small views never pull full-size bytes.
export const GENERATED_THUMBS_DIR = path.join(DATA_DIR, 'thumbs', 'generated');
export const REFERENCES_THUMBS_DIR = path.join(DATA_DIR, 'thumbs', 'references');

const FILES = {
  prompts: path.join(DATA_DIR, 'prompts.json'),
  variables: path.join(DATA_DIR, 'variables.json'),
  settings: path.join(DATA_DIR, 'settings.json'),
  history: path.join(DATA_DIR, 'history.json'),
  references: path.join(DATA_DIR, 'references.json'),
  config: path.join(DATA_DIR, 'config.json'),
  iplog: path.join(DATA_DIR, 'iplog.json'),
  users: path.join(DATA_DIR, 'users.json'),
  sessions: path.join(DATA_DIR, 'sessions.json'),
  conversations: path.join(DATA_DIR, 'conversations.json'),
  keys: path.join(DATA_DIR, 'keys.json'),
};

// Library retention: the newest N generations are kept, older ones are dropped
// (and their files deleted). Configurable so large libraries can opt in.
const HISTORY_LIMIT = Math.max(1, Number(process.env.MUSO_HISTORY_LIMIT) || 200);
const IPLOG_LIMIT = 3000;

/** Best-effort removal of every thumbnail tier for a generated file.
    Layout: <dir>/<base>.jpg (medium) plus <dir>/tiny/ and <dir>/large/. */
function unlinkThumb(dir, file) {
  const base = path.basename(String(file || ''));
  const ext = path.extname(base);
  const stem = base.slice(0, -ext.length) || base;
  for (const p of [
    path.join(dir, `${stem}.jpg`),
    path.join(dir, 'tiny', `${stem}.jpg`),
    path.join(dir, 'large', `${stem}.jpg`),
  ]) {
    try {
      fs.unlinkSync(p);
    } catch {
      // already gone — fine
    }
  }
}

export const DEFAULT_CATEGORIES = [
  'Nature',
  'Space',
  'Cityscape',
  'Abstract',
  'Illustration',
  'Photograph',
  'Fantasy',
  'Minimal',
  'Other',
];

const VARIABLE_TYPES = ['text', 'select', 'multi', 'random', 'number', 'builtin'];
const BUILTIN_KINDS = ['today', 'time', 'season'];

function toNumberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function normalizeHistoryEntry(entry) {
  const params = entry.params && typeof entry.params === 'object' ? entry.params : {};
  const count = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  };
  return {
    ...entry,
    saved: Boolean(entry.saved),
    // Legacy Gemini-era params used different key names; normalize so filters work on old entries.
    params: {
      aspectRatio: params.aspectRatio || 'auto',
      resolution: params.resolution || params.imageSize || 'auto',
      quality: params.quality || 'auto',
      outputFormat: params.outputFormat || params.mimeType || 'auto',
      background: params.background || 'auto',
      n: Number(params.n) > 1 ? Number(params.n) : 1,
      seed: params.seed !== undefined && params.seed !== null ? String(params.seed) : '',
    },
    tags: Array.isArray(entry.tags)
      ? entry.tags.map((t) => String(t).toLowerCase().trim()).filter(Boolean).slice(0, 12)
      : [],
    description: String(entry.description ?? ''),
    category: String(entry.category ?? ''),
    nsfw: Boolean(entry.nsfw),
    // Private generations show in the gallery to their owner only.
    private: Boolean(entry.private),
    views: count(entry.views),
    downloads: count(entry.downloads),
    clicks: count(entry.clicks),
    likes: count(entry.likes),
    dislikes: count(entry.dislikes),
    vote: entry.vote === 1 || entry.vote === -1 ? entry.vote : 0,
  };
}

/** Lazily measure generated files that predate dimension tracking, then persist once. */
function backfillDimensions(history) {
  let dirty = false;
  for (const entry of history) {
    for (const file of entry.images || []) {
      if (file.width && file.height) continue;
      try {
        const buf = fs.readFileSync(path.join(GENERATED_DIR, path.basename(file.file)));
        const dims = parseDimensions(buf, file.mime);
        if (dims) {
          file.width = dims.width;
          file.height = dims.height;
          dirty = true;
        }
      } catch {
        // file missing — leave dims unknown
      }
    }
  }
  if (dirty) writeJSON(FILES.history, history);
  return history;
}

/** One lane's config; tolerates the legacy bare-key string shape. */
function normalizeLaneConfig(raw) {
  if (typeof raw === 'string') return { url: '', key: raw.trim(), model: '' };
  const lane = raw && typeof raw === 'object' ? raw : {};
  const clean = (v) => (typeof v === 'string' ? v.trim() : '');
  return { url: clean(lane.url), key: clean(lane.key), model: clean(lane.model) };
}

function normalizeVariable(item) {
  if (!item || typeof item !== 'object') return null;
  const name = String(item.name ?? '').trim();
  if (!/^[A-Za-z0-9_-]+$/.test(name)) return null;
  return {
    name,
    type: VARIABLE_TYPES.includes(item.type) ? item.type : 'text',
    options: Array.isArray(item.options)
      ? item.options.map((o) => String(o)).filter((o) => o.trim() !== '').slice(0, 50)
      : [],
    value: String(item.value ?? ''),
    selected: Array.isArray(item.selected)
      ? item.selected.map((s) => String(s)).filter((s) => s.trim() !== '').slice(0, 50)
      : [],
    min: toNumberOrNull(item.min),
    max: toNumberOrNull(item.max),
    randomizeNumber: Boolean(item.randomizeNumber),
    builtin: BUILTIN_KINDS.includes(item.builtin) ? item.builtin : '',
    description: String(item.description ?? ''),
  };
}

function normalizeVariableList(list) {
  const clean = [];
  const seen = new Set();
  for (const item of Array.isArray(list) ? list : []) {
    const def = normalizeVariable(item);
    if (!def || seen.has(def.name)) continue;
    seen.add(def.name);
    clean.push(def);
  }
  return clean;
}

export const DEFAULT_SETTINGS = {
  params: {
    aspectRatio: 'auto',
    resolution: 'auto',
    quality: 'auto',
    outputFormat: 'auto',
    background: 'auto',
    n: 1,
    seed: '',
  },
};

function ensureDirs() {
  fs.mkdirSync(GENERATED_DIR, { recursive: true });
  fs.mkdirSync(REFERENCES_DIR, { recursive: true });
  fs.mkdirSync(GENERATED_THUMBS_DIR, { recursive: true });
  fs.mkdirSync(REFERENCES_THUMBS_DIR, { recursive: true });
}

function readJSON(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJSON(file, data) {
  ensureDirs();
  // Write-then-rename: readers never see a half-written file, and a crash
  // mid-write leaves the previous good copy intact (readJSON's fallback would
  // silently report an empty library).
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

export const store = {
  // ── Prompt library ────────────────────────────────────────────────────────
  listPrompts() {
    return readJSON(FILES.prompts, []);
  },

  savePrompt({ name, template, notes = '', variables, userId }) {
    const prompts = this.listPrompts();
    const entry = {
      id: crypto.randomUUID(),
      name: String(name || '').trim() || 'Untitled prompt',
      template: String(template || ''),
      notes: String(notes || ''),
      variables: normalizeVariableList(variables),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      userId: userId || null,
    };
    prompts.unshift(entry);
    writeJSON(FILES.prompts, prompts);
    return entry;
  },

  updatePrompt(id, patch) {
    const prompts = this.listPrompts();
    const entry = prompts.find((p) => p.id === id);
    if (!entry) return null;
    if (patch.name !== undefined) entry.name = String(patch.name).trim() || entry.name;
    if (patch.template !== undefined) entry.template = String(patch.template);
    if (patch.notes !== undefined) entry.notes = String(patch.notes);
    if (patch.variables !== undefined) entry.variables = normalizeVariableList(patch.variables);
    entry.updatedAt = new Date().toISOString();
    writeJSON(FILES.prompts, prompts);
    return entry;
  },

  deletePrompt(id) {
    writeJSON(FILES.prompts, this.listPrompts().filter((p) => p.id !== id));
  },

  // ── Prompt variables (typed definitions) ──────────────────────────────────
  // File shape: legacy array / {name: value} map (open mode), or
  // { [userId]: [definitions] } once accounts exist.
  getVariables(userId) {
    const raw = readJSON(FILES.variables, []);
    if (Array.isArray(raw)) {
      return raw.map(normalizeVariable).filter(Boolean);
    }
    if (raw && typeof raw === 'object') {
      const mine = raw[userId];
      if (Array.isArray(mine)) return mine.map(normalizeVariable).filter(Boolean);
      // Legacy { name: value } map (pre-accounts) → migrate to text variables.
      const isUserMap = Object.values(raw).some((v) => Array.isArray(v));
      if (!isUserMap) {
        return Object.entries(raw)
          .map(([name, value]) => normalizeVariable({ name, type: 'text', value }))
          .filter(Boolean);
      }
      return [];
    }
    return [];
  },

  putVariables(userId, list) {
    const clean = normalizeVariableList(list);
    if (userId) {
      const raw = readJSON(FILES.variables, []);
      const map = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
      map[userId] = clean;
      writeJSON(FILES.variables, map);
    } else {
      writeJSON(FILES.variables, clean);
    }
    return clean;
  },

  // ── Settings (output parameters only — models live in .env) ──────────────
  getSettings(userId) {
    const saved = readJSON(FILES.settings, null);
    let own = null;
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
      // Legacy single-tenant shape {params} only applies in open mode.
      own = saved.params !== undefined ? (userId ? null : saved) : saved[userId] ?? null;
    }
    return {
      params: { ...DEFAULT_SETTINGS.params, ...((own && own.params) || {}) },
    };
  },

  putSettings(userId, patch) {
    const params = { ...this.getSettings(userId).params, ...(patch.params || {}) };
    if (userId) {
      const raw = readJSON(FILES.settings, null);
      const map =
        raw && typeof raw === 'object' && !Array.isArray(raw) && raw.params === undefined ? raw : {};
      map[userId] = { params };
      writeJSON(FILES.settings, map);
    } else {
      writeJSON(FILES.settings, { params });
    }
    return { params };
  },

  // ── Generation history ────────────────────────────────────────────────────
  listHistory() {
    const history = readJSON(FILES.history, []).map(normalizeHistoryEntry);
    return backfillDimensions(history);
  },

  addHistory(entry) {
    const history = this.listHistory();
    history.unshift(normalizeHistoryEntry(entry));
    const kept = history.slice(0, HISTORY_LIMIT);
    // Remove image files belonging to entries that fall off the end.
    for (const dropped of history.slice(HISTORY_LIMIT)) {
      for (const file of dropped.images || []) {
        try {
          fs.unlinkSync(path.join(GENERATED_DIR, path.basename(file.file)));
        } catch {
          // already gone — fine
        }
        unlinkThumb(GENERATED_THUMBS_DIR, file.file);
      }
    }
    writeJSON(FILES.history, kept);
    return entry;
  },

  updateHistory(id, patch) {
    const history = this.listHistory();
    const entry = history.find((h) => h.id === id);
    if (!entry) return null;
    if (patch.saved !== undefined) entry.saved = Boolean(patch.saved);
    if (Array.isArray(patch.tags)) {
      entry.tags = patch.tags.map((t) => String(t).toLowerCase().trim()).filter(Boolean).slice(0, 12);
    }
    if (patch.description !== undefined) entry.description = String(patch.description).slice(0, 500);
    if (patch.category !== undefined) entry.category = String(patch.category).slice(0, 60);
    if (patch.nsfw !== undefined) entry.nsfw = Boolean(patch.nsfw);
    if (patch.private !== undefined) entry.private = Boolean(patch.private);
    writeJSON(FILES.history, history);
    return entry;
  },

  /** Increment an analytics counter (view / download / click). */
  recordEvent(id, event) {
    const history = this.listHistory();
    const entry = history.find((h) => h.id === id);
    if (!entry) return null;
    if (event === 'view') entry.views += 1;
    else if (event === 'download') entry.downloads += 1;
    else if (event === 'click') entry.clicks += 1;
    else return entry; // unknown event — no-op
    writeJSON(FILES.history, history);
    return entry;
  },

  /** Set the viewer's vote; keeps the like/dislike counters in sync. */
  setVote(id, vote) {
    const history = this.listHistory();
    const entry = history.find((h) => h.id === id);
    if (!entry) return null;
    const prev = entry.vote === 1 || entry.vote === -1 ? entry.vote : 0;
    const next = vote === 'like' ? 1 : vote === 'dislike' ? -1 : 0;
    if (prev === 1) entry.likes = Math.max(0, entry.likes - 1);
    if (prev === -1) entry.dislikes = Math.max(0, entry.dislikes - 1);
    if (next === 1) entry.likes += 1;
    if (next === -1) entry.dislikes += 1;
    entry.vote = next;
    writeJSON(FILES.history, history);
    return entry;
  },

  deleteHistory(id) {
    const history = this.listHistory();
    const entry = history.find((h) => h.id === id);
    if (entry) {
      for (const file of entry.files || entry.images || []) {
        try {
          fs.unlinkSync(path.join(GENERATED_DIR, path.basename(file.file)));
        } catch {
          // already gone — fine
        }
        unlinkThumb(GENERATED_THUMBS_DIR, file.file);
      }
    }
    writeJSON(FILES.history, history.filter((h) => h.id !== id));
  },

  // ── Reference images (persisted so {{tokens}} survive across sessions) ────
  /** The full manifest, including soft-removed entries. Writes must use this
   *  so removing one from prompts never drops others. */
  rawReferences() {
    return readJSON(FILES.references, []);
  },

  /** References shown in prompts: everything except soft-removed ones,
   *  unless includeRemoved (the admin panel wants those). */
  listReferences(includeRemoved = false) {
    const all = this.rawReferences();
    return includeRemoved ? all : all.filter((r) => !r.removed);
  },

  addReference({ name, mime, data, ip, userId }) {
    // Raster allowlist: SVG (and other exotic image/*) would land on disk and
    // then be decoded by sharp/librsvg — a known attack surface — and SVGs can
    // carry script. Only the three raster formats the UI actually handles.
    const type = String(mime || '');
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(type)) {
      throw new Error('Only PNG, JPEG or WebP images can be uploaded.');
    }
    const buf = Buffer.from(String(data), 'base64');
    // Decompression-bomb guard: check declared pixel size from the header
    // (cheap, no decode) so a tiny compressed file claiming enormous
    // dimensions can't OOM the server on the first thumbnail decode.
    const dims = parseDimensions(buf, type);
    if (dims && (dims.width > 16384 || dims.height > 16384 || dims.width * dims.height > 64_000_000)) {
      throw new Error('That image is too large in pixels — export a smaller version.');
    }
    const manifest = this.rawReferences();
    const taken = new Set(manifest.map((r) => r.token));
    const base =
      String(name || '')
        .replace(/\.[^.]+$/, '')
        .replace(/[^A-Za-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'image';
    let token = base;
    let i = 2;
    while (taken.has(token)) token = `${base}-${i++}`;

    const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[type];
    const file = `${token}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
    fs.writeFileSync(path.join(REFERENCES_DIR, file), buf);

    const entry = {
      id: crypto.randomUUID(),
      token,
      name: String(name || `${token}.${ext}`),
      mime,
      file,
      url: `/references/${file}`,
      createdAt: new Date().toISOString(),
      /** null = not yet screened by the assistant model */
      nsfw: null,
      description: '',
      /** IP that uploaded it — attribution for a shared/hosted instance */
      ip: String(ip || ''),
      /** owning user (null in open mode / legacy until claimed) */
      userId: userId || null,
      /** soft-removed from prompts but kept on disk until hard-deleted */
      removed: false,
      removedAt: null,
    };
    manifest.push(entry);
    writeJSON(FILES.references, manifest);
    return entry;
  },

  updateReference(id, patch) {
    const manifest = this.rawReferences();
    const entry = manifest.find((r) => r.id === id);
    if (!entry) return null;
    if (patch.nsfw !== undefined) entry.nsfw = patch.nsfw === null ? null : Boolean(patch.nsfw);
    if (patch.description !== undefined) entry.description = String(patch.description).slice(0, 400);
    writeJSON(FILES.references, manifest);
    return entry;
  },

  /** Soft remove (or restore): prompts hide the reference, the file stays. */
  markReferenceRemoved(id, removed) {
    const manifest = this.rawReferences();
    const entry = manifest.find((r) => r.id === id);
    if (!entry) return null;
    entry.removed = Boolean(removed);
    entry.removedAt = entry.removed ? new Date().toISOString() : null;
    writeJSON(FILES.references, manifest);
    return entry;
  },

  /** Hard delete: file + thumbnail + manifest entry. Admin-only. */
  deleteReference(id) {
    const manifest = this.rawReferences();
    const entry = manifest.find((r) => r.id === id);
    if (!entry) return false;
    try {
      fs.unlinkSync(path.join(REFERENCES_DIR, path.basename(entry.file)));
    } catch {
      // already gone — fine
    }
    unlinkThumb(REFERENCES_THUMBS_DIR, entry.file);
    writeJSON(
      FILES.references,
      manifest.filter((r) => r.id !== id)
    );
    return true;
  },

  // ── Analytics (admin): what users have done, activity, moderation ──────────
  getAnalytics() {
    const users = this.listUsers();
    const history = this.listHistory();
    const refs = this.rawReferences();
    const prompts = this.listPrompts();
    const iplog = readJSON(FILES.iplog, []);

    const perUser = new Map();
    for (const u of users) {
      perUser.set(u.id, {
        id: u.id,
        username: u.username,
        role: u.role === 'admin' ? 'admin' : 'user',
        totpEnabled: Boolean(u.totpSecret),
        banned: Boolean(u.banned),
        lastLoginAt: u.lastLoginAt ?? null,
        generations: 0,
        downloads: 0,
        opens: 0,
        likes: 0,
        cost: 0,
        references: 0,
        removedReferences: 0,
        flaggedReferences: 0,
        prompts: 0,
      });
    }
    for (const h of history) {
      const s = perUser.get(h.userId);
      if (!s) continue;
      s.generations += 1;
      s.downloads += h.downloads || 0;
      s.opens += h.clicks || 0;
      s.likes += h.likes || 0;
      s.cost += h.cost || 0;
    }
    for (const r of refs) {
      const s = perUser.get(r.userId);
      if (!s) continue;
      s.references += 1;
      if (r.removed) s.removedReferences += 1;
      if (r.nsfw === true) s.flaggedReferences += 1;
    }
    for (const p of prompts) {
      const s = perUser.get(p.userId);
      if (s) s.prompts += 1;
    }

    // Daily activity for the last 14 days: generations + unique active users.
    const days = [];
    for (let i = 13; i >= 0; i -= 1) {
      const date = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
      days.push({ date, generations: 0, activeUsers: new Set() });
    }
    const byDate = new Map(days.map((d) => [d.date, d]));
    for (const h of history) {
      const day = byDate.get((h.createdAt || '').slice(0, 10));
      if (day) day.generations += 1;
    }
    for (const e of iplog) {
      const day = byDate.get((e.at || '').slice(0, 10));
      if (day && e.userId) day.activeUsers.add(e.userId);
    }

    const today = new Date().toISOString().slice(0, 10);
    return {
      totals: {
        users: users.length,
        activeToday: byDate.get(today)?.activeUsers.size ?? 0,
        generations: history.length,
        downloads: history.reduce((a, h) => a + (h.downloads || 0), 0),
        opens: history.reduce((a, h) => a + (h.clicks || 0), 0),
        totalCost: history.reduce((a, h) => a + (h.cost || 0), 0),
        flagged: refs.filter((r) => r.nsfw === true).length,
        removedReferences: refs.filter((r) => r.removed).length,
        bannedUsers: users.filter((u) => u.banned).length,
      },
      users: [...perUser.values()],
      days: days.map((d) => ({ date: d.date, generations: d.generations, activeUsers: d.activeUsers.size })),
    };
  },

  // ── Designer conversations (saved per user so chats can be revisited) ──────
  /** Attachment data URLs are never stored — conversations persist text only. */
  listConversations(userId) {
    const all = readJSON(FILES.conversations, {});
    return all[userId || 'open'] ?? [];
  },

  saveConversation(userId, { id, title, messages }) {
    const key = userId || 'open';
    const all = readJSON(FILES.conversations, {});
    const list = all[key] ?? [];
    const now = new Date().toISOString();
    const clean = (Array.isArray(messages) ? messages : [])
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant'))
      .slice(-200)
      .map((m) => ({ role: m.role, content: String(m.content ?? '').slice(0, 20000) }));
    let conv = id ? list.find((c) => c.id === id) : null;
    if (conv) {
      if (title) conv.title = String(title).slice(0, 80);
      conv.messages = clean;
      conv.updatedAt = now;
    } else {
      conv = {
        id: crypto.randomUUID(),
        title: String(title || '').slice(0, 80) || 'Conversation',
        messages: clean,
        createdAt: now,
        updatedAt: now,
      };
      list.unshift(conv);
    }
    all[key] = list.slice(0, 30); // newest 30 per user
    writeJSON(FILES.conversations, all);
    return conv;
  },

  deleteConversation(userId, id) {
    const key = userId || 'open';
    const all = readJSON(FILES.conversations, {});
    all[key] = (all[key] ?? []).filter((c) => c.id !== id);
    writeJSON(FILES.conversations, all);
  },

  // ── Users & sessions ───────────────────────────────────────────────────────
  listUsers() {
    return readJSON(FILES.users, []);
  },

  findUserByUsername(username) {
    const u = String(username || '').toLowerCase();
    return this.listUsers().find((x) => x.username.toLowerCase() === u) || null;
  },

  findUserById(id) {
    return this.listUsers().find((x) => x.id === id) || null;
  },

  addUser({ username, passwordHash, salt, role, totpSecret = null }) {
    const entry = {
      id: crypto.randomUUID(),
      username: String(username),
      passwordHash,
      salt,
      role: role === 'admin' ? 'admin' : 'user',
      totpSecret,
      totpPending: null,
      banned: false,
      bannedAt: null,
      createdAt: new Date().toISOString(),
      lastLoginAt: null,
    };
    const users = this.listUsers();
    users.push(entry);
    writeJSON(FILES.users, users);
    return entry;
  },

  updateUser(id, patch) {
    const users = this.listUsers();
    const entry = users.find((x) => x.id === id);
    if (!entry) return null;
    for (const [k, v] of Object.entries(patch)) entry[k] = v;
    writeJSON(FILES.users, users);
    return entry;
  },

  /** Opaque 30-day session tokens, persisted so restarts keep people signed in. */
  createSession(userId) {
    const token = crypto.randomBytes(32).toString('hex');
    const sessions = this.readSessions();
    sessions[token] = {
      userId,
      createdAt: new Date().toISOString(),
      expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000,
    };
    writeJSON(FILES.sessions, sessions);
    return token;
  },

  readSessions() {
    const raw = readJSON(FILES.sessions, {});
    const now = Date.now();
    let dirty = false;
    for (const [token, s] of Object.entries(raw)) {
      if (!s || typeof s.expiresAt !== 'number' || s.expiresAt <= now) {
        delete raw[token];
        dirty = true;
      }
    }
    if (dirty) writeJSON(FILES.sessions, raw);
    return raw;
  },

  getSession(token) {
    const s = this.readSessions()[token || ''];
    return s && s.expiresAt > Date.now() ? s : null;
  },

  deleteSession(token) {
    const sessions = this.readSessions();
    if (!sessions[token]) return false;
    delete sessions[token];
    writeJSON(FILES.sessions, sessions);
    return true;
  },

  /** Keep only `token` (used after a password change). */
  deleteSessionsExcept(token) {
    const sessions = this.readSessions();
    for (const k of Object.keys(sessions)) if (k !== token) delete sessions[k];
    writeJSON(FILES.sessions, sessions);
  },

  deleteSessionsForUser(userId) {
    const sessions = this.readSessions();
    for (const [k, s] of Object.entries(sessions)) if (s.userId === userId) delete sessions[k];
    writeJSON(FILES.sessions, sessions);
  },

  // ── Legacy claim: the first account owns everything created before accounts ─
  claimLegacy(userId) {
    const claimEntries = (file) => {
      const list = readJSON(file, []);
      if (!Array.isArray(list)) return 0;
      let changed = 0;
      const next = list.map((e) => {
        if (e && typeof e === 'object' && !e.userId) {
          changed += 1;
          return { ...e, userId };
        }
        return e;
      });
      if (changed) writeJSON(file, next);
      return changed;
    };
    const claimed = {
      history: claimEntries(FILES.history),
      prompts: claimEntries(FILES.prompts),
      references: claimEntries(FILES.references),
    };
    // Variables: legacy array or {name: value} map → normalized list under the owner.
    const vars = readJSON(FILES.variables, null);
    if (vars !== null && typeof vars === 'object') {
      if (Array.isArray(vars)) {
        writeJSON(FILES.variables, { [userId]: normalizeVariableList(vars) });
      } else if (!Object.values(vars).some((v) => Array.isArray(v))) {
        const converted = Object.entries(vars)
          .map(([name, value]) => normalizeVariable({ name, type: 'text', value }))
          .filter(Boolean);
        writeJSON(FILES.variables, { [userId]: converted });
      }
    }
    // Settings: legacy {params} → under the owner.
    const settings = readJSON(FILES.settings, null);
    if (settings && typeof settings === 'object' && !Array.isArray(settings) && settings.params !== undefined) {
      writeJSON(FILES.settings, { [userId]: settings });
    }
    return claimed;
  },

  // ── Lanes: admin-managed endpoint + key + model per lane ──────────────────
  // File shape: { image: { url, key, model }, chat: { … } } — '' means "not
  // set here, fall back to .env / defaults". The legacy bare-string shape
  // ({ image: "sk-…" }) is migrated on read. Stored in the data dir (a
  // runtime volume), never in the image or the repo; only admins can read or
  // write it, and API responses only ever expose a masked key hint.
  getKeys() {
    const saved = readJSON(FILES.keys, {});
    return { image: normalizeLaneConfig(saved.image), chat: normalizeLaneConfig(saved.chat) };
  },

  /** patch: { image?: {url?,key?,model?}|null, chat?: … } — null clears a lane. */
  putKeys(patch) {
    const keys = this.getKeys();
    for (const lane of ['image', 'chat']) {
      const p = patch[lane];
      if (p === undefined) continue;
      if (p === null) {
        keys[lane] = { url: '', key: '', model: '' };
        continue;
      }
      const cur = keys[lane];
      keys[lane] = {
        url: p.url !== undefined ? String(p.url).trim() : cur.url,
        key: p.key !== undefined ? String(p.key).trim() : cur.key,
        model: p.model !== undefined ? String(p.model).trim() : cur.model,
      };
    }
    writeJSON(FILES.keys, keys);
    return keys;
  },

  // ── Config (managed categories) ───────────────────────────────────────────
  getConfig() {
    const saved = readJSON(FILES.config, {});
    const categories = Array.isArray(saved.categories)
      ? saved.categories.map((c) => String(c).trim()).filter(Boolean).slice(0, 30)
      : [];
    return { categories: categories.length ? categories : [...DEFAULT_CATEGORIES] };
  },

  putConfig(patch) {
    const next = { ...this.getConfig() };
    if (Array.isArray(patch.categories)) {
      const cleaned = patch.categories.map((c) => String(c).trim()).filter(Boolean).slice(0, 30);
      if (cleaned.length) next.categories = cleaned;
    }
    writeJSON(FILES.config, next);
    return next;
  },

  // ── IP log (per-user activity + daily-active stats) ───────────────────────
  getIpLog() {
    return readJSON(FILES.iplog, []);
  },

  addIpLog({ ip, method, path: reqPath, userId }) {
    const log = this.getIpLog();
    log.push({
      ip: String(ip || 'unknown'),
      method: String(method || ''),
      path: String(reqPath || ''),
      // who was signed in (null in open mode) — powers daily-active stats
      userId: userId || null,
      at: new Date().toISOString(),
    });
    writeJSON(FILES.iplog, log.slice(-IPLOG_LIMIT));
  },
};

ensureDirs();
