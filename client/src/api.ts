import type {
  AdminAnalytics,
  AdminState,
  AssistantMessage,
  GenParams,
  Health,
  HistoryEntry,
  ReferenceMeta,
  SavedPrompt,
  Settings,
  User,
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
    let code = '';
    try {
      const body = await res.json();
      if (body?.error) message = String(body.error);
      if (body?.code) code = String(body.code);
    } catch {
      // keep default message
    }
    // A lost/absent session means the gate has to come back.
    if (res.status === 401 && code === 'auth-required') {
      window.dispatchEvent(new Event('muso:unauthorized'));
    }
    const err = new Error(message) as Error & { code?: string };
    err.code = code;
    throw err;
  }
  return res.json();
}

/** Admin calls work with the ADMIN_KEY header or a signed-in admin session. */
const adminHeaders = (key?: string): Record<string, string> => (key ? { 'X-Admin-Key': key } : {});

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

  // ── Auth ─────────────────────────────────────────────────────────────────
  me: () => request<{ user: User | null; openMode: boolean; signupOpen: boolean }>('/api/auth/me'),

  login: (body: { username: string; password: string; totp?: string }) =>
    request<{ user: User }>('/api/auth/login', { method: 'POST', body: JSON.stringify(body) }),

  register: (body: { username: string; password: string }) =>
    request<{ user: User; claimed: Record<string, number> | null }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  changePassword: (body: { current: string; next: string }) =>
    request<{ ok: boolean }>('/api/auth/password', { method: 'POST', body: JSON.stringify(body) }),

  twofaStart: () => request<{ secret: string; uri: string }>('/api/auth/2fa/start', { method: 'POST' }),

  twofaEnable: (code: string) =>
    request<{ user: User }>('/api/auth/2fa/enable', { method: 'POST', body: JSON.stringify({ code }) }),

  twofaDisable: (password: string) =>
    request<{ user: User }>('/api/auth/2fa/disable', { method: 'POST', body: JSON.stringify({ password }) }),

  // ── Admin (ADMIN_KEY header or signed-in admin session) ──────────────────
  adminState: (key?: string) => request<AdminState>('/api/admin/state', { headers: adminHeaders(key) }),

  adminUsers: (key?: string) => request<{ users: User[] }>('/api/admin/users', { headers: adminHeaders(key) }),

  adminAnalytics: (key?: string) =>
    request<AdminAnalytics>('/api/admin/analytics', { headers: adminHeaders(key) }),

  adminCreateUser: (key: string | undefined, body: { username: string; password: string; role?: 'admin' | 'user' }) =>
    request<{ user: User }>('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: adminHeaders(key),
    }),

  adminResetPassword: (key: string | undefined, id: string, password: string) =>
    request<{ ok: boolean }>(`/api/admin/users/${id}/password`, {
      method: 'POST',
      body: JSON.stringify({ password }),
      headers: adminHeaders(key),
    }),

  adminBan: (key: string | undefined, ip: string) =>
    request<{ bans: string[] }>('/api/admin/bans', {
      method: 'POST',
      headers: adminHeaders(key),
      body: JSON.stringify({ ip }),
    }),

  adminUnban: (key: string | undefined, ip: string) =>
    request<{ bans: string[] }>(`/api/admin/bans?ip=${encodeURIComponent(ip)}`, {
      method: 'DELETE',
      headers: adminHeaders(key),
    }),

  adminClearIps: (key?: string) =>
    request<{ ok: boolean }>('/api/admin/ips', { method: 'DELETE', headers: adminHeaders(key) }),

  adminCategories: (key: string | undefined, categories: string[]) =>
    request<{ config: { categories: string[] } }>('/api/admin/categories', {
      method: 'PUT',
      headers: adminHeaders(key),
      body: JSON.stringify({ categories }),
    }),

  adminScanReference: (key: string | undefined, id: string) =>
    request<{ reference: ReferenceMeta }>(`/api/admin/references/${id}/scan`, {
      method: 'POST',
      headers: adminHeaders(key),
    }),

  /** Put a soft-removed reference back into prompts. */
  adminRestoreReference: (key: string | undefined, id: string) =>
    request<{ reference: ReferenceMeta }>(`/api/admin/references/${id}/restore`, {
      method: 'POST',
      headers: adminHeaders(key),
    }),

  /** Permanent delete: file + thumbnails + manifest entry. */
  adminDeleteReference: (key: string | undefined, id: string) =>
    request<{ ok: boolean }>(`/api/admin/references/${id}`, {
      method: 'DELETE',
      headers: adminHeaders(key),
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
