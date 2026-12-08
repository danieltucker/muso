import { useEffect, useState } from 'react';
import { formatWhen, paramSummary, shortModel } from '../lib/format';
import type { HistoryEntry } from '../types';

interface Props {
  history: HistoryEntry[];
  onToggleSave: (entry: HistoryEntry) => void;
  onUsePrompt: (entry: HistoryEntry) => void;
  onUseAsReference: (entry: HistoryEntry) => void;
  onDelete: (id: string) => void;
}

export default function GalleryView({ history, onToggleSave, onUsePrompt, onUseAsReference, onDelete }: Props) {
  const [filter, setFilter] = useState<'all' | 'saved'>('all');
  const [lightbox, setLightbox] = useState<HistoryEntry | null>(null);

  const savedCount = history.filter((h) => h.saved).length;
  const shown = filter === 'saved' ? history.filter((h) => h.saved) : history;

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setLightbox(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightbox]);

  // Lock body scrolling while the lightbox is open.
  useEffect(() => {
    if (!lightbox) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [lightbox]);

  // Keep the lightbox in sync when the entry's saved flag toggles.
  const lightboxEntry = lightbox ? history.find((h) => h.id === lightbox.id) ?? null : null;

  return (
    <section className="stage-gallery">
      <div className="gallery-head">
        <h2>
          Gallery <span className="muted">({history.length})</span>
        </h2>
        <div className="row">
          <button
            className={`chip ${filter === 'all' ? 'accent' : ''}`}
            onClick={() => setFilter('all')}
            title="Show every generation"
          >
            All ({history.length})
          </button>
          <button
            className={`chip ${filter === 'saved' ? 'accent' : ''}`}
            onClick={() => setFilter('saved')}
            title="Show only starred images"
          >
            ★ Saved ({savedCount})
          </button>
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="note">
          {filter === 'saved'
            ? 'No saved images yet — star ☆ an image to keep it here.'
            : 'Nothing generated yet.'}
        </p>
      ) : (
        <div className="gallery-grid">
          {shown.map((entry) => {
            const first = entry.images[0];
            if (!first) return null;
            const badge = [
              entry.params?.resolution && entry.params.resolution !== 'auto' ? entry.params.resolution : '',
              typeof entry.cost === 'number' && entry.cost > 0 ? `$${entry.cost.toFixed(2)}` : '',
            ]
              .filter(Boolean)
              .join(' · ');
            return (
              <div
                className="gallery-item"
                key={entry.id}
                onClick={() => setLightbox(entry)}
                title={entry.prompt.slice(0, 200)}
              >
                <img src={first.url} loading="lazy" alt="" />
                {entry.saved && <span className="gallery-star">★</span>}
                {badge && <span className="gallery-badge">{badge}</span>}
                <div className="gallery-actions">
                  <a href={first.url} download={first.file} title="Download" onClick={(e) => e.stopPropagation()}>
                    ⤓
                  </a>
                  <button
                    title={entry.saved ? 'Remove from saved' : 'Save to gallery'}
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

      {lightboxEntry && lightboxEntry.images[0] && (
        <div className="lightbox" onClick={() => setLightbox(null)}>
          <div className="lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <img src={lightboxEntry.images[0].url} alt="" />
            {(lightboxEntry.template || lightboxEntry.prompt) && (
              <pre className="lightbox-prompt">{lightboxEntry.template || lightboxEntry.prompt}</pre>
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
    </section>
  );
}
