// SEO helpers. The app itself is a client-rendered SPA, which is nearly
// invisible to search crawlers — so the crawlable surface lives here:
// per-image /wallpaper/<id> pages (real HTML with titles, descriptions,
// Open Graph tags and JSON-LD), a sitemap, and injected canonical/OG tags
// on the SPA shell. Everything is server-rendered on demand from the store.

const escapeHtml = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/**
 * Origin for absolute URLs (canonical, OG, sitemap). PUBLIC_URL wins when
 * set (the deployment's real address — correct behind proxies and the only
 * safe choice when the Host header can't be trusted); otherwise derived from
 * the request (respects trust proxy).
 */
export function originOf(req) {
  const pub = (process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
  if (pub) return pub;
  const proto = req.protocol || 'http';
  const host = req.get('host') || `localhost:${process.env.PORT || 5180}`;
  return `${proto}://${host}`;
}

/** A page is indexable when it is public, not flagged, and has an image. */
export function isIndexable(entry) {
  return Boolean(entry && !entry.private && !entry.nsfw && entry.images?.[0]?.file);
}

function entryTitle(entry) {
  const base = entry.description?.trim() || String(entry.prompt || '').replace(/\s+/g, ' ').trim().slice(0, 90) || 'AI-generated wallpaper';
  return base.length > 120 ? `${base.slice(0, 117)}…` : base;
}

function entryDescription(entry) {
  const base =
    entry.description?.trim() ||
    String(entry.prompt || '').replace(/\s+/g, ' ').trim().slice(0, 150) ||
    'An AI-generated wallpaper';
  const dims = entry.images?.[0];
  const res = dims?.width && dims?.height ? ` ${dims.width}×${dims.height}` : '';
  return `${base} — free AI-generated wallpaper${res}, generated with Musō and available in full resolution.`;
}

/**
 * Full HTML for a /wallpaper/<id> page. Crawlers get a real document: title,
 * meta description, canonical, Open Graph + Twitter cards, JSON-LD, and an
 * actual <img> + download link. Private or NSFW entries still render (direct
 * links keep working) but the caller marks them noindex.
 */
export function wallpaperPageHtml(entry, origin, { noindex = false } = {}) {
  const first = entry.images[0];
  const fileUrl = `${origin}/generated/${encodeURIComponent(first.file)}`;
  // Same mapping the client uses: /generated/x.png → /api/thumb/generated/x.png
  const thumbUrl = `${origin}/api/thumb/generated/${encodeURIComponent(first.file)}`;
  const pageUrl = `${origin}/wallpaper/${encodeURIComponent(entry.id)}`;
  const title = `${entryTitle(entry)} — AI wallpaper | Musō 夢想`;
  const description = entryDescription(entry);
  const tags = (entry.tags || []).slice(0, 8);
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'ImageObject',
    name: entryTitle(entry),
    description,
    contentUrl: fileUrl,
    thumbnailUrl: thumbUrl,
    encodingFormat: first.mime || 'image/png',
    creator: { '@type': 'Organization', name: 'Musō 夢想' },
    dateCreated: entry.createdAt,
    ...(tags.length ? { keywords: tags.join(', ') } : {}),
  };

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta name="theme-color" content="#0b0c0f" />
${noindex ? '<meta name="robots" content="noindex, nofollow" />\n' : '<meta name="robots" content="index, follow" />\n'}<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}" />
<link rel="canonical" href="${escapeHtml(pageUrl)}" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="Musō 夢想" />
<meta property="og:title" content="${escapeHtml(entryTitle(entry))}" />
<meta property="og:description" content="${escapeHtml(description)}" />
<meta property="og:url" content="${escapeHtml(pageUrl)}" />
<meta property="og:image" content="${escapeHtml(fileUrl)}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${escapeHtml(entryTitle(entry))}" />
<meta name="twitter:image" content="${escapeHtml(fileUrl)}" />
<link rel="icon" type="image/svg+xml" href="/icon.svg" />
<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; background: #0b0c0f; color: #e8e6e3; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; display: flex; flex-direction: column; align-items: center; min-height: 100vh; }
  header { width: 100%; max-width: 900px; padding: 14px 16px; display: flex; align-items: center; gap: 10px; }
  header a { color: inherit; text-decoration: none; }
  .mark { font-family: 'Hiragino Mincho ProN', 'Yu Mincho', serif; color: #d4a44c; font-size: 22px; }
  .name { font-weight: 700; }
  main { width: 100%; max-width: 900px; padding: 0 16px 40px; display: flex; flex-direction: column; gap: 14px; }
  img.hero { width: 100%; height: auto; border-radius: 12px; }
  h1 { font-size: 18px; margin: 0; font-weight: 600; }
  p.desc { margin: 0; color: #b9b4ad; line-height: 1.5; }
  .tags { display: flex; flex-wrap: wrap; gap: 6px; }
  .tag { font-size: 12px; color: #b9b4ad; border: 1px solid #2c2e33; border-radius: 999px; padding: 3px 10px; }
  .actions { display: flex; gap: 10px; flex-wrap: wrap; }
  a.btn { display: inline-block; padding: 10px 18px; border-radius: 10px; text-decoration: none; font-size: 14px; }
  a.primary { background: #d4a44c; color: #14120c; font-weight: 600; }
  a.ghost { border: 1px solid #2c2e33; color: #e8e6e3; }
  .meta { color: #6f6b64; font-size: 12px; }
</style>
</head>
<body>
<header>
  <a href="/" aria-label="Musō home"><span class="mark">夢</span> <span class="name">Musō</span></a>
</header>
<main>
  <a href="${escapeHtml(fileUrl)}" download><img class="hero" src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(title)}" /></a>
  <h1>${escapeHtml(entryTitle(entry))}</h1>
  <p class="desc">${escapeHtml(description)}</p>
  ${tags.length ? `<div class="tags">${tags.map((t) => `<span class="tag">#${escapeHtml(t)}</span>`).join('')}</div>` : ''}
  <div class="actions">
    <a class="btn primary" href="${escapeHtml(fileUrl)}" download>⤓ Download wallpaper</a>
    <a class="btn ghost" href="/#images?img=${encodeURIComponent(entry.id)}">Browse the library</a>
  </div>
  <p class="meta">AI-generated with Musō 夢想 · Nano Banana${entry.model ? ` (${escapeHtml(entry.model)})` : ''}${
    first.width && first.height ? ` · ${first.width}×${first.height}` : ''
  }</p>
</main>
</body>
</html>
`;
}

/** sitemap.xml body: the home page plus every indexable wallpaper page. */
export function sitemapXml(entries, origin) {
  const urls = [`  <url><loc>${escapeHtml(origin)}/</loc><changefreq>daily</changefreq></url>`];
  for (const e of entries) {
    if (!isIndexable(e)) continue;
    urls.push(
      `  <url><loc>${escapeHtml(origin)}/wallpaper/${encodeURIComponent(e.id)}</loc>` +
        `<lastmod>${escapeHtml((e.createdAt || '').slice(0, 10))}</lastmod>` +
        `<image:image><image:loc>${escapeHtml(`${origin}/generated/${encodeURIComponent(e.images[0].file)}`)}</image:loc>` +
        `<image:title>${escapeHtml(entryTitle(e))}</image:title></image:image></url>`
    );
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${urls.join('\n')}\n</urlset>\n`;
}

/**
 * Inject absolute canonical/OG tags into the built SPA shell. og:image and
 * the canonical need absolute URLs, which only the request knows — so the
 * shell's static tags stay relative and this fills in per response.
 */
export function injectHomeMeta(html, origin, ogImageUrl) {
  const tags = [
    `<link rel="canonical" href="${escapeHtml(origin)}/" />`,
    `<meta property="og:url" content="${escapeHtml(origin)}/" />`,
    ogImageUrl ? `<meta property="og:image" content="${escapeHtml(ogImageUrl)}" />` : '',
    `<meta name="twitter:image" content="${escapeHtml(ogImageUrl || `${origin}/icon.svg`)}" />`,
  ]
    .filter(Boolean)
    .join('\n');
  return html.replace('</head>', `${tags}\n</head>`);
}
