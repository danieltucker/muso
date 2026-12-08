export interface SourceImage {
  id: string;
  name: string;
  mime: string;
  /** base64-encoded image data (no data: prefix) */
  data: string;
  /** object/data URL for preview */
  url: string;
}

export interface ImageModel {
  id: string;
  name: string;
  badge?: string;
  description: string;
  sizes: string[];
  newRatios: boolean;
  transparency: boolean;
  thinking: boolean;
  grounding: boolean;
}

export interface GenParams {
  model: string;
  aspectRatio: string;
  imageSize: string;
  mimeType: string;
  background: string;
  thinkingLevel: string;
  grounding: boolean;
}

export interface HistoryFile {
  file: string;
  url: string;
  mime: string;
}

export interface HistoryEntry {
  id: string;
  createdAt: string;
  model: string;
  prompt: string;
  params: GenParams;
  images: HistoryFile[];
  interactionId: string | null;
  notes: string;
}

export interface SavedPrompt {
  id: string;
  name: string;
  template: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export type Variables = Record<string, string>;

export interface AssistantMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface Health {
  ok: boolean;
  providers: Record<string, boolean>;
}

export interface AssistantSettings {
  provider: string;
  models: Record<string, string>;
  custom: { baseUrl: string; hasKey: boolean };
}

export interface AssistantSettingsInput {
  provider?: string;
  models?: Record<string, string>;
  /** apiKey: string stores a key; null clears it; omit to leave it untouched */
  custom?: { baseUrl?: string; apiKey?: string | null };
}

export interface Settings {
  params: GenParams;
  assistant: AssistantSettings;
}

export type Notify = (text: string, kind?: 'info' | 'error') => void;
