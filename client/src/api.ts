import type {
  AdminState,
  AssistantMessage,
  GenParams,
  Health,
  HistoryEntry,
  ReferenceMeta,
  SavedPrompt,
  Settings,
  VariableDef,
  Variables,
} from './types';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
  });
  if (!res.ok) {
    let message = `Request failed (HTTP ${res.status}).`;
    try {
      const body = await res.json();
      if (body?.error) message = String(body.error);
    } catch {
      // keep default message
    }
    throw new Error(message);
  }
  return res.json();
}

export const api = {
  health: () => request<Health>('/api/health'),

  generate: (body: {
    prompt: string;
    template?: string;
    images: { mime: string; data: string }[];
    params: GenParams;
  }) => request<{ entry: HistoryEntry }>('/api/generate', { method: 'POST', body: JSON.stringify(body) }),

  listPrompts: () => request<{ prompts: SavedPrompt[] }>('/api/prompts'),

  savePrompt: (body: { name: string; template: string; notes?: string; variables?: VariableDef[] }) =>
    request<{ prompt: SavedPrompt }>('/api/prompts', { method: 'POST', body: JSON.stringify(body) }),

  updatePrompt: (id: string, patch: Partial<Pick<SavedPrompt, 'name' | 'template' | 'notes' | 'variables'>>) =>
    request<{ prompt: SavedPrompt }>(`/api/prompts/${id}`, { method: 'PUT', body: JSON.stringify(patch) }),

  deletePrompt: (id: string) => request<{ ok: boolean }>(`/api/prompts/${id}`, { method: 'DELETE' }),

  getVariables: () => request<{ variables: Variables }>('/api/variables'),

  putVariables: (variables: Variables) =>
    request<{ variables: Variables }>('/api/variables', { method: 'PUT', body: JSON.stringify({ variables }) }),

  getSettings: () => request<{ settings: Settings }>('/api/settings'),

  putSettings: (patch: { params?: GenParams }) =>
    request<{ settings: Settings }>('/api/settings', { method: 'PUT', body: JSON.stringify(patch) }),

  /** Paginated: the library loads the newest `limit` entries, then walks older pages. */
  listHistory: (opts: { limit?: number; offset?: number } = {}) => {
    const params = new URLSearchParams({ limit: String(opts.limit ?? 100), offset: String(opts.offset ?? 0) });
    return request<{ history: HistoryEntry[]; total: number }>(`/api/history?${params}`);
  },

  listReferences: () => request<{ references: ReferenceMeta[] }>('/api/references'),

  uploadReference: (body: { name: string; mime: string; data: string }) =>
    request<{ reference: ReferenceMeta }>('/api/references', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  /** Soft remove from the prompt view — the file stays on the server. */
  removeReference: (id: string) =>
    request<{ reference: ReferenceMeta }>(`/api/references/${id}`, { method: 'DELETE' }),

  // ── Admin (requires X-Admin-Key) ──────────────────────────────────────────
  adminState: (key: string) => request<AdminState>('/api/admin/state', { headers: { 'X-Admin-Key': key } }),

  adminBan: (key: string, ip: string) =>
    request<{ bans: string[] }>('/api/admin/bans', {
      method: 'POST',
      headers: { 'X-Admin-Key': key },
      body: JSON.stringify({ ip }),
    }),

  adminUnban: (key: string, ip: string) =>
    request<{ bans: string[] }>(`/api/admin/bans?ip=${encodeURIComponent(ip)}`, {
      method: 'DELETE',
      headers: { 'X-Admin-Key': key },
    }),

  adminClearIps: (key: string) =>
    request<{ ok: boolean }>('/api/admin/ips', { method: 'DELETE', headers: { 'X-Admin-Key': key } }),

  adminCategories: (key: string, categories: string[]) =>
    request<{ config: { categories: string[] } }>('/api/admin/categories', {
      method: 'PUT',
      headers: { 'X-Admin-Key': key },
      body: JSON.stringify({ categories }),
    }),

  adminScanReference: (key: string, id: string) =>
    request<{ reference: ReferenceMeta }>(`/api/admin/references/${id}/scan`, {
      method: 'POST',
      headers: { 'X-Admin-Key': key },
    }),

  /** Put a soft-removed reference back into prompts. */
  adminRestoreReference: (key: string, id: string) =>
    request<{ reference: ReferenceMeta }>(`/api/admin/references/${id}/restore`, {
      method: 'POST',
      headers: { 'X-Admin-Key': key },
    }),

  /** Permanent delete: file + thumbnails + manifest entry. */
  adminDeleteReference: (key: string, id: string) =>
    request<{ ok: boolean }>(`/api/admin/references/${id}`, {
      method: 'DELETE',
      headers: { 'X-Admin-Key': key },
    }),

  setSaved: (id: string, saved: boolean) =>
    request<{ entry: HistoryEntry }>(`/api/history/${id}`, { method: 'PUT', body: JSON.stringify({ saved }) }),

  recordImageEvent: (id: string, event: 'view' | 'download' | 'click') =>
    request<{ entry: HistoryEntry }>(`/api/history/${id}/event`, {
      method: 'POST',
      body: JSON.stringify({ event }),
    }),

  setVote: (id: string, vote: 'like' | 'dislike' | null) =>
    request<{ entry: HistoryEntry }>(`/api/history/${id}/vote`, {
      method: 'POST',
      body: JSON.stringify({ vote }),
    }),

  classify: (body: { entryId: string; prompt: string; params: GenParams; imageDataUrl?: string }) =>
    request<{ entry: HistoryEntry }>('/api/classify', { method: 'POST', body: JSON.stringify(body) }),

  /** Single entry — used when a shared link points outside the loaded page. */
  getHistoryEntry: (id: string) => request<{ entry: HistoryEntry }>(`/api/history/${encodeURIComponent(id)}`),

  deleteHistory: (id: string) => request<{ ok: boolean }>(`/api/history/${id}`, { method: 'DELETE' }),

  assist: (body: { system?: string; messages: AssistantMessage[] }) =>
    request<{ text: string; model: string }>('/api/assistant', { method: 'POST', body: JSON.stringify(body) }),
};
