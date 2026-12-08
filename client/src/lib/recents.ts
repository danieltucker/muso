// localStorage persistence for the prompt area: the working draft and a
// rolling list of recently generated prompts. The server keeps the prompt
// library and variables; this is just for resilience and quick recall.

const DRAFT_KEY = 'muso.promptDraft';
const RECENTS_KEY = 'muso.recentPrompts';
const RECENTS_LIMIT = 20;

export interface RecentPrompt {
  template: string;
  at: string;
}

export function loadDraft(): string {
  try {
    return localStorage.getItem(DRAFT_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveDraft(template: string) {
  try {
    localStorage.setItem(DRAFT_KEY, template);
  } catch {
    // storage unavailable — non-fatal
  }
}

export function loadRecents(): RecentPrompt[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(RECENTS_KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((r) => r && typeof r.template === 'string')
      .map((r) => ({ template: r.template, at: String(r.at ?? '') }))
      .slice(0, RECENTS_LIMIT);
  } catch {
    return [];
  }
}

export function pushRecent(template: string) {
  const trimmed = String(template || '').trim();
  if (!trimmed) return;
  try {
    const list = loadRecents().filter((r) => r.template !== trimmed);
    list.unshift({ template: trimmed, at: new Date().toISOString() });
    localStorage.setItem(RECENTS_KEY, JSON.stringify(list.slice(0, RECENTS_LIMIT)));
  } catch {
    // storage unavailable — non-fatal
  }
}

export function timeAgo(iso: string): string {
  if (!iso) return '';
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return '';
  const seconds = Math.max(1, Math.round((Date.now() - then) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  try {
    return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}
