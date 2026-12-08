// Prompt template variables: {{name}} placeholders substituted at generation time.
const VAR_RE = /\{\{\s*([A-Za-z0-9_-]+)\s*\}\}/g;

export function extractVariables(template) {
  const names = [];
  for (const match of String(template || '').matchAll(VAR_RE)) {
    names.push(match[1]);
  }
  return [...new Set(names)];
}

export function substitute(template, variables) {
  return String(template || '').replace(VAR_RE, (match, name) => {
    const value = variables?.[name];
    return value === undefined || value === null || value === '' ? match : String(value);
  });
}
