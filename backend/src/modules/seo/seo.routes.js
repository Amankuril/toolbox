import fs from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import { env } from '#config/env.js';
import { logger } from '#config/logger.js';
import { z } from 'zod';
import { rateLimit } from '#core/middlewares/rateLimit.js';
import { validate } from '#core/middlewares/validate.js';
import { paginationQuery } from '#core/utils/pagination.js';
import { ok } from '#core/utils/response.js';
import { objectId } from '#core/validation/common.js';
import { settingsService } from '#services/settings/settings.service.js';
import { seoAudit, PRODUCT_CHECKS } from './seo.audit.js';
import { absoluteUrl, seoService } from './seo.service.js';

const escapeHtml = (s) =>
  String(s ?? '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[c]);
// JSON inside <script>: "</script>" in a product name must not end the tag.
const jsonForScript = (value) => JSON.stringify(value).replace(/</g, '\\u003c');
const link = (l) => `<a href="${escapeHtml(l.path)}">${escapeHtml(l.name)}</a>`;

/** The built index.html, re-read whenever a frontend deploy replaces it. */
let template = null;
async function loadTemplate() {
  const file = path.join(env.FRONTEND_DIST_DIR, 'index.html');
  const { mtimeMs } = await fs.stat(file);
  if (template?.mtimeMs !== mtimeMs) template = { mtimeMs, html: await fs.readFile(file, 'utf8') };
  return template.html;
}

/** Plain, semantic markup of the page's main content. React replaces it as soon as the app starts. */
function renderContent(c) {
  if (!c) return '';
  const parts = ['<main class="ssr-shell">'];
  if (c.breadcrumbs?.length) {
    parts.push(`<nav aria-label="Breadcrumb"><a href="/">Home</a>${c.breadcrumbs.map((b) => ` › ${link(b)}`).join('')}</nav>`);
  }
  parts.push(`<h1>${escapeHtml(c.heading)}</h1>`);
  if (c.image) parts.push(`<img src="${escapeHtml(c.image.src)}" alt="${escapeHtml(c.image.alt)}" width="440">`);
  if (c.facts?.length) parts.push(`<ul>${c.facts.map((f) => `<li>${escapeHtml(f)}</li>`).join('')}</ul>`);
  if (c.intro) parts.push(`<p>${escapeHtml(c.intro)}</p>`);
  // Pre-rendered and escaped by seo/richtext.html.js (blog articles).
  if (c.html) parts.push(`<article>${c.html}</article>`);
  if (c.body)
    parts.push(
      `<section><h2>Description</h2>${c.body
        .split(/\n{2,}/)
        .map((p) => `<p>${escapeHtml(p)}</p>`)
        .join('')}</section>`,
    );
  if (c.specs?.length) {
    parts.push(
      `<section><h2>Specifications</h2><table>${c.specs.map((s) => `<tr><th>${escapeHtml(s.label)}</th><td>${escapeHtml(s.value)}</td></tr>`).join('')}</table></section>`,
    );
  }
  for (const section of c.sections ?? []) {
    if (!section.links.length) continue;
    parts.push(
      `<section><h2>${escapeHtml(section.heading)}</h2><ul>${section.links.map((l) => `<li>${link(l)}</li>`).join('')}</ul></section>`,
    );
  }
  parts.push('</main>');
  return parts.join('');
}

/** Head tags for one page. Each is marked data-ssr so the app can drop them once it manages the head itself. */
function renderHead(page) {
  const tags = [`<title data-ssr>${escapeHtml(page.title)}</title>`];
  const meta = (attr, key, value) => value && tags.push(`<meta data-ssr ${attr}="${key}" content="${escapeHtml(value)}">`);

  if (page.status === 404) {
    meta('name', 'robots', 'noindex');
    return tags.join('\n    ');
  }
  const url = absoluteUrl(page.path);
  meta('name', 'description', page.description);
  meta('name', 'keywords', page.keywords);
  tags.push(`<link data-ssr rel="canonical" href="${escapeHtml(url)}">`);
  meta('property', 'og:type', page.ogType ?? 'website');
  meta('property', 'og:site_name', page.siteName);
  meta('property', 'og:title', page.ogTitle ?? page.title);
  meta('property', 'og:description', page.ogDescription ?? page.description);
  meta('property', 'og:url', url);
  meta('property', 'og:locale', 'en_IN');
  meta('property', 'og:image', page.image);
  meta('property', 'og:image:alt', page.imageAlt);
  meta('property', 'article:published_time', page.article?.publishedTime && new Date(page.article.publishedTime).toISOString());
  meta('property', 'article:modified_time', page.article?.modifiedTime && new Date(page.article.modifiedTime).toISOString());
  meta('property', 'article:section', page.article?.section);
  for (const tag of page.article?.tags ?? []) meta('property', 'article:tag', tag);
  meta('property', 'product:price:amount', page.price?.amount);
  meta('property', 'product:price:currency', page.price?.currency);
  meta('name', 'twitter:card', page.image ? 'summary_large_image' : 'summary');
  meta('name', 'twitter:title', page.ogTitle ?? page.title);
  meta('name', 'twitter:description', page.ogDescription ?? page.description);
  meta('name', 'twitter:image', page.image);
  for (const data of page.jsonLd ?? []) tags.push(`<script data-ssr type="application/ld+json">${jsonForScript(data)}</script>`);
  return tags.join('\n    ');
}

const ICON_TYPES = { svg: 'image/svg+xml', png: 'image/png', ico: 'image/x-icon', webp: 'image/webp', gif: 'image/gif', jpg: 'image/jpeg', jpeg: 'image/jpeg' };

/** The storefront's tab icon from Admin → Settings → Branding, so search results show it too. */
function faviconTag(favicon) {
  if (!favicon?.url) return null;
  const ext = favicon.url.split('?')[0].split('.').pop().toLowerCase();
  const type = ICON_TYPES[ext] ? ` type="${ICON_TYPES[ext]}"` : '';
  return `<link id="app-favicon" rel="icon"${type} href="${escapeHtml(favicon.url)}" />`;
}

/** Search Console / Bing Webmaster ownership tags, on every crawlable page. */
function verificationTags(v) {
  return [
    v?.google && `<meta data-ssr name="google-site-verification" content="${escapeHtml(v.google)}">`,
    v?.bing && `<meta data-ssr name="msvalidate.01" content="${escapeHtml(v.bing)}">`,
  ]
    .filter(Boolean)
    .join('\n    ');
}

/**
 * The crawler copy stays in the document but out of sight, so visitors don't see a flash of unstyled text
 * before the app replaces it. Without JavaScript it is shown, since then it is the whole page.
 */
const SHELL_STYLE =
  '<style data-ssr>.ssr-shell{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}</style>\n    ' +
  '<noscript><style>.ssr-shell{position:static;width:auto;height:auto;overflow:visible;clip:auto;white-space:normal;max-width:80rem;margin:0 auto;padding:1.5rem 1rem}</style></noscript>';

function renderPage(html, page, favicon, verification) {
  const icon = faviconTag(favicon);
  const verify = page.status === 404 ? '' : verificationTags(verification);
  return html
    .replace(/<link\s+id="app-favicon"[^>]*>/i, (tag) => icon ?? tag)
    .replace(/<title>[\s\S]*?<\/title>/i, '')
    .replace(/<meta\s+name="description"[^>]*>/i, '')
    .replace('</head>', `  ${renderHead(page)}${verify ? `\n    ${verify}` : ''}\n    ${SHELL_STYLE}\n  </head>`)
    .replace(/<div id="root"><\/div>/, `<div id="root">${renderContent(page.content)}</div>`);
}

const page = (load) => async (req, res, next) => {
  let html;
  try {
    html = await loadTemplate();
  } catch (err) {
    // No build to fill in: nginx falls back to serving the static index.html itself.
    logger.error({ err, dir: env.FRONTEND_DIST_DIR }, 'Storefront index.html not found for SEO rendering');
    return res.status(503).type('text/plain').send('Storefront build not found');
  }
  try {
    const [data, branding, seo] = await Promise.all([load(req.params), settingsService.get('branding'), settingsService.get('seo')]);
    // Same rule as nginx's index.html: always revalidate so a deploy reaches users immediately.
    res
      .status(data.status ?? 200)
      .set('Cache-Control', 'no-cache')
      .type('html')
      .send(renderPage(html, data, branding.modules.user.favicon, seo.verification));
  } catch (err) {
    next(err);
  }
};

/**
 * Crawlable storefront pages. nginx sends these paths here (deploy/nginx/toolbox.conf) so search engines and
 * link previews get real titles, descriptions, structured data and content instead of an empty app shell.
 */
export const seoRoutes = Router()
  .get('/robots.txt', (_req, res) => res.set('Cache-Control', 'public, max-age=3600').type('text/plain').send(seoService.robots()))
  .get('/sitemap.xml', async (_req, res) =>
    res
      .set('Cache-Control', 'public, max-age=1800')
      .type('application/xml')
      .send(await seoService.sitemap()),
  )
  .get(
    '/',
    page(() => seoService.home()),
  )
  .get(
    '/p/:slug',
    page(({ slug }) => seoService.product(slug.toLowerCase())),
  )
  .get(
    '/c/:slug',
    page(({ slug }) => seoService.category(slug.toLowerCase())),
  )
  .get(
    '/store/:slug',
    page(({ slug }) => seoService.store(slug.toLowerCase())),
  )
  .get(
    '/pages/:slug',
    page(({ slug }) => seoService.page(slug.toLowerCase())),
  )
  .get(
    '/blog',
    page(() => seoService.blogIndex()),
  )
  .get(
    '/blog/:slug',
    page(({ slug }) => seoService.blogPost(slug.toLowerCase())),
  )
  .get(
    '/reviews',
    page(() => seoService.reviews()),
  );

const auditQuery = z.object({
  ...paginationQuery,
  issue: z.enum(Object.keys(PRODUCT_CHECKS)).optional(),
  q: z.string().trim().max(80).optional(),
  vendor: objectId.optional(),
});

const text = (max) => z.string().max(max).optional();
/** A product form's current values, as far as the SEO checks look at them. */
const previewBody = z.object({
  productId: objectId.optional(),
  name: text(200),
  brand: text(120),
  modelNumber: text(120),
  shortDescription: text(1000),
  description: text(50_000),
  category: objectId.nullable().optional(),
  images: z.array(z.object({ alt: z.string().max(300).optional() })).max(30).optional(),
  specifications: z.array(z.object({ label: z.string().max(200), value: z.string().max(500) })).max(100).optional(),
  tags: z.array(z.string().max(80)).max(50).optional(),
  searchKeywords: z.array(z.string().max(80)).max(50).optional(),
  pricing: z.object({ price: z.number().int().min(0).optional() }).optional(),
  seo: z.object({ title: text(200), description: text(400) }).optional(),
});
const previewLimit = rateLimit({ keyPrefix: 'seo-preview', points: 120, duration: 60 });

/** Mounted at /vendor/seo-audit, /admin/store/seo-audit (`scope` = the seller) and /admin/seo-audit (every product, plus site checks). */
export function seoAuditRoutes({ scope, site = false }) {
  const router = Router()
    .get('/', validate({ query: auditQuery }), async (req, res) => {
      const { items, meta } = await seoAudit.products({ ...req.query, ...scope(req) });
      ok(res, items, meta);
    })
    // The product form asks as the seller types; nothing is saved.
    .post('/preview', previewLimit, validate({ body: previewBody }), async (req, res) => {
      const { productId, ...draft } = req.body;
      ok(res, await seoAudit.preview(draft, { excludeId: productId }));
    });
  if (site) router.get('/site', async (_req, res) => ok(res, await seoAudit.site()));
  return router;
}
