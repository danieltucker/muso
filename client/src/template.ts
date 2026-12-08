// Prompt template variables: {{name}} placeholders substituted at generation time.
// Mirrors server/lib/template.js — keep the two in sync.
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
