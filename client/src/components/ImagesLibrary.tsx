import { useEffect, useMemo, useState } from 'react';
import { deriveMeta, formatWhen, paramSummary, shortModel } from '../lib/format';
import { useMediaQuery } from './ui';
import type { HistoryEntry } from '../types';

interface Props {
  history: HistoryEntry[];
  taggingIds: string[];
  /** entries missing tags/description */
  untaggedCount: number;
  backfill: { done: number; total: number } | null;
  onBackfill: () => void;
  /** approved category list from server config */
  categories: string[];
  onToggleSave: (entry: HistoryEntry) => void;
  onUsePrompt: (entry: HistoryEntry) => void;
  onUseAsReference: (entry: HistoryEntry) => void;
  onDelete: (id: string) => void;
}

const UNCATEGORIZED = 'Uncategorized';

export default function ImagesLibrary({
  history,
  taggingIds,
  untaggedCount,
  backfill,
  onBackfill,
  categories,
  onToggleSave,
  onUsePrompt,
  onUseAsReference,
  onDelete,
}: Props) {
  const isMobile = useMediaQuery('(max-width: 959px)');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [resolution, setResolution] = useState('any');
  const [aspect, setAspect] = useState('any');
  const [format, setFormat] = useState('any');
  const [savedOnly, setSavedOnly] = useState(false);
  const [lightbox, setLightbox] = useState<HistoryEntry | null>(null);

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
  function matches(entry: HistoryEntry, except: 'tags' | 'category' | 'none' = 'none'): boolean {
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
    if (format !== 'any' && m?.format !== format) return false;
    if (q) {
      const haystack = `${entry.prompt} ${entry.description} ${(entry.tags || []).join(' ')}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  }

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
  }, [history, meta, query, category, resolution, aspect, format, savedOnly, tags]);

  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of history) {
      if (!matches(entry, 'category')) continue;
      const key = categoryOf(entry);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [history, meta, query, tags, resolution, aspect, format, savedOnly, category]);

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

  const filtersActive =
    Boolean(q) ||
    category !== null ||
    tags.length > 0 ||
    resolution !== 'any' ||
    aspect !== 'any' ||
    format !== 'any' ||
    savedOnly;

  function clearFilters() {
    setQuery('');
    setCategory(null);
    setTags([]);
    setResolution('any');
    setAspect('any');
    setFormat('any');
    setSavedOnly(false);
  }

  function toggleTag(tag: string) {
    setTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));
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

  // Keep the lightbox in sync with store updates (saved flag, tagging results).
  const lightboxEntry = lightbox ? history.find((h) => h.id === lightbox.id) ?? null : null;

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
          <span className="field-label">Resolution</span>
          <select value={resolution} onChange={(e) => setResolution(e.target.value)}>
            <option value="any">Any</option>
            {resolutions.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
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
              ({filtered.length === history.length ? history.length : `${filtered.length} of ${history.length}`})
            </span>
          </h2>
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

        {filtered.length === 0 ? (
          <p className="note">
            {history.length === 0
              ? 'Nothing generated yet — your images will collect here, tagged and searchable.'
              : 'No images match these filters.'}
          </p>
        ) : (
          <div className="gallery-grid">
            {filtered.map((entry) => {
              const first = entry.images[0];
              if (!first) return null;
              const m = meta.get(entry.id);
              const badge = [m?.resolution || '', typeof entry.cost === 'number' && entry.cost > 0 ? `$${entry.cost.toFixed(2)}` : '']
                .filter(Boolean)
                .join(' · ');
              return (
                <div
                  className="gallery-item"
                  key={entry.id}
                  onClick={() => setLightbox(entry)}
                  title={entry.description || entry.prompt.slice(0, 200)}
                >
                  <img src={first.url} loading="lazy" alt="" />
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
                  {badge && <span className="gallery-badge">{badge}</span>}
                  <div className="gallery-actions">
                    <a href={first.url} download={first.file} title="Download" onClick={(e) => e.stopPropagation()}>
                      ⤓
                    </a>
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
                    <button
                      title="Delete"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDelete(entry.id);
                      }}
                    >
                      ✕
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {lightboxEntry && lightboxEntry.images[0] && (
        <div className="lightbox" onClick={() => setLightbox(null)}>
          <div className="lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <img src={lightboxEntry.images[0].url} alt="" />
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
            <div className="lightbox-meta">
              <span>
                {shortModel(lightboxEntry.model)}
                {paramSummary(lightboxEntry.params) ? ` · ${paramSummary(lightboxEntry.params)}` : ''} ·{' '}
                {formatWhen(lightboxEntry.createdAt)}
              </span>
              <div className="row">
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
                <a className="btn btn-small" href={lightboxEntry.images[0].url} download={lightboxEntry.images[0].file}>
                  Download
                </a>
                <button
                  className="btn btn-small"
                  onClick={() => {
                    onUseAsReference(lightboxEntry);
                    setLightbox(null);
                  }}
                >
                  Use as reference
                </button>
                <button className="btn btn-small btn-ghost" onClick={() => setLightbox(null)}>
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
