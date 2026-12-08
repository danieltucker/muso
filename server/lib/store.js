import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const DATA_DIR = process.env.MUSO_DATA_DIR
  ? path.resolve(process.env.MUSO_DATA_DIR)
  : path.resolve(__dirname, '..', 'data');
export const GENERATED_DIR = path.join(DATA_DIR, 'generated');
export const REFERENCES_DIR = path.join(DATA_DIR, 'references');

const FILES = {
  prompts: path.join(DATA_DIR, 'prompts.json'),
  variables: path.join(DATA_DIR, 'variables.json'),
  settings: path.join(DATA_DIR, 'settings.json'),
  history: path.join(DATA_DIR, 'history.json'),
  references: path.join(DATA_DIR, 'references.json'),
};

const HISTORY_LIMIT = 200;

const VARIABLE_TYPES = ['text', 'select', 'multi', 'random', 'number', 'builtin'];
const BUILTIN_KINDS = ['today', 'time', 'season'];

function toNumberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function normalizeHistoryEntry(entry) {
  return {
    ...entry,
    saved: Boolean(entry.saved),
    tags: Array.isArray(entry.tags)
      ? entry.tags.map((t) => String(t).toLowerCase().trim()).filter(Boolean).slice(0, 12)
      : [],
    description: String(entry.description ?? ''),
    category: String(entry.category ?? ''),
    nsfw: Boolean(entry.nsfw),
  };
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
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

export const store = {
  // ── Prompt library ────────────────────────────────────────────────────────
  listPrompts() {
    return readJSON(FILES.prompts, []);
  },

  savePrompt({ name, template, notes = '', variables }) {
    const prompts = this.listPrompts();
    const entry = {
      id: crypto.randomUUID(),
      name: String(name || '').trim() || 'Untitled prompt',
      template: String(template || ''),
      notes: String(notes || ''),
      variables: normalizeVariableList(variables),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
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
  getVariables() {
    const raw = readJSON(FILES.variables, []);
    if (Array.isArray(raw)) {
      return raw.map(normalizeVariable).filter(Boolean);
    }
    // Legacy format: { name: value } map → migrate to text variables.
    if (raw && typeof raw === 'object') {
      return Object.entries(raw)
        .map(([name, value]) => normalizeVariable({ name, type: 'text', value }))
        .filter(Boolean);
    }
    return [];
  },

  putVariables(list) {
    const clean = normalizeVariableList(list);
    writeJSON(FILES.variables, clean);
    return clean;
  },

  // ── Settings (output parameters only — models live in .env) ──────────────
  getSettings() {
    const saved = readJSON(FILES.settings, {});
    return {
      params: { ...DEFAULT_SETTINGS.params, ...(saved.params || {}) },
    };
  },

  putSettings(patch) {
    const next = {
      params: { ...this.getSettings().params, ...(patch.params || {}) },
    };
    writeJSON(FILES.settings, next);
    return next;
  },

  // ── Generation history ────────────────────────────────────────────────────
  listHistory() {
    return readJSON(FILES.history, []).map(normalizeHistoryEntry);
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
      }
    }
    writeJSON(FILES.history, history.filter((h) => h.id !== id));
  },

  // ── Reference images (persisted so {{tokens}} survive across sessions) ────
  listReferences() {
    return readJSON(FILES.references, []);
  },

  addReference({ name, mime, data }) {
    if (!/^image\/[a-z+.-]+$/i.test(String(mime || ''))) {
      throw new Error('Reference must be an image.');
    }
    const manifest = this.listReferences();
    const taken = new Set(manifest.map((r) => r.token));
    const base =
      String(name || '')
        .replace(/\.[^.]+$/, '')
        .replace(/[^A-Za-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'image';
    let token = base;
    let i = 2;
    while (taken.has(token)) token = `${base}-${i++}`;

    const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[mime] || 'png';
    const file = `${token}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
    fs.writeFileSync(path.join(REFERENCES_DIR, file), Buffer.from(String(data), 'base64'));

    const entry = {
      id: crypto.randomUUID(),
      token,
      name: String(name || `${token}.${ext}`),
      mime,
      file,
      url: `/references/${file}`,
      createdAt: new Date().toISOString(),
    };
    manifest.push(entry);
    writeJSON(FILES.references, manifest);
    return entry;
  },

  deleteReference(id) {
    const manifest = this.listReferences();
    const entry = manifest.find((r) => r.id === id);
    if (!entry) return false;
    try {
      fs.unlinkSync(path.join(REFERENCES_DIR, path.basename(entry.file)));
    } catch {
      // already gone — fine
    }
    writeJSON(
      FILES.references,
      manifest.filter((r) => r.id !== id)
    );
    return true;
  },
};

ensureDirs();
