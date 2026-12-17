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
  /** real pixel dimensions, measured when the file was stored */
  width?: number;
  height?: number;
}

export interface HistoryEntry {
  id: string;
  /** who generated it (null for legacy entries claimed before accounts) */
  userId?: string | null;
  createdAt: string;
  model: string;
  prompt: string;
  /** the unresolved template (with {{variables}}), when available */
  template?: string;
  params: GenParams;
  images: HistoryFile[];
  /** spend per generation — only admins ever receive it */
  cost?: number | null;
  /** set when this entry is a phone-shaped variant of another generation */
  variantOf?: string | null;
  saved: boolean;
  /** added automatically by the assistant model after generation */
  tags: string[];
  description: string;
  category: string;
  /** flagged by the assistant model as adult content */
  nsfw: boolean;
  /** private generations show in the gallery to their owner only; direct
      links and admins still reach them */
  private?: boolean;
  /** analytics counters (optional for entries predating tracking) */
  views?: number;
  downloads?: number;
  clicks?: number;
  likes?: number;
  dislikes?: number;
  /** the viewer's own vote: 1 like, -1 dislike, 0 none */
  vote?: -1 | 0 | 1;
}

export type LibrarySort = 'newest' | 'oldest' | 'downloads' | 'rating' | 'views' | 'clicks';
export type LibraryView = 'grid' | 'large' | 'details';

export interface AssistantMessage {
  role: 'user' | 'assistant';
  content: string;
  /** data URLs of images attached to this message (user turns) */
  images?: string[];
}

/** A saved prompt-designer chat (persisted server-side, text only). */
export interface DesignerConversation {
  id: string;
  title: string;
  messages: AssistantMessage[];
  createdAt?: string;
  updatedAt?: string;
}

export interface Health {
  ok: boolean;
  openrouter: boolean;
  imageModel: string;
  assistantModel: string;
  adminEnabled: boolean;
  categories: string[];
}

/** One lane's (image / chat) config as the admin panel sees it — the key
    itself never crosses the wire, only a masked hint. */
export interface LaneStatus {
  /** endpoint URL configured in the panel ('' = falling back to .env/default) */
  url: string;
  /** model configured in the panel ('' = falling back to .env/default) */
  model: string;
  /** masked tail of the effective key (e.g. "••••ab12"), '' when unset */
  keyHint: string;
  keySource: 'admin' | 'env' | '';
  /** false when the lane points at its own (local) endpoint — key optional */
  keyRequired: boolean;
  effective: {
    url: string;
    model: string;
    urlSource: 'admin' | 'env' | 'default';
    modelSource: 'admin' | 'env' | 'default';
  };
}

export interface AdminKeyStatus {
  image: LaneStatus;
  chat: LaneStatus;
}

/** A per-lane patch: '' or null clears a field (fall back), string sets it. */
export interface LanePatch {
  url?: string;
  key?: string;
  model?: string;
}

/** Result of probing a lane's endpoint (GET {url}/models). */
export interface LaneTestResult {
  ok: true;
  url: string;
  models: string[];
  /** present when the endpoint validates keys (OpenRouter & compatible) */
  key?: { status: 'valid' | 'rejected'; message?: string } | null;
}

export interface ReferenceMeta {
  id: string;
  token: string;
  name: string;
  mime: string;
  url: string;
  createdAt?: string;
  /** null = not yet screened */
  nsfw: boolean | null;
  description?: string;
  /** IP that uploaded it */
  ip?: string;
  /** owning user (null in open mode / legacy until claimed) */
  userId?: string | null;
  /** removed from prompts but kept on the server until hard-deleted */
  removed?: boolean;
  removedAt?: string | null;
}

export interface AdminUserStats {
  id: string;
  username: string;
  role: 'admin' | 'user';
  totpEnabled: boolean;
  banned: boolean;
  lastLoginAt: string | null;
  generations: number;
  downloads: number;
  opens: number;
  likes: number;
  cost: number;
  references: number;
  removedReferences: number;
  flaggedReferences: number;
  prompts: number;
}

export interface AdminAnalytics {
  totals: {
    users: number;
    activeToday: number;
    generations: number;
    downloads: number;
    opens: number;
    totalCost: number;
    flagged: number;
    removedReferences: number;
    bannedUsers: number;
  };
  users: AdminUserStats[];
  days: Array<{ date: string; generations: number; activeUsers: number }>;
}

export interface User {
  id: string;
  username: string;
  role: 'admin' | 'user';
  totpEnabled: boolean;
  banned?: boolean;
  createdAt?: string | null;
  lastLoginAt?: string | null;
}

/** Distinct IPs seen in one user's request log, with request counts. */
export interface AdminUserIp {
  ip: string;
  count: number;
  lastAt: string;
}

/** The admin drill-down for a single account: their images, references and IPs. */
export interface AdminUserActivity {
  history: HistoryEntry[];
  references: ReferenceMeta[];
  ips: AdminUserIp[];
}

export interface AdminState {
  categories: string[];
  references: ReferenceMeta[];
}

export interface Settings {
  params: GenParams;
}

export type Notify = (text: string, kind?: 'info' | 'error') => void;
