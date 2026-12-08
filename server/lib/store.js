import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const DATA_DIR = path.resolve(__dirname, '..', 'data');
export const GENERATED_DIR = path.join(DATA_DIR, 'generated');

const FILES = {
  prompts: path.join(DATA_DIR, 'prompts.json'),
  variables: path.join(DATA_DIR, 'variables.json'),
  settings: path.join(DATA_DIR, 'settings.json'),
  history: path.join(DATA_DIR, 'history.json'),
};

const HISTORY_LIMIT = 200;

export const DEFAULT_SETTINGS = {
  params: {
    model: 'gemini-nano-banana-3',
    aspectRatio: '1:1',
    imageSize: '2K',
    mimeType: 'image/png',
    background: 'auto',
    thinkingLevel: '',
    grounding: false,
  },
  assistant: {
    provider: 'gemini',
    models: {
      gemini: 'gemini-3.8-flash',
      openai: 'gpt-5',
      anthropic: 'claude-sonnet-4-5',
      openrouter: '',
    },
    custom: {
      baseUrl: 'https://openrouter.ai/api/v1',
      apiKey: '',
    },
  },
};

function ensureDirs() {
  fs.mkdirSync(GENERATED_DIR, { recursive: true });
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

  savePrompt({ name, template, notes = '' }) {
    const prompts = this.listPrompts();
    const entry = {
      id: crypto.randomUUID(),
      name: String(name || '').trim() || 'Untitled prompt',
      template: String(template || ''),
      notes: String(notes || ''),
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
    entry.updatedAt = new Date().toISOString();
    writeJSON(FILES.prompts, prompts);
    return entry;
  },

  deletePrompt(id) {
    writeJSON(FILES.prompts, this.listPrompts().filter((p) => p.id !== id));
  },

  // ── Prompt variables ──────────────────────────────────────────────────────
  getVariables() {
    return readJSON(FILES.variables, {});
  },

  putVariables(map) {
    const clean = {};
    for (const [key, value] of Object.entries(map || {})) {
      if (/^[A-Za-z0-9_-]+$/.test(key)) clean[key] = String(value ?? '');
    }
    writeJSON(FILES.variables, clean);
    return clean;
  },

  // ── Settings (model defaults + assistant config) ──────────────────────────
  getSettings() {
    const saved = readJSON(FILES.settings, {});
    return {
      params: { ...DEFAULT_SETTINGS.params, ...(saved.params || {}) },
      assistant: {
        provider: saved.assistant?.provider || DEFAULT_SETTINGS.assistant.provider,
        models: { ...DEFAULT_SETTINGS.assistant.models, ...(saved.assistant?.models || {}) },
        custom: { ...DEFAULT_SETTINGS.assistant.custom, ...(saved.assistant?.custom || {}) },
      },
    };
  },

  putSettings(patch) {
    const current = this.getSettings();
    const customPatch = patch.assistant?.custom || {};
    // apiKey: null clears the stored key; undefined or '' leaves it untouched.
    let apiKey = current.assistant.custom.apiKey;
    if (customPatch.apiKey === null) {
      apiKey = '';
    } else if (customPatch.apiKey !== undefined && String(customPatch.apiKey) !== '') {
      apiKey = String(customPatch.apiKey);
    }
    const next = {
      params: { ...current.params, ...(patch.params || {}) },
      assistant: {
        provider: patch.assistant?.provider || current.assistant.provider,
        models: { ...current.assistant.models, ...(patch.assistant?.models || {}) },
        custom: {
          baseUrl: String(customPatch.baseUrl ?? '').trim() || current.assistant.custom.baseUrl,
          apiKey,
        },
      },
    };
    writeJSON(FILES.settings, next);
    return next;
  },

  // ── Generation history ────────────────────────────────────────────────────
  listHistory() {
    return readJSON(FILES.history, []);
  },

  addHistory(entry) {
    const history = this.listHistory();
    history.unshift(entry);
    writeJSON(FILES.history, history.slice(0, HISTORY_LIMIT));
    return entry;
  },

  deleteHistory(id) {
    const history = this.listHistory();
    const entry = history.find((h) => h.id === id);
    if (entry) {
      for (const file of entry.files || []) {
        try {
          fs.unlinkSync(path.join(GENERATED_DIR, path.basename(file.file)));
        } catch {
          // already gone — fine
        }
      }
    }
    writeJSON(FILES.history, history.filter((h) => h.id !== id));
  },
};

ensureDirs();

/** Settings shape safe to send to the browser: never includes the stored API key. */
export function publicSettings(settings) {
  return {
    ...settings,
    assistant: {
      ...settings.assistant,
      custom: {
        baseUrl: settings.assistant.custom.baseUrl,
        hasKey: Boolean(settings.assistant.custom.apiKey),
      },
    },
  };
}
