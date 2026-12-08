import { useRef, useState } from 'react';
import { MAX_REFERENCE_IMAGES, processImageFile } from '../lib/image';
import type { Notify, SourceImage } from '../types';

interface Props {
  images: SourceImage[];
  onImagesChange: (images: SourceImage[]) => void;
  notify: Notify;
}

export default function ImagesPanel({ images, onImagesChange, notify }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);

  async function addFiles(list: FileList | File[] | null) {
    if (!list) return;
    const files = Array.from(list);
    if (!files.length) return;

    const room = MAX_REFERENCE_IMAGES - images.length;
    if (room <= 0) {
      notify(`The limit is ${MAX_REFERENCE_IMAGES} reference images`, 'error');
      return;
    }

    setBusy(true);
    const accepted: SourceImage[] = [];
    const taken = images.map((img) => img.token);
    for (const file of files.slice(0, room)) {
      if (!file.type.startsWith('image/')) {
        notify(`Skipped ${file.name} — not an image`, 'error');
        continue;
      }
      try {
        const processed = await processImageFile(file, taken);
        taken.push(processed.token);
        accepted.push(processed);
      } catch {
        notify(`Could not read ${file.name}`, 'error');
      }
    }
    if (files.length > room) {
      notify(`Only ${room} more image${room === 1 ? '' : 's'} fit — the limit is ${MAX_REFERENCE_IMAGES}.`, 'error');
    }
    if (accepted.length) onImagesChange([...images, ...accepted]);
    setBusy(false);
  }

  function removeImage(id: string) {
    onImagesChange(images.filter((img) => img.id !== id));
  }

  return (
    <div>
      <section className="panel-section">
        <h3 className="panel-title">Reference images ({images.length}/{MAX_REFERENCE_IMAGES})</h3>
        <div
          className={`dropzone ${dragOver ? 'over' : ''}`}
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            addFiles(e.dataTransfer.files);
          }}
        >
          {busy ? 'Processing…' : 'Add images — click or drag & drop'}
          <div className="note" style={{ marginTop: 4 }}>
            Photos, screenshots, logos… the model uses them for edits, style and subject reference. Large photos are
            resized automatically.
          </div>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            addFiles(e.target.files);
            e.target.value = '';
          }}
        />

        {images.length > 0 && (
          <>
            <div className="thumb-grid">
              {images.map((img) => (
                <div className="thumb" key={img.id} title={`${img.name} — reference it as {{${img.token}}}`}>
                  <img src={img.url} alt={img.name} />
                  <span className="thumb-token">{`{{${img.token}}}`}</span>
                  <button title="Remove" onClick={() => removeImage(img.id)}>
                    ✕
                  </button>
                </div>
              ))}
            </div>
            <div className="row" style={{ marginTop: 10 }}>
              <button
                className="btn btn-small btn-ghost btn-danger"
                onClick={() => {
                  if (window.confirm('Remove all reference images?')) onImagesChange([]);
                }}
              >
                Clear all
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
