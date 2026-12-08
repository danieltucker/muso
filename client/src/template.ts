// Prompt template variables: {{name}} placeholders substituted at generation time.
import type { VariableDef } from './types';

const VAR_RE = /\{\{\s*([A-Za-z0-9_-]+)\s*\}\}/g;

export function extractVariables(template: string): string[] {
  const names: string[] = [];
  for (const match of String(template || '').matchAll(VAR_RE)) {
    names.push(match[1]);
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

/** The value a variable resolves to right now. randomPick overrides random rolls (for stable previews). */
export function variableValue(def: VariableDef, randomPick?: string): string {
  switch (def.type) {
    case 'select':
      return String(def.value ?? '').trim();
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
    const autoResolved =
      def.type === 'random'
        ? nonEmptyOptions(def).length > 0
        : def.type === 'number' && def.randomizeNumber && def.min !== null && def.max !== null;
    if (!autoResolved && value === '') missing.push(def.name);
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
