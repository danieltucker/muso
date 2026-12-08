export interface SourceImage {
  id: string;
  name: string;
  /** prompt-mention token derived from the file name, e.g. NDS-412 */
  token: string;
  mime: string;
  /** base64-encoded image data (no data: prefix); '' until fetched when rehydrated from the server */
  data: string;
  /** object/data URL for preview; server URL for persisted references */
  url: string;
  /** true when the image is stored on the server (survives refreshes) */
  persisted?: boolean;
}

export type VariableType = 'text' | 'select' | 'multi' | 'random' | 'number' | 'builtin';

export interface VariableDef {
  name: string;
  type: VariableType;
  /** options for select/multi/random */
  options: string[];
  /** text value, selected option (select), or numeric value (number) */
  value: string;
  /** selected options (multi) */
  selected: string[];
  /** number type only */
  min: number | null;
  max: number | null;
  /** number type: pick a random integer in [min, max] each generation */
  randomizeNumber: boolean;
  /** which built-in value a builtin variable computes */
  builtin: '' | 'today' | 'time' | 'season';
  description: string;
}

export type Variables = VariableDef[];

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
  /** the unresolved template (with {{variables}}), when available */
  template?: string;
  params: GenParams;
  images: HistoryFile[];
  cost: number | null;
  saved: boolean;
  /** added automatically by the assistant model after generation */
  tags: string[];
  description: string;
  category: string;
  /** flagged by the assistant model as adult content */
  nsfw: boolean;
}

export interface SavedPrompt {
  id: string;
  name: string;
  template: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
  /** snapshot of variable definitions captured when the prompt was saved */
  variables?: VariableDef[];
}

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
