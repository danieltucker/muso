const THUMB_EXT = ['.png', '.jpg', '.jpeg', '.webp', '.gif'];

/**
 * Map a served image URL to its on-demand thumbnail endpoint so small views
 * (grids, lists, menus) never pull full-size bytes. Data URLs, SVGs and
 * anything unknown pass through unchanged — full size stays correct for the
 * lightbox, stage hero, zoom viewer and downloads.
 */
export function thumbUrl(url: string, kind: 'generated' | 'references'): string {
  const prefix = kind === 'generated' ? '/generated/' : '/references/';
  if (!url.startsWith(prefix)) return url;
  const file = decodeURIComponent(url.slice(prefix.length));
  const dot = file.lastIndexOf('.');
  const ext = dot === -1 ? '' : file.slice(dot).toLowerCase();
  if (!THUMB_EXT.includes(ext)) return url;
  return `/api/thumb/${kind}/${encodeURIComponent(file)}`;
}
