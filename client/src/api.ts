import type {
  AssistantMessage,
  AssistantSettingsInput,
  GenParams,
  Health,
  HistoryEntry,
  ImageModel,
  SavedPrompt,
  Settings,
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

  models: () => request<{ models: ImageModel[]; assistantModels: string[] }>('/api/models'),

  generate: (body: {
    prompt: string;
    images: { mime: string; data: string }[];
    params: GenParams;
    previousInteractionId?: string | null;
  }) => request<{ entry: HistoryEntry }>('/api/generate', { method: 'POST', body: JSON.stringify(body) }),

  listPrompts: () => request<{ prompts: SavedPrompt[] }>('/api/prompts'),

  savePrompt: (body: { name: string; template: string; notes?: string }) =>
    request<{ prompt: SavedPrompt }>('/api/prompts', { method: 'POST', body: JSON.stringify(body) }),

  updatePrompt: (id: string, patch: Partial<Pick<SavedPrompt, 'name' | 'template' | 'notes'>>) =>
    request<{ prompt: SavedPrompt }>(`/api/prompts/${id}`, { method: 'PUT', body: JSON.stringify(patch) }),

  deletePrompt: (id: string) => request<{ ok: boolean }>(`/api/prompts/${id}`, { method: 'DELETE' }),

  getVariables: () => request<{ variables: Variables }>('/api/variables'),

  putVariables: (variables: Variables) =>
    request<{ variables: Variables }>('/api/variables', { method: 'PUT', body: JSON.stringify({ variables }) }),

  getSettings: () => request<{ settings: Settings }>('/api/settings'),

  putSettings: (patch: { params?: GenParams; assistant?: AssistantSettingsInput }) =>
    request<{ settings: Settings }>('/api/settings', { method: 'PUT', body: JSON.stringify(patch) }),

  listHistory: () => request<{ history: HistoryEntry[] }>('/api/history'),

  deleteHistory: (id: string) => request<{ ok: boolean }>(`/api/history/${id}`, { method: 'DELETE' }),

  assist: (body: {
    provider: string;
    model?: string;
    system?: string;
    messages: AssistantMessage[];
  }) => request<{ text: string; provider: string; model: string }>('/api/assistant', { method: 'POST', body: JSON.stringify(body) }),
};
