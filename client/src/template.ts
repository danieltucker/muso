// Prompt template variables: {{name}} placeholders substituted at generation time.
// Uploaded images are referenced with @name mentions (distinct from variables).
import type { SourceImage, VariableDef } from './types';

const VAR_RE = /\{\{\s*([A-Za-z0-9_-]+)\s*\}\}/g;
/** @name mentions — the leading character (if any) must not be a word character. */
const MENTION_RE = /(^|[^\w])@([A-Za-z0-9][A-Za-z0-9_-]*)/g;

export function extractVariables(template: string): string[] {
  const names: string[] = [];
  for (const match of String(template || '').matchAll(VAR_RE)) {
    names.push(match[1]);
  }
  return [...new Set(names)];
}

export function extractMentions(template: string): string[] {
  const names: string[] = [];
  for (const match of String(template || '').matchAll(MENTION_RE)) {
    names.push(match[2]);
  }
  return [...new Set(names)];
}

export function substitute(template: string, variables: Record<string, string>): string {
  return String(template || '').replace(VAR_RE, (match, name: string) => {
    const value = variables?.[name];
    return value === undefined || value === null || value === '' ? match : String(value);
  });
}

export function randomFrom<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

export function nonEmptyOptions(def: VariableDef): string[] {
  return def.options.map((o) => o.trim()).filter(Boolean);
}

function builtinValue(kind: VariableDef['builtin']): string {
  const now = new Date();
  switch (kind) {
    case 'today':
      return now.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
    case 'time':
      return now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    case 'season': {
      const month = now.getMonth();
      if (month === 11 || month <= 1) return 'winter';
      if (month <= 4) return 'spring';
      if (month <= 7) return 'summer';
      return 'fall';
    }
    default:
      return '';
  }
}

/** The value a variable resolves to right now. randomPick overrides random rolls (for stable previews). */
export function variableValue(def: VariableDef, randomPick?: string): string {
  switch (def.type) {
    case 'select':
      return String(def.value ?? '').trim();
    case 'multi':
      return (def.selected ?? []).map((s) => s.trim()).filter(Boolean).join(', ');
    case 'builtin':
      return builtinValue(def.builtin);
    case 'random': {
      const opts = nonEmptyOptions(def);
      if (!opts.length) return '';
      return randomPick && opts.includes(randomPick) ? randomPick : randomFrom(opts);
    }
    case 'number': {
      if (def.randomizeNumber && def.min !== null && def.max !== null) {
        if (randomPick) return randomPick;
        const lo = Math.ceil(Math.min(def.min, def.max));
        const hi = Math.floor(Math.max(def.min, def.max));
        return String(lo + Math.floor(Math.random() * (hi - lo + 1)));
      }
      return String(def.value ?? '').trim();
    }
    case 'text':
    default:
      return String(def.value ?? '').trim();
  }
}

/** True when a variable fills itself in without user input (randoms, builtins, random numbers). */
export function isAutoResolved(def: VariableDef): boolean {
  if (def.type === 'builtin') return builtinValue(def.builtin) !== '';
  if (def.type === 'random') return nonEmptyOptions(def).length > 0;
  if (def.type === 'number' && def.randomizeNumber) return def.min !== null && def.max !== null;
  return false;
}

/** Resolves every variable. Returns the substitution map plus names still missing a value. */
export function buildResolution(
  defs: VariableDef[],
  picks: Record<string, string> = {}
): { map: Record<string, string>; missing: string[] } {
  const map: Record<string, string> = {};
  const missing: string[] = [];
  for (const def of defs) {
    const value = variableValue(def, picks[def.name]);
    map[def.name] = value;
    if (!isAutoResolved(def) && value === '') missing.push(def.name);
  }
  return { map, missing };
}

/** Fresh random rolls for every random variable (used at generation time). */
export function rollRandoms(defs: VariableDef[]): Record<string, string> {
  const picks: Record<string, string> = {};
  for (const def of defs) {
    if (def.type === 'random' && nonEmptyOptions(def).length) {
      picks[def.name] = variableValue(def);
    } else if (def.type === 'number' && def.randomizeNumber && def.min !== null && def.max !== null) {
      picks[def.name] = variableValue(def);
    }
  }
  return picks;
}

/**
 * Rewrites image references into "reference image N" and, when any are used,
 * prepends a manifest so the model can map numbers to the uploaded files.
 * Supports both @name mentions (canonical) and legacy {{name}} tokens.
 */
export function applyImageMentions(prompt: string, images: SourceImage[]): string {
  let used = false;
  let out = String(prompt || '').replace(VAR_RE, (match, name: string) => {
    const index = images.findIndex((im) => im.token === name);
    if (index === -1) return match;
    used = true;
    return `reference image ${index + 1}`;
  });
  out = out.replace(MENTION_RE, (match, lead: string, token: string) => {
    const index = images.findIndex((im) => im.token === token);
    if (index === -1) return match;
    used = true;
    return `${lead}reference image ${index + 1}`;
  });
  if (used) {
    const manifest = images.map((im, i) => `${i + 1}) ${im.name}`).join(', ');
    out = `Reference images (in order): ${manifest}.\n\n${out}`;
  }
  return out;
}
