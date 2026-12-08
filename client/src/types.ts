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

export type VariableType = 'text' | 'select' | 'random' | 'number';

export interface VariableDef {
  name: string;
  type: VariableType;
  /** options for select/random */
  options: string[];
  /** text value, selected option (select), or numeric value (number) */
  value: string;
  /** number type only */
  min: number | null;
  max: number | null;
  /** number type: pick a random integer in [min, max] each generation */
  randomizeNumber: boolean;
  description: string;
}

export type Variables = VariableDef[];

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
