const THUMB_EXT = ['.png', '.jpg', '.jpeg', '.webp', '.gif'];

/** Preview ladder tiers (server-generated, immutable):
 *  tiny 160px blur-up backdrop · medium 512px default preview · large 1280px big grids. */
export type ThumbTier = 'tiny' | 'medium' | 'large';

/**
 * Map a served image URL to its on-demand thumbnail endpoint so small views
 * (grids, lists, menus) never pull full-size bytes. Data URLs, SVGs and
 * anything unknown pass through unchanged — full size stays correct for the
 * lightbox, stage hero, zoom viewer and downloads.
 */
export function thumbUrl(url: string, kind: 'generated' | 'references', tier: ThumbTier = 'medium'): string {
  const prefix = kind === 'generated' ? '/generated/' : '/references/';
  if (!url.startsWith(prefix)) return url;
  const file = decodeURIComponent(url.slice(prefix.length));
  const dot = file.lastIndexOf('.');
  const ext = dot === -1 ? '' : file.slice(dot).toLowerCase();
  if (!THUMB_EXT.includes(ext)) return url;
  // medium keeps the flat layout (oldest URLs and cached files stay valid);
  // tiny/large live in their own subfolder.
  const base = tier === 'medium' ? `/api/thumb/${kind}/` : `/api/thumb/${tier}/${kind}/`;
  return `${base}${encodeURIComponent(file)}`;
}
