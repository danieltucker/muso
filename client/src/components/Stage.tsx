import { formatWhen, paramSummary, shortModel } from '../lib/format';
import type { HistoryEntry } from '../types';

interface Props {
  current: HistoryEntry | null;
  generating: boolean;
  generatingModel: string;
  onToggleSave: (entry: HistoryEntry) => void;
  onUseAsReference: (entry: HistoryEntry) => void;
  onDelete: (id: string) => void;
}

export default function Stage({
  current,
  generating,
  generatingModel,
  onToggleSave,
  onUseAsReference,
  onDelete,
}: Props) {
  return (
    <section className="stage-hero">
      {generating ? (
        <div className="stage-loading">
          <div className="spinner" />
          <p>Generating with {shortModel(generatingModel)}…</p>
          <p className="muted">This usually takes 10–60 seconds.</p>
        </div>
      ) : current && current.images[0] ? (
        <>
          <img className="stage-image" src={current.images[0].url} alt="Generated image" />
          {current.images.length > 1 && (
            <div className="row" style={{ marginTop: 10 }}>
              {current.images.map((file, i) => (
                <a key={file.file} className="btn btn-small" href={file.url} download={file.file}>
                  Image {i + 1} ⤓
                </a>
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
              <a className="btn btn-small" href={current.images[0].url} download={current.images[0].file}>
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
  );
}
