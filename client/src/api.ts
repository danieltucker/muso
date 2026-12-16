import type {
  AdminAnalytics,
  AdminKeyStatus,
  AdminState,
  AdminUserActivity,
  LanePatch,
  LaneTestResult,
  AssistantMessage,
  DesignerConversation,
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

export const api = {
  health: () => request<Health>('/api/health'),

  generate: (body: {
    prompt: string;
    template?: string;
    images: { mime: string; data: string }[];
    params: GenParams;
    /** generate privately — only you see it in the gallery */
    private?: boolean;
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

  // ── Admin (signed-in admin session) ───────────────────────────────────────
  adminState: () => request<AdminState>('/api/admin/state'),

  adminUsers: () => request<{ users: User[] }>('/api/admin/users'),

  adminAnalytics: () => request<AdminAnalytics>('/api/admin/analytics'),

  adminCreateUser: (body: { username: string; password: string; role?: 'admin' | 'user' }) =>
    request<{ user: User }>('/api/admin/users', { method: 'POST', body: JSON.stringify(body) }),

  adminResetPassword: (id: string, password: string) =>
    request<{ ok: boolean }>(`/api/admin/users/${id}/password`, {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),

  /** Ban (or unban) an account; banning ends all of their sessions. */
  adminSetUserBanned: (id: string, banned: boolean) =>
    request<{ user: User }>(`/api/admin/users/${id}/ban`, {
      method: 'POST',
      body: JSON.stringify({ banned }),
    }),

  /** One user's generated images, references and IP addresses. */
  adminUserActivity: (id: string) => request<AdminUserActivity>(`/api/admin/users/${id}/activity`),

  adminCategories: (categories: string[]) =>
    request<{ config: { categories: string[] } }>('/api/admin/categories', {
      method: 'PUT',
      body: JSON.stringify({ categories }),
    }),

  /** Lane config: endpoint + key + model per lane (masked key status only). */
  adminKeys: () => request<AdminKeyStatus>('/api/admin/keys'),

  /** Patch lanes: { image?: {url?,key?,model?} | null, chat?: … } — null
      clears a whole lane; '' clears a field back to .env/defaults. */
  adminSetKeys: (patch: { image?: LanePatch | null; chat?: LanePatch | null }) =>
    request<AdminKeyStatus>('/api/admin/keys', { method: 'PUT', body: JSON.stringify(patch) }),

  /** Probe a lane's endpoint (free GET {url}/models); blank fields in
      `config` are tested with the lane's current values. */
  adminTestLane: (lane: 'image' | 'chat', config?: { url?: string; key?: string; model?: string }) =>
    request<LaneTestResult>('/api/admin/keys/test', { method: 'POST', body: JSON.stringify({ lane, config }) }),

  adminScanReference: (id: string) =>
    request<{ reference: ReferenceMeta }>(`/api/admin/references/${id}/scan`, { method: 'POST' }),

  /** Put a soft-removed reference back into prompts. */
  adminRestoreReference: (id: string) =>
    request<{ reference: ReferenceMeta }>(`/api/admin/references/${id}/restore`, { method: 'POST' }),

  /** Permanent delete: file + thumbnails + manifest entry. */
  adminDeleteReference: (id: string) => request<{ ok: boolean }>(`/api/admin/references/${id}`, { method: 'DELETE' }),

  setSaved: (id: string, saved: boolean) =>
    request<{ entry: HistoryEntry }>(`/api/history/${id}`, { method: 'PUT', body: JSON.stringify({ saved }) }),

  /** Toggle gallery privacy — owner or admin only (server enforces). */
  setPrivate: (id: string, priv: boolean) =>
    request<{ entry: HistoryEntry }>(`/api/history/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({ private: priv }),
    }),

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
  /** free center-crop of a generation into a 9:16 phone-shaped variant */
  makeVariant: (id: string) => request<{ entry: HistoryEntry }>(`/api/history/${encodeURIComponent(id)}/variant`, { method: 'POST' }),
  /** admin-only: correct an entry's tags + category */
  setEntryMeta: (id: string, meta: { tags: string[]; category: string }) =>
    request<{ entry: HistoryEntry }>(`/api/admin/history/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(meta),
    }),

  assist: (body: { system?: string; messages: AssistantMessage[] }) =>
    request<{ text: string; model: string }>('/api/assistant', { method: 'POST', body: JSON.stringify(body) }),

  // ── Designer conversations (saved so chats can be revisited) ───────────────
  listConversations: () => request<{ conversations: DesignerConversation[] }>('/api/designer/conversations'),

  saveConversation: (body: { id?: string; title: string; messages: AssistantMessage[] }) =>
    request<{ conversation: DesignerConversation }>('/api/designer/conversations', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  deleteConversation: (id: string) =>
    request<{ ok: boolean }>(`/api/designer/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};
