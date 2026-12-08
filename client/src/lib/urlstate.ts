/**
 * The URL hash carries the whole view state: `#<tab>?<params>`.
 * Refreshing, sharing a link, or using back/forward then reproduces exactly
 * what the user was seeing — tab, library filters, sort, view and the open image.
 */

/** Parse the query part of the current hash into params. */
export function hashParams(): URLSearchParams {
  const query = window.location.hash.split('?')[1] || '';
  return new URLSearchParams(query);
}

/** The tab segment of the hash ('' → 'prompt'). */
export function hashTab(): string {
  return window.location.hash.replace(/^#/, '').split('?')[0] || 'prompt';
}

/** Rewrite the hash as `#<tab>?<params>`; empty tab + no params → clean path. */
export function writeHash(tab: string, params: URLSearchParams): void {
  const query = params.toString();
  const next = tab ? `#${tab}${query ? `?${query}` : ''}` : '';
  if (window.location.hash === next) return;
  const target = next === '' ? `${window.location.pathname}${window.location.search}` : next;
  window.history.replaceState(null, '', target);
}
