import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { MAX_REFERENCE_IMAGES, pastedImages, processImageFile } from '../lib/image';
import { thumbUrl } from '../lib/thumb';
import ImageViewer from './ImageViewer';
import type { Notify, SourceImage } from '../types';

interface Props {
  images: SourceImage[];
  onImagesChange: (images: SourceImage[]) => void;
  notify: Notify;
  /** add the stage's current generated image (only passed when there is one) */
  onUseCurrent?: () => void;
}

export default function ImagesPanel({ images, onImagesChange, notify, onUseCurrent }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [zoomed, setZoomed] = useState<SourceImage | null>(null);

  // Pasting an image anywhere in the reference section adds it as a
  // reference, same as clicking or dropping.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as Node | null;
      if (!target || !rootRef.current?.contains(target)) return;
      const files = pastedImages(e);
      if (!files.length) return;
      e.preventDefault();
      void addFiles(files);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  });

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
      if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
        notify(`Skipped ${file.name} — only PNG, JPEG or WebP can be uploaded`, 'error');
        continue;
      }
      try {
        const processed = await processImageFile(file, taken);
        taken.push(processed.token);
        try {
          // Persist server-side so the {{token}} survives refreshes and restarts.
          const { reference } = await api.uploadReference({
            name: file.name,
            mime: processed.mime,
            data: processed.data,
          });
          accepted.push({
            ...processed,
            id: reference.id,
            token: reference.token,
            url: reference.url,
            persisted: true,
            nsfw: reference.nsfw ?? null,
          });
          if (reference.nsfw) {
            notify(`⚠ “${file.name}” was flagged as NSFW — review it in Admin or delete it.`, 'error');
          }
        } catch {
          // server storage unavailable — keep it in memory for this session
          accepted.push(processed);
        }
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

  function removeImage(img: SourceImage) {
    onImagesChange(images.filter((i) => i.id !== img.id));
    if (img.persisted) {
      // soft remove server-side; no need to narrate server details to the user
      api.removeReference(img.id).catch(() => {});
      notify('Removed from your prompt');
    }
  }

  return (
    <div ref={rootRef}>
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
          {busy ? 'Processing…' : 'Add reference images — click, drag & drop, or paste'}
          <div className="note" style={{ marginTop: 4 }}>
            Up to 14. Large photos are resized automatically.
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
        {onUseCurrent && (
          <div className="row" style={{ marginTop: 8 }}>
            <button
              className="btn btn-small btn-ghost"
              onClick={onUseCurrent}
              title="Add the image currently on the stage to your reference images"
            >
              Use current image
            </button>
          </div>
        )}

        {images.length > 0 && (
          <>
            <div className="thumb-grid">
              {images.map((img) => (
                <div
                  className="thumb"
                  key={img.id}
                  title={`${img.name} — click to zoom · reference it as @${img.token}`}
                  onClick={() => setZoomed(img)}
                >
                  <img src={thumbUrl(img.url, 'references')} alt={img.name} loading="lazy" decoding="async" />
                  {img.nsfw && <span className="nsfw-badge" title="Flagged as NSFW">⚠</span>}
                  <span className="thumb-token">{`@${img.token}`}</span>
                  <button
                    title="Remove"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeImage(img);
                    }}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
            <p className="note" style={{ marginTop: 8 }}>
              Reference an image in your prompt with <b>@token</b> — for example “take the face from{' '}
              <code>@NDS-412</code> and …”.
            </p>
            <div className="row" style={{ marginTop: 10 }}>
              <button
                className="btn btn-small btn-ghost btn-danger"
                onClick={() => {
                  if (!window.confirm('Remove all reference images from your prompt?')) return;
                  for (const img of images) {
                    if (img.persisted) api.removeReference(img.id).catch(() => {});
                  }
                  onImagesChange([]);
                  notify('Removed from your prompt');
                }}
              >
                Clear all
              </button>
            </div>
          </>
        )}
      </section>

      {zoomed && <ImageViewer image={zoomed} onClose={() => setZoomed(null)} />}
    </div>
  );
}
