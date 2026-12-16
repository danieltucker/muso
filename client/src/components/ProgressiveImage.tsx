import { useState, type CSSProperties } from 'react';
import { thumbUrl, type ThumbTier } from '../lib/thumb';

interface Props {
  /** Served image URL (/generated/… or /references/…). */
  url: string;
  kind: 'generated' | 'references';
  alt: string;
  /** Which preview tier the <img> itself loads (tiny paints behind it either way). */
  tier?: ThumbTier;
  className?: string;
  onClick?: () => void;
}

/**
 * Blur-up gallery image: the tiny tier (a few KB) paints instantly as a
 * blurred backdrop, then the real preview fades in over it — the library
 * feels instant on slow links without ever showing a soft stretched image.
 * Handles already-cached images (onLoad can miss when the node mounts with
 * a complete image).
 */
export default function ProgressiveImage({ url, kind, alt, tier = 'medium', className, onClick }: Props) {
  const [loaded, setLoaded] = useState(false);
  const tiny = thumbUrl(url, kind, 'tiny');
  // Pass-through URLs (data:, svg) have no tiny tier — no backdrop, no fade.
  const hasLqip = tiny !== url;
  return (
    <div
      className={`prog-img ${loaded ? 'loaded' : ''} ${className ?? ''}`}
      style={hasLqip ? ({ '--lqip': `url("${tiny}")` } as CSSProperties) : undefined}
      onClick={onClick}
    >
      <img
        ref={(el) => {
          if (el?.complete && el.naturalWidth > 0) setLoaded(true);
        }}
        src={thumbUrl(url, kind, tier)}
        alt={alt}
        loading="lazy"
        decoding="async"
        onLoad={() => setLoaded(true)}
        onError={() => setLoaded(true)}
      />
    </div>
  );
}
