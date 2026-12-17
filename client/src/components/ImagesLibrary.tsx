import { useEffect, useMemo, useRef, useState } from 'react';
import {
  deriveMeta,
  deviceCoverage,
  deviceMatches,
  deviceOf,
  formatWhen,
  paramSummary,
  shortModel,
  type DeviceKind,
} from '../lib/format';
import { thumbUrl } from '../lib/thumb';
import { hashParams, writeHash } from '../lib/urlstate';
import ProgressiveImage from './ProgressiveImage';
import { useMediaQuery } from './ui';
import type { HistoryEntry, LibrarySort, LibraryView } from '../types';

interface Props {
  history: HistoryEntry[];
  /** total entries on the server — history arrives paginated (newest first) */
  historyTotal: number;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  taggingIds: string[];
  /** entries missing tags/description, or filed under a retired category */
  untaggedCount: number;
  backfill: { done: number; total: number } | null;
  onBackfill: () => void;
  /** approved category list from server config */
  categories: string[];
  onImageEvent: (id: string, event: 'view' | 'download' | 'click') => void;
  onVote: (id: string, vote: 'like' | 'dislike' | null) => void;
  onToggleSave: (entry: HistoryEntry) => void;
  onUsePrompt: (entry: HistoryEntry) => void;
  onUseAsReference: (entry: HistoryEntry) => void;
  onDelete: (id: string) => void;
  /** the library is shared; deleting is owner/admin-only */
  canDelete: (entry: HistoryEntry) => boolean;
  /** flip gallery privacy (owner/admin-only, same rule as canDelete) */
  onTogglePrivate: (entry: HistoryEntry) => void;
  /** signed-out visitors browse only — curation (votes, saves, prompt/reference
      actions) needs an account */
  loggedIn?: boolean;
  /** admins may correct tags + category from the lightbox */
  isAdmin?: boolean;
  onSetMeta?: (id: string, meta: { tags: string[]; category: string }) => void;
  /** free center-crop into a 9:16 phone-shaped variant; resolves with the
      new entry (or null on failure) so the lightbox can open it */
  onMakeVariant?: (id: string) => Promise<HistoryEntry | null>;
}

const UNCATEGORIZED = 'Uncategorized';

const SORT_OPTIONS: { value: LibrarySort; label: string }[] = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'downloads', label: 'Most downloaded' },
  { value: 'rating', label: 'Top rated' },
  { value: 'views', label: 'Most viewed' },
  { value: 'clicks', label: 'Most opened' },
];

const VIEW_OPTIONS: { value: LibraryView; glyph: string; label: string }[] = [
  { value: 'grid', glyph: '▦', label: 'Small grid' },
  { value: 'large', glyph: '⊞', label: 'Large grid' },
  { value: 'details', glyph: '☰', label: 'Details' },
];

function currentVote(entry: HistoryEntry): 'like' | 'dislike' | null {
  return entry.vote === 1 ? 'like' : entry.vote === -1 ? 'dislike' : null;
}

function VoteControls({ entry, onVote }: { entry: HistoryEntry; onVote: Props['onVote'] }) {
  const cur = currentVote(entry);
  return (
    <span className="vote-controls">
      <button
        type="button"
        className={`vote-btn ${cur === 'like' ? 'active-like' : ''}`}
        title={cur === 'like' ? 'Remove like' : 'Like'}
        aria-pressed={cur === 'like'}
        onClick={() => onVote(entry.id, cur === 'like' ? null : 'like')}
      >
        👍 {entry.likes ?? 0}
      </button>
      <button
        type="button"
        className={`vote-btn ${cur === 'dislike' ? 'active-dislike' : ''}`}
        title={cur === 'dislike' ? 'Remove dislike' : 'Dislike'}
        aria-pressed={cur === 'dislike'}
        onClick={() => onVote(entry.id, cur === 'dislike' ? null : 'dislike')}
      >
        👎 {entry.dislikes ?? 0}
      </button>
    </span>
  );
}

export default function ImagesLibrary({
  history,
  historyTotal,
  hasMore,
  loadingMore,
  onLoadMore,
  taggingIds,
  untaggedCount,
  backfill,
  onBackfill,
  categories,
  onImageEvent,
  onVote,
  onToggleSave,
  onUsePrompt,
  onUseAsReference,
  onDelete,
  canDelete,
  onTogglePrivate,
  loggedIn = true,
  isAdmin = false,
  onSetMeta,
  onMakeVariant,
}: Props) {
  const isMobile = useMediaQuery('(max-width: 959px)');
  const sentinelRef = useRef<HTMLDivElement>(null);

  // Load the next page automatically as the sentinel nears the viewport, so
  // scrolling through a big library never hits a dead end. The wide margin
  // means the next page is usually ready before you see the bottom.
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore || loadingMore) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) onLoadMore();
      },
      { rootMargin: '400px 0px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, loadingMore, onLoadMore]);
  // Initial view state comes from the URL hash so refreshes and shared links
  // reproduce it; sort/view fall back to this device's saved preference.
  const [initParams] = useState(() => hashParams());
  // A shared link's ?img= stays "intended" until the image resolves into the
  // list (it may live on a later page and arrive via a separate fetch), so the
  // URL-sync effect below keeps the param instead of wiping it on mount.
  const [imgIntent, setImgIntent] = useState<string | null>(initParams.get('img'));
  const [query, setQuery] = useState(initParams.get('q') ?? '');
  const [category, setCategory] = useState<string | null>(initParams.get('cat'));
  const [tags, setTags] = useState<string[]>(initParams.getAll('tag'));
  const [resolution, setResolution] = useState(initParams.get('res') ?? 'any');
  const [aspect, setAspect] = useState(initParams.get('aspect') ?? 'any');
  const [device, setDevice] = useState<DeviceKind | null>(() => {
    const d = initParams.get('dev');
    return d === 'phone' || d === 'wide' || d === 'narrow' ? d : null;
  });
  const [format, setFormat] = useState(initParams.get('format') ?? 'any');
  const [savedOnly, setSavedOnly] = useState(initParams.get('saved') === '1');
  const [sort, setSort] = useState<LibrarySort>(() => {
    const fromUrl = initParams.get('sort');
    if (fromUrl && SORT_OPTIONS.some((o) => o.value === fromUrl)) return fromUrl as LibrarySort;
    try {
      const saved = localStorage.getItem('muso.librarySort') as LibrarySort | null;
      return saved && SORT_OPTIONS.some((o) => o.value === saved) ? saved : 'newest';
    } catch {
      return 'newest';
    }
  });
  const [view, setView] = useState<LibraryView>(() => {
    const fromUrl = initParams.get('view');
    if (fromUrl && VIEW_OPTIONS.some((o) => o.value === fromUrl)) return fromUrl as LibraryView;
    try {
      const saved = localStorage.getItem('muso.libraryView') as LibraryView | null;
      return saved && VIEW_OPTIONS.some((o) => o.value === saved) ? saved : 'grid';
    } catch {
      return 'grid';
    }
  });
  const [lightbox, setLightbox] = useState<HistoryEntry | null>(null);

  // Admin metadata editor (tags + category) inside the lightbox.
  const [editingMeta, setEditingMeta] = useState(false);
  const [editTags, setEditTags] = useState<string[]>([]);
  const [editCategory, setEditCategory] = useState('');
  const [tagDraft, setTagDraft] = useState('');

  // A different (or closed) lightbox image means the editor starts over.
  useEffect(() => {
    setEditingMeta(false);
    setTagDraft('');
  }, [lightbox?.id]);

  useEffect(() => {
    try {
      localStorage.setItem('muso.librarySort', sort);
    } catch {
      // non-fatal
    }
  }, [sort]);
  useEffect(() => {
    try {
      localStorage.setItem('muso.libraryView', view);
    } catch {
      // non-fatal
    }
  }, [view]);

  // Mirror the whole view state into the URL hash so a refresh, a shared link
  // or back/forward reproduces exactly what's on screen.
  useEffect(() => {
    const p = new URLSearchParams();
    if (query.trim()) p.set('q', query.trim());
    if (category) p.set('cat', category);
    for (const t of tags) p.append('tag', t);
    if (resolution !== 'any') p.set('res', resolution);
    if (aspect !== 'any') p.set('aspect', aspect);
    if (device) p.set('dev', device);
    if (format !== 'any') p.set('format', format);
    if (savedOnly) p.set('saved', '1');
    if (sort !== 'newest') p.set('sort', sort);
    if (view !== 'grid') p.set('view', view);
    if (lightbox) p.set('img', lightbox.id);
    else if (imgIntent) p.set('img', imgIntent);
    writeHash('images', p);
  }, [query, category, tags, resolution, aspect, device, format, savedOnly, sort, view, lightbox, imgIntent]);

  // Derived metadata per entry (real dimensions + mime, falling back to params).
  const meta = useMemo(() => {
    const map = new Map<string, { resolution: string; aspect: string; format: string }>();
    for (const entry of history) map.set(entry.id, deriveMeta(entry));
    return map;
  }, [history]);

  const resolutions = useMemo(
    () => [...new Set([...meta.values()].map((m) => m.resolution).filter(Boolean))].sort() as string[],
    [meta]
  );
  const aspects = useMemo(
    () => [...new Set([...meta.values()].map((m) => m.aspect).filter(Boolean))].sort() as string[],
    [meta]
  );
  const formats = useMemo(
    () => [...new Set([...meta.values()].map((m) => m.format).filter(Boolean))].sort() as string[],
    [meta]
  );

  const q = query.trim().toLowerCase();

  /** Entries whose category is no longer in the approved list fall into Uncategorized. */
  function categoryOf(entry: HistoryEntry): string {
    const c = entry.category || '';
    if (!c) return UNCATEGORIZED;
    return categories.includes(c) ? c : UNCATEGORIZED;
  }

  /** Shared predicate so facets can exclude their own dimension. */
  function matches(entry: HistoryEntry, except: 'tags' | 'category' | 'device' | 'none' = 'none'): boolean {
    const m = meta.get(entry.id);
    if (savedOnly && !entry.saved) return false;
    if (except !== 'category' && category !== null && categoryOf(entry) !== category) return false;
    if (
      except !== 'tags' &&
      tags.length &&
      !tags.every((tag) => (entry.tags || []).includes(tag))
    ) {
      return false;
    }
    if (resolution !== 'any' && m?.resolution !== resolution) return false;
    if (aspect !== 'any' && m?.aspect !== aspect) return false;
    if (except !== 'device' && device && !deviceMatches(deviceOf(m?.aspect || ''), device)) return false;
    if (format !== 'any' && m?.format !== format) return false;
    if (q) {
      const haystack = `${entry.prompt} ${entry.description} ${(entry.tags || []).join(' ')}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  }

  // Device facet counts respect every other filter, but not the device itself.
  // Each entry counts toward every button it qualifies for (narrow covers wide).
  const deviceCounts = useMemo(() => {
    const counts = new Map<DeviceKind, number>();
    for (const entry of history) {
      if (!matches(entry, 'device')) continue;
      for (const d of deviceCoverage(deviceOf(meta.get(entry.id)?.aspect || ''))) {
        counts.set(d, (counts.get(d) ?? 0) + 1);
      }
    }
    return counts;
  }, [history, meta, query, category, tags, resolution, aspect, format, savedOnly, device]);

  // Facet counts respect every other filter, but not their own dimension.
  const tagCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of history) {
      if (!matches(entry, 'tags')) continue;
      for (const tag of entry.tags || []) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 24);
  }, [history, meta, query, category, resolution, aspect, format, savedOnly, tags, device]);

  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of history) {
      if (!matches(entry, 'category')) continue;
      const key = categoryOf(entry);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [history, meta, query, tags, resolution, aspect, format, savedOnly, category, device]);

  const visibleCategories = useMemo(() => {
    const list = categories.map((c) => ({ name: c, count: categoryCounts.get(c) ?? 0 }));
    const uncat = categoryCounts.get(UNCATEGORIZED) ?? 0;
    if (uncat > 0) list.push({ name: UNCATEGORIZED, count: uncat });
    return list;
  }, [categories, categoryCounts]);

  const visibleTags = useMemo(() => {
    const selected = tags
      .filter((t) => !tagCounts.some(([name]) => name === t))
      .map((t) => ({ name: t, count: 0 }));
    return [...selected, ...tagCounts.map(([name, count]) => ({ name, count }))];
  }, [tags, tagCounts]);

  const filtered = useMemo(() => history.filter((entry) => matches(entry)), [history, meta, matches]);

  const sorted = useMemo(() => {
    const list = [...filtered];
    const rating = (e: HistoryEntry) => (e.likes ?? 0) - (e.dislikes ?? 0);
    const byNewest = (a: HistoryEntry, b: HistoryEntry) => b.createdAt.localeCompare(a.createdAt);
    switch (sort) {
      case 'oldest':
        return list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      case 'downloads':
        return list.sort((a, b) => (b.downloads ?? 0) - (a.downloads ?? 0) || byNewest(a, b));
      case 'rating':
        return list.sort((a, b) => rating(b) - rating(a) || byNewest(a, b));
      case 'views':
        return list.sort((a, b) => (b.views ?? 0) - (a.views ?? 0) || byNewest(a, b));
      case 'clicks':
        return list.sort((a, b) => (b.clicks ?? 0) - (a.clicks ?? 0) || byNewest(a, b));
      case 'newest':
      default:
        return list.sort(byNewest);
    }
  }, [filtered, sort]);

  const totals = useMemo(() => {
    let views = 0;
    let downloads = 0;
    let likes = 0;
    for (const e of history) {
      views += e.views ?? 0;
      downloads += e.downloads ?? 0;
      likes += e.likes ?? 0;
    }
    return { views, downloads, likes };
  }, [history]);

  const filtersActive =
    Boolean(q) ||
    category !== null ||
    tags.length > 0 ||
    resolution !== 'any' ||
    aspect !== 'any' ||
    device !== null ||
    format !== 'any' ||
    savedOnly;

  function clearFilters() {
    setQuery('');
    setCategory(null);
    setTags([]);
    setResolution('any');
    setAspect('any');
    setDevice(null);
    setFormat('any');
    setSavedOnly(false);
  }

  function toggleTag(tag: string) {
    setTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));
  }

  /** Opening an image counts a click and a view. */
  function openImage(entry: HistoryEntry) {
    onImageEvent(entry.id, 'click');
    setLightbox(entry);
    onImageEvent(entry.id, 'view');
  }

  function trackDownload(entry: HistoryEntry) {
    onImageEvent(entry.id, 'download');
  }

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setLightbox(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightbox]);

  useEffect(() => {
    if (!lightbox) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [lightbox]);

  // A shared link (?img=…) opens that image once it's present in the list.
  useEffect(() => {
    if (lightbox) {
      if (imgIntent) setImgIntent(null);
      return;
    }
    if (!imgIntent) return;
    const entry = history.find((h) => h.id === imgIntent);
    if (entry) {
      setLightbox(entry);
      setImgIntent(null);
    }
  }, [history, lightbox, imgIntent]);

  // Keep the lightbox in sync with store updates (votes, saves, tagging).
  const lightboxEntry = lightbox ? history.find((h) => h.id === lightbox.id) ?? null : null;

  /** Admin metadata editor helpers. */
  const startMetaEdit = (entry: HistoryEntry) => {
    setEditTags(entry.tags ?? []);
    setEditCategory(entry.category || '');
    setTagDraft('');
    setEditingMeta(true);
  };

  const addTagDraft = () => {
    const t = tagDraft.trim().toLowerCase();
    if (!t) return;
    setEditTags((ts) => (ts.includes(t) || ts.length >= 12 ? ts : [...ts, t]));
    setTagDraft('');
  };

  const saveMeta = (entry: HistoryEntry) => {
    onSetMeta?.(entry.id, { tags: editTags, category: editCategory.trim() });
    setEditingMeta(false);
  };

  /** Mobile-variant helpers: portrait-shaped entries and their linked crop. */
  const [variantBusy, setVariantBusy] = useState<string | null>(null);
  const isPhoneShaped = (entry: HistoryEntry | null) => {
    const f = entry?.images?.[0];
    return Boolean(f?.width && f?.height && f.width / f.height <= 0.8);
  };
  const mobileVariantOf = (entry: HistoryEntry | null) =>
    entry ? history.find((e) => e.variantOf === entry.id && isPhoneShaped(e)) ?? null : null;
  const makeMobileVariant = async (entry: HistoryEntry) => {
    if (!onMakeVariant) return;
    setVariantBusy(entry.id);
    const created = await onMakeVariant(entry.id);
    setVariantBusy(null);
    if (created) setLightbox(created);
  };

  const filterSections = (
    <>
      <div className="lib-section">
        <h4 className="lib-heading">Categories</h4>
        <button
          className={`lib-cat ${category === null ? 'active' : ''}`}
          onClick={() => setCategory(null)}
        >
          <span>All images</span>
          <span className="lib-count">{history.length}</span>
        </button>
        {visibleCategories.map(({ name, count }) => (
          <button
            key={name}
            className={`lib-cat ${category === name ? 'active' : ''} ${count === 0 && category !== name ? 'empty' : ''}`}
            onClick={() => setCategory(category === name ? null : name)}
          >
            <span>{name}</span>
            <span className="lib-count">{count}</span>
          </button>
        ))}
      </div>

      {visibleTags.length > 0 && (
        <div className="lib-section">
          <h4 className="lib-heading">Tags</h4>
          <div className="lib-tags">
            {visibleTags.map(({ name, count }) => (
              <button
                key={name}
                className={`chip ${tags.includes(name) ? 'accent' : ''}`}
                onClick={() => toggleTag(name)}
                title={`${count} image${count === 1 ? '' : 's'} — ranked by popularity`}
              >
                {name}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="lib-section">
        <h4 className="lib-heading">Filters</h4>
        <div className="field">
          <span className="field-label">Device</span>
          <div className="device-row">
            {(
              [
                { id: 'phone', icon: '📱', label: 'Phone', hint: 'Portrait ratios phones shoot in' },
                { id: 'wide', icon: '🖥️', label: 'Wide', hint: 'Cinematic / ultrawide desktop frames' },
                { id: 'narrow', icon: '💻', label: 'Narrow', hint: 'Standard desktop & square — wide frames qualify too' },
              ] as { id: DeviceKind; icon: string; label: string; hint: string }[]
            ).map((d) => (
              <button
                key={d.id}
                type="button"
                className={`device-btn ${device === d.id ? 'active' : ''}`}
                onClick={() => setDevice(device === d.id ? null : d.id)}
                title={`${d.hint} — ${deviceCounts.get(d.id) ?? 0} image${deviceCounts.get(d.id) === 1 ? '' : 's'}`}
                aria-pressed={device === d.id}
              >
                <span className="device-icon" aria-hidden="true">
                  {d.icon}
                </span>
                <span>{d.label}</span>
                <span className="lib-count">{deviceCounts.get(d.id) ?? 0}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <span className="field-label">Resolution</span>
          <div className="lib-tags">
            <button
              type="button"
              className={`chip ${resolution === 'any' ? 'accent' : ''}`}
              onClick={() => setResolution('any')}
            >
              Any
            </button>
            {resolutions.map((r) => (
              <button
                key={r}
                type="button"
                className={`chip ${resolution === r ? 'accent' : ''}`}
                onClick={() => setResolution(resolution === r ? 'any' : r)}
              >
                {r}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <span className="field-label">Aspect ratio</span>
          <select value={aspect} onChange={(e) => setAspect(e.target.value)}>
            <option value="any">Any</option>
            {aspects.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <span className="field-label">Format</span>
          <select value={format} onChange={(e) => setFormat(e.target.value)}>
            <option value="any">Any</option>
            {formats.map((f) => (
              <option key={f} value={f}>
                {f.toUpperCase()}
              </option>
            ))}
          </select>
        </div>
        <label className="check">
          <input type="checkbox" checked={savedOnly} onChange={(e) => setSavedOnly(e.target.checked)} />
          ★ Saved only
        </label>
      </div>

      {filtersActive && (
        <button className="btn btn-small btn-ghost" onClick={clearFilters}>
          Clear all filters
        </button>
      )}
    </>
  );

  const badgeFor = (entry: HistoryEntry) => meta.get(entry.id)?.resolution || '';

  return (
    <div className="library">
      <aside className="lib-side">
        <div className="field" style={{ marginBottom: 0 }}>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search prompts, tags, descriptions…"
          />
        </div>

        {isMobile ? (
          <details className="lib-disclosure">
            <summary>Categories, tags &amp; filters{filtersActive ? ' · active' : ''}</summary>
            {filterSections}
          </details>
        ) : (
          filterSections
        )}
      </aside>

      <div className="lib-main">
        <div className="gallery-head">
          <h2>
            Images{' '}
            <span className="muted">
              ({sorted.length === history.length ? historyTotal : `${sorted.length} of ${historyTotal}`})
            </span>
          </h2>
          <div className="lib-controls">
            <span className="lib-summary" title="Library analytics">
              {totals.views} views · {totals.downloads} downloads · {totals.likes} likes
            </span>
            <select
              className="lib-sort"
              value={sort}
              onChange={(e) => setSort(e.target.value as LibrarySort)}
              aria-label="Sort images"
              title="Sort"
            >
              {SORT_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <div className="view-toggle" role="group" aria-label="View mode">
              {VIEW_OPTIONS.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  className={view === o.value ? 'active' : ''}
                  onClick={() => setView(o.value)}
                  title={o.label}
                  aria-label={o.label}
                  aria-pressed={view === o.value}
                >
                  {o.glyph}
                </button>
              ))}
            </div>
            {(untaggedCount > 0 || backfill) && (
              <button
                className="btn btn-small"
                onClick={onBackfill}
                disabled={Boolean(backfill)}
                title="Ask the assistant model to tag images missing metadata or filed under an old category"
              >
                {backfill
                  ? `Tagging ${backfill.done} of ${backfill.total}…`
                  : `✦ Tag ${untaggedCount} older image${untaggedCount === 1 ? '' : 's'}`}
              </button>
            )}
          </div>
        </div>

        {sorted.length === 0 ? (
          <p className="note">
            {history.length === 0
              ? 'Nothing generated yet — your images will collect here, tagged and searchable.'
              : 'No images match these filters.'}
          </p>
        ) : view === 'details' ? (
          <div className="detail-list">
            {sorted.map((entry) => {
              const first = entry.images[0];
              if (!first) return null;
              return (
                <div className="detail-row" key={entry.id}>
                  <ProgressiveImage
                    className="detail-thumb"
                    url={first.url}
                    kind="generated"
                    alt={entry.description || entry.prompt.replace(/\s+/g, ' ').slice(0, 120)}
                    onClick={() => openImage(entry)}
                  />
                  <div className="detail-main">
                    <div className="detail-prompt" onClick={() => openImage(entry)} title="Open image">
                      {entry.prompt.replace(/\s+/g, ' ').slice(0, 160)}
                    </div>
                    {entry.description && <div className="detail-desc">{entry.description}</div>}
                    <div className="detail-meta-row">
                      {entry.category && <span className="chip accent">{entry.category}</span>}
                      {(entry.tags || []).map((tag) => (
                        <button key={tag} className="chip" onClick={() => toggleTag(tag)} title={`Filter by #${tag}`}>
                          #{tag}
                        </button>
                      ))}
                      {entry.saved && <span className="chip accent">★</span>}
                      {entry.nsfw && <span className="chip danger">⚠ NSFW</span>}
                    </div>
                    <div className="detail-stats">
                      <span>{shortModel(entry.model)}</span>
                      {paramSummary(entry.params) && <span>{paramSummary(entry.params)}</span>}
                      <span>{entry.views ?? 0} views</span>
                      <span>{entry.downloads ?? 0} downloads</span>
                      <span>{entry.clicks ?? 0} opens</span>
                      <span>{formatWhen(entry.createdAt)}</span>
                    </div>
                  </div>
                  <div className="detail-actions">
                    {loggedIn && (
                      <>
                        <VoteControls entry={entry} onVote={onVote} />
                        <button
                          className={`btn btn-small ${entry.saved ? 'btn-saved' : ''}`}
                          onClick={() => onToggleSave(entry)}
                          title={entry.saved ? 'Remove from saved' : 'Save'}
                        >
                          {entry.saved ? '★' : '☆'}
                        </button>
                      </>
                    )}
                    <a className="btn btn-small" href={first.url} download={first.file} onClick={() => trackDownload(entry)}>
                      ⤓
                    </a>
                    {loggedIn && (
                      <>
                        <button className="btn btn-small" onClick={() => onUsePrompt(entry)} title="Load this prompt into the editor">
                          ✎
                        </button>
                        <button
                          className="btn btn-small"
                          onClick={() => onUseAsReference(entry)}
                          title="Use as reference image"
                        >
                          ▣
                        </button>
                      </>
                    )}
                    {canDelete(entry) && (
                      <button className="btn btn-small btn-ghost btn-danger" onClick={() => onDelete(entry.id)} title="Delete">
                        ✕
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className={`gallery-grid ${view === 'large' ? 'large' : ''}`}>
            {sorted.map((entry) => {
              const first = entry.images[0];
              if (!first) return null;
              const badge = badgeFor(entry);
              return (
                <div
                  className="gallery-item"
                  key={entry.id}
                  onClick={() => openImage(entry)}
                  title={entry.description || entry.prompt.slice(0, 200)}
                >
                  {/* Small grid previews at the medium tier; the large grid
                      steps up to the 1280px tier so big tiles stay crisp. */}
                  <ProgressiveImage
                    url={first.url}
                    kind="generated"
                    alt={entry.description || entry.prompt.replace(/\s+/g, ' ').slice(0, 120)}
                    tier={view === 'large' ? 'large' : 'medium'}
                  />
                  {entry.saved && <span className="gallery-star">★</span>}
                  {entry.nsfw && (
                    <span className="nsfw-badge" title="Flagged as adult content by the assistant model">
                      ⚠ NSFW
                    </span>
                  )}
                  {taggingIds.includes(entry.id) && (
                    <span className="tagging-badge" title="Adding tags…">
                      ✦
                    </span>
                  )}
                  {entry.private ? (
                    <span className="gallery-badge gallery-badge-private" title="Private — only you see this image in the library">
                      🔒 Private
                    </span>
                  ) : (
                    badge && <span className="gallery-badge">{badge}</span>
                  )}
                  {isPhoneShaped(entry) && (
                    <span className="gallery-badge gallery-badge-mobile" title="Phone-shaped (mobile) image">
                      📱 Mobile
                    </span>
                  )}
                  <div className="gallery-actions">
                    <a
                      href={first.url}
                      download={first.file}
                      title="Download"
                      onClick={(e) => {
                        e.stopPropagation();
                        trackDownload(entry);
                      }}
                    >
                      ⤓
                    </a>
                    {loggedIn && (
                      <>
                        <button
                          title={entry.saved ? 'Remove from saved' : 'Save'}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleSave(entry);
                          }}
                        >
                          {entry.saved ? '★' : '☆'}
                        </button>
                        <button
                          title="Use as reference image"
                          onClick={(e) => {
                            e.stopPropagation();
                            onUseAsReference(entry);
                          }}
                        >
                          ▣
                        </button>
                      </>
                    )}
                    {canDelete(entry) && (
                      <button
                        title="Delete"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDelete(entry.id);
                        }}
                      >
                        ✕
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Infinite scroll: the sentinel below the list is watched, and the
            next page loads itself as you approach the bottom — no button. */}
        {hasMore && sorted.length > 0 && (
          <div className="lib-loadmore" ref={sentinelRef} aria-live="polite">
            {loadingMore && <span className="note">Loading older images…</span>}
          </div>
        )}
      </div>

      {lightboxEntry && lightboxEntry.images[0] && (
        <div className="lightbox" onClick={() => setLightbox(null)}>
          <button className="lightbox-close" onClick={() => setLightbox(null)} aria-label="Close" title="Close (Esc)">
            ✕
          </button>
          <div className="lightbox-inner" onClick={(e) => e.stopPropagation()}>
            {/* Full-size original — the best quality the library holds. The
                declared width/height reserve the correct box (no layout
                shift) and the tiny tier blurs in behind it while the full
                bytes download, so it never sits blank. */}
            <img
              src={lightboxEntry.images[0].url}
              width={lightboxEntry.images[0].width ?? undefined}
              height={lightboxEntry.images[0].height ?? undefined}
              style={
                lightboxEntry.images[0].width && lightboxEntry.images[0].height
                  ? {
                      backgroundImage: `url("${thumbUrl(lightboxEntry.images[0].url, 'generated', 'tiny')}")`,
                      backgroundSize: 'contain',
                      backgroundRepeat: 'no-repeat',
                      backgroundPosition: 'center',
                    }
                  : undefined
              }
              alt={lightboxEntry.description || lightboxEntry.prompt.replace(/\s+/g, ' ').slice(0, 120)}
              decoding="async"
            />
            {lightboxEntry.nsfw && (
              <p className="note" style={{ color: 'var(--danger)', margin: 0 }}>
                ⚠ Flagged as adult content by the assistant model.
              </p>
            )}
            {lightboxEntry.description && <p className="lightbox-description">{lightboxEntry.description}</p>}
            {(lightboxEntry.template || lightboxEntry.prompt) && (
              <pre className="lightbox-prompt">{lightboxEntry.template || lightboxEntry.prompt}</pre>
            )}
            {(lightboxEntry.tags?.length || lightboxEntry.category) && (
              <div className="row">
                {lightboxEntry.category && <span className="chip accent">{lightboxEntry.category}</span>}
                {(lightboxEntry.tags || []).map((tag) => (
                  <button
                    key={tag}
                    className="chip"
                    title={`Filter by #${tag}`}
                    onClick={() => {
                      toggleTag(tag);
                      setLightbox(null);
                    }}
                  >
                    #{tag}
                  </button>
                ))}
              </div>
            )}
            {isAdmin && (
              <div className="row" style={{ marginTop: 8 }}>
                <button
                  className="btn btn-small btn-ghost"
                  onClick={() => (editingMeta ? setEditingMeta(false) : startMetaEdit(lightboxEntry))}
                  title={editingMeta ? 'Close the editor' : 'Correct the category or tags on this image'}
                >
                  {editingMeta ? 'Done' : '✎ Edit tags & category'}
                </button>
              </div>
            )}
            {isAdmin && editingMeta && (
              <div className="lightbox-edit">
                <label>
                  Category
                  <select value={editCategory} onChange={(e) => setEditCategory(e.target.value)}>
                    {editCategory && !categories.includes(editCategory) && (
                      <option value={editCategory}>{editCategory}</option>
                    )}
                    {categories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="tag-editor">
                  {editTags.map((t) => (
                    <span className="chip" key={t}>
                      #{t}
                      <button
                        type="button"
                        aria-label={`Remove tag ${t}`}
                        title={`Remove #${t}`}
                        onClick={() => setEditTags((ts) => ts.filter((x) => x !== t))}
                      >
                        ✕
                      </button>
                    </span>
                  ))}
                  <input
                    type="text"
                    value={tagDraft}
                    onChange={(e) => setTagDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addTagDraft();
                      }
                    }}
                    placeholder="Add a tag…"
                    aria-label="Add a tag"
                  />
                  <button type="button" className="btn btn-small btn-ghost" onClick={addTagDraft} disabled={!tagDraft.trim()}>
                    Add
                  </button>
                </div>
                <div className="row">
                  <button className="btn btn-small btn-primary" onClick={() => saveMeta(lightboxEntry)}>
                    Save
                  </button>
                  <button className="btn btn-small btn-ghost" onClick={() => setEditingMeta(false)}>
                    Cancel
                  </button>
                </div>
              </div>
            )}
            <div className="lightbox-meta">
              <span>
                {shortModel(lightboxEntry.model)}
                {paramSummary(lightboxEntry.params) ? ` · ${paramSummary(lightboxEntry.params)}` : ''} ·{' '}
                {formatWhen(lightboxEntry.createdAt)}
                {(lightboxEntry.views ?? 0) > 0 && ` · ${lightboxEntry.views} views`}
                {(lightboxEntry.downloads ?? 0) > 0 && ` · ${lightboxEntry.downloads} downloads`}
              </span>
              <div className="row">
                {loggedIn && (
                  <>
                    <VoteControls entry={lightboxEntry} onVote={onVote} />
                    <button className="btn btn-small" onClick={() => onToggleSave(lightboxEntry)}>
                      {lightboxEntry.saved ? '★ Saved' : '☆ Save'}
                    </button>
                    <button
                      className="btn btn-small"
                      onClick={() => {
                        onUsePrompt(lightboxEntry);
                        setLightbox(null);
                      }}
                      title="Load this prompt into the editor"
                    >
                      Use prompt
                    </button>
                  </>
                )}
                <a
                  className="btn btn-small"
                  href={lightboxEntry.images[0].url}
                  download={lightboxEntry.images[0].file}
                  onClick={() => trackDownload(lightboxEntry)}
                >
                  Download
                </a>
                {/* Shareable, crawlable page for this wallpaper (SEO surface). */}
                <a
                  className="btn btn-small"
                  href={`/wallpaper/${encodeURIComponent(lightboxEntry.id)}`}
                  target="_blank"
                  rel="noreferrer"
                  title="Open the shareable wallpaper page"
                >
                  ⧉ Wallpaper page
                </a>
                {loggedIn && (
                  <button
                    className="btn btn-small"
                    onClick={() => {
                      onUseAsReference(lightboxEntry);
                      setLightbox(null);
                    }}
                  >
                    Use as reference
                  </button>
                )}
                {loggedIn && !isPhoneShaped(lightboxEntry) && (
                  <button
                    className="btn btn-small"
                    disabled={variantBusy === lightboxEntry.id}
                    title={
                      mobileVariantOf(lightboxEntry)
                        ? 'Open the mobile variant of this image'
                        : 'Generate a portrait 9:16 version using this image and prompt as references (spends credits)'
                    }
                    onClick={() => {
                      const v = mobileVariantOf(lightboxEntry);
                      if (v) setLightbox(v);
                      else void makeMobileVariant(lightboxEntry);
                    }}
                  >
                    {variantBusy === lightboxEntry.id
                      ? 'Creating…'
                      : mobileVariantOf(lightboxEntry)
                        ? '📱 Mobile variant'
                        : '📱 Make mobile variant'}
                  </button>
                )}
                {/* Privacy follows the delete rule: owner or admin only. */}
                {canDelete(lightboxEntry) && (
                  <button
                    className="btn btn-small"
                    onClick={() => onTogglePrivate(lightboxEntry)}
                    title={
                      lightboxEntry.private
                        ? 'Make public — everyone sees it in the library'
                        : 'Make private — only you see it in the library (direct links still work)'
                    }
                  >
                    {lightboxEntry.private ? '🌐 Make public' : '🔒 Make private'}
                  </button>
                )}
                {canDelete(lightboxEntry) && (
                  <button
                    className="btn btn-small btn-ghost btn-danger"
                    onClick={() => onDelete(lightboxEntry.id)}
                    title="Delete this image permanently"
                  >
                    Delete
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
