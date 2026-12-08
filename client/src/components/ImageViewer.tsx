import { useEffect, useRef, useState } from 'react';

/** Anything the viewer can show: a reference image, a library entry, or a stage image. */
interface ZoomImage {
  url: string;
  name: string;
  token?: string;
}

interface Props {
  image: ZoomImage;
  onClose: () => void;
}

const MIN_SCALE = 1;
const MAX_SCALE = 8;

/**
 * Full-screen zoom viewer for reference images: scroll/pinch to zoom,
 * drag to pan, double-click/double-tap toggles between 1x and 2.5x.
 * Closes on Escape, the ✕ button, or a click on the backdrop.
 */
export default function ImageViewer({ image, onClose }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef({
    mode: 'none' as 'none' | 'pan' | 'pinch',
    startDist: 0,
    startScale: 1,
    startPan: { x: 0, y: 0 },
    startPt: { x: 0, y: 0 },
    moved: 0,
    lastTap: 0,
  });

  // Esc closes the viewer.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Keep the pan within bounds so the image can't be flung off-screen.
  function clampPos(p: { x: number; y: number }, s: number) {
    const el = wrapRef.current;
    const w = el ? el.offsetWidth : 0; // offsetWidth ignores the transform
    const h = el ? el.offsetHeight : 0;
    const mx = Math.max(0, ((s - 1) * w) / 2);
    const my = Math.max(0, ((s - 1) * h) / 2);
    return {
      x: Math.min(mx, Math.max(-mx, p.x)),
      y: Math.min(my, Math.max(-my, p.y)),
    };
  }

  // Zoom around a screen point so what's under the cursor stays put.
  function zoomAt(clientX: number, clientY: number, next: number) {
    const el = wrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect(); // reflects the current transform
    const dx = clientX - (rect.left + rect.width / 2);
    const dy = clientY - (rect.top + rect.height / 2);
    const ratio = next / scale;
    setPos(clampPos({ x: dx - ratio * (dx - pos.x), y: dy - ratio * (dy - pos.y) }, next));
    setScale(next);
  }

  function resetZoom() {
    setScale(1);
    setPos({ x: 0, y: 0 });
  }

  // Wheel zoom — native listener so preventDefault works (React's is passive).
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
      const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale * factor));
      if (next !== scale) zoomAt(e.clientX, e.clientY, next);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  });

  function onPointerDown(e: React.PointerEvent) {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (pointers.current.size === 1) {
      g.mode = 'pan';
      g.startPt = { x: e.clientX, y: e.clientY };
      g.startPan = pos;
      g.moved = 0;
    } else if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      g.mode = 'pinch';
      g.startDist = Math.hypot(a.x - b.x, a.y - b.y);
      g.startScale = scale;
      g.startPan = pos;
    }
  }

  function onPointerMove(e: React.PointerEvent) {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (g.mode === 'pinch' && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (g.startDist > 0) {
        const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, g.startScale * (dist / g.startDist)));
        setPos(clampPos({ x: g.startPan.x * (next / g.startScale), y: g.startPan.y * (next / g.startScale) }, next));
        setScale(next);
      }
    } else if (g.mode === 'pan' && pointers.current.size === 1) {
      const dx = e.clientX - g.startPt.x;
      const dy = e.clientY - g.startPt.y;
      g.moved = Math.max(g.moved, Math.hypot(dx, dy));
      setPos(clampPos({ x: g.startPan.x + dx, y: g.startPan.y + dy }, scale));
    }
  }

  function onPointerUp(e: React.PointerEvent) {
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (pointers.current.size === 0) {
      // A quick, still press counts as a tap — two in a row toggle the zoom.
      const now = Date.now();
      if (g.mode === 'pan' && g.moved < 8 && now - g.lastTap < 320) {
        if (scale > 1) resetZoom();
        else zoomAt(e.clientX, e.clientY, 2.5);
        g.lastTap = 0;
      } else if (g.mode === 'pan' && g.moved < 8) {
        g.lastTap = now;
      }
      g.mode = 'none';
    } else if (pointers.current.size === 1) {
      // Pinch ended with one finger still down — re-anchor panning.
      const [only] = [...pointers.current.values()];
      g.mode = 'pan';
      g.startPt = { x: only.x, y: only.y };
      g.startPan = pos;
      g.moved = 0;
    }
  }

  return (
    <div
      className={`zoom-viewer ${scale > 1 ? 'zoomed' : ''}`}
      ref={rootRef}
      role="dialog"
      aria-label={`Zoomed view of ${image.name}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={(e) => (scale > 1 ? resetZoom() : zoomAt(e.clientX, e.clientY, 2.5))}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="zoom-viewer-stage">
        <div
          className="zoom-viewer-wrap"
          ref={wrapRef}
          style={{ transform: `translate(${pos.x}px, ${pos.y}px) scale(${scale})` }}
        >
          <img src={image.url} alt={image.name} draggable={false} />
        </div>
      </div>
      <div className="zoom-viewer-bar">
        <span className="zoom-viewer-name">
          {image.name}
          {image.token ? (
            <>
              {' · '}
              <code>@{image.token}</code>
            </>
          ) : null}
        </span>
        <span className="zoom-viewer-hint">
          {scale > 1 ? 'drag to pan · double-click or double-tap to reset' : 'scroll or pinch to zoom · double-click to zoom in'}
        </span>
      </div>
      <button className="zoom-viewer-close" onClick={onClose} aria-label="Close zoomed view" title="Close (Esc)">
        ✕
      </button>
    </div>
  );
}