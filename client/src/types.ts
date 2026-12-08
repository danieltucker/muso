export interface SourceImage {
  id: string;
  name: string;
  mime: string;
  /** base64-encoded image data (no data: prefix) */
  data: string;
  /** object/data URL for preview */
  url: string;
}

export interface GenParams {
  aspectRatio: string;
  resolution: string;
  quality: string;
  outputFormat: string;
  background: string;
  n: number;
  seed: string;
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
  cost: number | null;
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
  openrouter: boolean;
  imageModel: string;
  assistantModel: string;
}

export interface Settings {
  params: GenParams;
}

export type Notify = (text: string, kind?: 'info' | 'error') => void;
