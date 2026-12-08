import { useEffect, useState } from 'react';
import type { HistoryEntry } from '../types';

interface Props {
  current: HistoryEntry | null;
  generating: boolean;
  generatingModelName: string;
  history: HistoryEntry[];
  modelNames: Record<string, string>;
  onContinue: (entry: HistoryEntry) => void;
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

export default function Stage({
  current,
  generating,
  generatingModelName,
  history,
  modelNames,
  onContinue,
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
            <p>Generating with {generatingModelName}…</p>
            <p className="muted">Nano Banana usually takes 10–60 seconds.</p>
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
                <span className="chip accent">{modelNames[current.model] || current.model}</span>
                <span>
                  {current.params?.aspectRatio} · {current.params?.imageSize} ·{' '}
                  {current.params?.mimeType === 'image/jpeg' ? 'JPEG' : 'PNG'}
                  {current.params?.background && current.params.background !== 'auto'
                    ? ` · ${current.params.background}`
                    : ''}
                </span>
                <span>{formatWhen(current.createdAt)}</span>
              </div>
              <div className="row">
                <a className="btn btn-small" href={activeImage.url} download={activeImage.file}>
                  Download
                </a>
                {current.interactionId && (
                  <button className="btn btn-small" onClick={() => onContinue(current)} title="Keep editing this image in the same thread">
                    Continue editing
                  </button>
                )}
                <button className="btn btn-small btn-ghost btn-danger" onClick={() => onDelete(current.id)}>
                  Delete
                </button>
              </div>
            </div>
            {current.notes && <p className="note stage-notes">{current.notes}</p>}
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
              return (
                <div className="gallery-item" key={entry.id} onClick={() => setLightbox(entry)} title={entry.prompt.slice(0, 200)}>
                  <img src={first.url} loading="lazy" alt="" />
                  <span className="gallery-badge">
                    {entry.params?.imageSize}
                    {entry.interactionId ? ' · thread' : ''}
                  </span>
                  <div className="gallery-actions">
                    <a href={first.url} download={first.file} title="Download" onClick={(e) => e.stopPropagation()}>
                      ⤓
                    </a>
                    {entry.interactionId && (
                      <button
                        title="Continue editing from this image"
                        onClick={(e) => {
                          e.stopPropagation();
                          onContinue(entry);
                        }}
                      >
                        ✎
                      </button>
                    )}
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
                {modelNames[lightbox.model] || lightbox.model} · {lightbox.params?.aspectRatio} ·{' '}
                {lightbox.params?.imageSize} · {formatWhen(lightbox.createdAt)}
              </span>
              <div className="row">
                <a className="btn btn-small" href={lightbox.images[0].url} download={lightbox.images[0].file}>
                  Download
                </a>
                {lightbox.interactionId && (
                  <button
                    className="btn btn-small"
                    onClick={() => {
                      onContinue(lightbox);
                      setLightbox(null);
                    }}
                  >
                    Continue editing
                  </button>
                )}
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
