import { useEffect, useState } from 'react';
import type { GenParams, HistoryEntry } from '../types';

interface Props {
  current: HistoryEntry | null;
  generating: boolean;
  generatingModel: string;
  history: HistoryEntry[];
  onUseAsReference: (entry: HistoryEntry) => void;
  onDelete: (id: string) => void;
}

function formatWhen(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function paramSummary(params: GenParams | undefined): string {
  if (!params) return '';
  const bits: string[] = [];
  if (params.aspectRatio && params.aspectRatio !== 'auto') bits.push(params.aspectRatio);
  if (params.resolution && params.resolution !== 'auto') bits.push(params.resolution);
  if (params.quality && params.quality !== 'auto') bits.push(params.quality);
  if (params.outputFormat && params.outputFormat !== 'auto') bits.push(params.outputFormat.toUpperCase());
  if (params.background && params.background !== 'auto') bits.push(params.background);
  if (params.n > 1) bits.push(`${params.n} images`);
  return bits.join(' · ');
}

function shortModel(model: string): string {
  return model.includes('/') ? model.split('/')[1] : model;
}

export default function Stage({
  current,
  generating,
  generatingModel,
  history,
  onUseAsReference,
  onDelete,
}: Props) {
  const [activeFile, setActiveFile] = useState(0);
  const [lightbox, setLightbox] = useState<HistoryEntry | null>(null);

  useEffect(() => setActiveFile(0), [current?.id]);

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setLightbox(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightbox]);

  const activeImage = current?.images[activeFile] || current?.images[0];

  return (
    <>
      <section className="stage-hero">
        {generating ? (
          <div className="stage-loading">
            <div className="spinner" />
            <p>Generating with {shortModel(generatingModel)}…</p>
            <p className="muted">This usually takes 10–60 seconds.</p>
          </div>
        ) : current && activeImage ? (
          <>
            <img
              className="stage-image"
              src={activeImage.url}
              alt="Generated image"
              onClick={() => setLightbox(current)}
            />
            {current.images.length > 1 && (
              <div className="row stage-files">
                {current.images.map((file, i) => (
                  <button
                    key={file.file}
                    className={`thumb-mini ${i === activeFile ? 'active' : ''}`}
                    onClick={() => setActiveFile(i)}
                  >
                    <img src={file.url} alt="" />
                  </button>
                ))}
              </div>
            )}
            <div className="stage-meta">
              <div className="stage-meta-info">
                <span className="chip accent" title={current.model}>
                  {shortModel(current.model)}
                </span>
                {paramSummary(current.params) && <span>{paramSummary(current.params)}</span>}
                {typeof current.cost === 'number' && current.cost > 0 && <span>${current.cost.toFixed(3)}</span>}
                <span>{formatWhen(current.createdAt)}</span>
              </div>
              <div className="row">
                <a className="btn btn-small" href={activeImage.url} download={activeImage.file}>
                  Download
                </a>
                <button
                  className="btn btn-small"
                  onClick={() => onUseAsReference(current)}
                  title="Add this image to your reference images for follow-up edits"
                >
                  Use as reference
                </button>
                <button className="btn btn-small btn-ghost btn-danger" onClick={() => onDelete(current.id)}>
                  Delete
                </button>
              </div>
            </div>
          </>
        ) : (
          <div className="stage-empty">
            <span className="stage-empty-mark">夢</span>
            <p>Generate an image and it will appear here.</p>
            <p className="muted">Write a prompt, add reference images if you like, then hit Generate.</p>
          </div>
        )}
      </section>

      <section className="stage-gallery">
        <h2>
          History <span className="muted">({history.length})</span>
        </h2>
        {history.length === 0 ? (
          <p className="note">Nothing generated yet.</p>
        ) : (
          <div className="gallery-grid">
            {history.map((entry) => {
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
                  {badge && <span className="gallery-badge">{badge}</span>}
                  <div className="gallery-actions">
                    <a href={first.url} download={first.file} title="Download" onClick={(e) => e.stopPropagation()}>
                      ⤓
                    </a>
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
      </section>

      {lightbox && lightbox.images[0] && (
        <div className="lightbox" onClick={() => setLightbox(null)}>
          <div className="lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <img src={lightbox.images[0].url} alt="" />
            <div className="lightbox-meta">
              <span>
                {lightbox.model}
                {paramSummary(lightbox.params) ? ` · ${paramSummary(lightbox.params)}` : ''} ·{' '}
                {formatWhen(lightbox.createdAt)}
              </span>
              <div className="row">
                <a className="btn btn-small" href={lightbox.images[0].url} download={lightbox.images[0].file}>
                  Download
                </a>
                <button
                  className="btn btn-small"
                  onClick={() => {
                    onUseAsReference(lightbox);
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
    </>
  );
}
