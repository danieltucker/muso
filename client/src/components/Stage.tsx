import { useEffect, useState } from 'react';
import { formatWhen, paramSummary, shortModel } from '../lib/format';
import { thumbUrl } from '../lib/thumb';
import ImageViewer from './ImageViewer';
import type { HistoryEntry } from '../types';

interface Props {
  current: HistoryEntry | null;
  generating: boolean;
  generatingModel: string;
  onToggleSave: (entry: HistoryEntry) => void;
  onUsePrompt: (entry: HistoryEntry) => void;
  onUseAsReference: (entry: HistoryEntry) => void;
  onDelete: (id: string) => void;
}

export default function Stage({
  current,
  generating,
  generatingModel,
  onToggleSave,
  onUsePrompt,
  onUseAsReference,
  onDelete,
}: Props) {
  const [activeFile, setActiveFile] = useState(0);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    setActiveFile(0);
    setZoomed(false);
  }, [current?.id]);

  const activeImage = current?.images[activeFile] || current?.images[0];

  return (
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
            title="Click to zoom"
            role="button"
            tabIndex={0}
            aria-label="Zoom the generated image"
            onClick={() => setZoomed(true)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setZoomed(true);
              }
            }}
          />
          {current.images.length > 1 && (
            <div className="row stage-files">
              {current.images.map((file, i) => (
                <button
                  key={file.file}
                  className={`thumb-mini ${i === activeFile ? 'active' : ''}`}
                  onClick={() => setActiveFile(i)}
                  title={`Image ${i + 1}`}
                >
                  <img src={thumbUrl(file.url, 'generated')} alt="" decoding="async" />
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
              <button
                className={`btn btn-small ${current.saved ? 'btn-saved' : ''}`}
                onClick={() => onToggleSave(current)}
                title={current.saved ? 'Remove from your saved gallery' : 'Save to your gallery'}
              >
                {current.saved ? '★ Saved' : '☆ Save'}
              </button>
              <button className="btn btn-small" onClick={() => onUsePrompt(current)} title="Load this prompt into the editor">
                Use prompt
              </button>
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
          {zoomed && (
            <ImageViewer
              image={{ url: activeImage.url, name: current.description || 'Generated image' }}
              onClose={() => setZoomed(false)}
            />
          )}
        </>
      ) : (
        <div className="stage-empty">
          <span className="stage-empty-mark">夢</span>
          <p>Generate an image and it will appear here.</p>
          <p className="muted">Write a prompt, add reference images if you like, then hit Generate.</p>
        </div>
      )}
    </section>
  );
}
