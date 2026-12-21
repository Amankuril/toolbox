import { env } from '#config/env.js';
import { cached } from '#core/cache/cached.js';
import { articleText, blogService } from '#modules/blog/blog.service.js';
import { Category } from '#modules/categories/category.model.js';
import { isInStock } from '#modules/products/inventory.js';
import { Product } from '#modules/products/product.model.js';
import { VISIBLE } from '#modules/products/product.service.js';
import { pageService } from '#modules/pages/page.service.js';
import { storeReviewService } from '#modules/reviews/storeReview.service.js';
import { Vendor } from '#modules/vendors/vendor.model.js';
import { settingsService } from '#services/settings/settings.service.js';
import { blocksHtml } from './richtext.html.js';
import { fillTemplate } from './templates.js';

/** Storefront paths crawlers should skip: private, per-visitor or endlessly varied by query string. */
const PRIVATE_PATHS = [
  '/admin',
  '/vendor',
  '/account',
  '/checkout',
  '/cart',
  '/wishlist',
  '/compare',
  '/login',
  '/onboarding',
  '/search',
  '/pay',
  '/payment/',
  '/api/',
];
const LISTING_LINKS = 48;
const SITEMAP_MAX_URLS = 50_000;

export const absoluteUrl = (pathOrUrl) => (/^https?:\/\//i.test(pathOrUrl) ? pathOrUrl : `${env.PUBLIC_APP_URL}${pathOrUrl}`);

/** One line of plain text, cut at a word boundary: what search results show under the title. */
export function snippet(text, max = 160) {
  const clean = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  return `${cut.slice(0, cut.lastIndexOf(' ') > max * 0.6 ? cut.lastIndexOf(' ') : cut.length)}…`;
}

const rupees = (paise) => (paise / 100).toFixed(2);
const inr = (paise) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const CONDITION = { new: 'NewCondition', refurbished: 'RefurbishedCondition', used: 'UsedCondition' };

function breadcrumbList(items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, i) => ({ '@type': 'ListItem', position: i + 1, name: item.name, item: absoluteUrl(item.path) })),
  };
}

// The built-in ToolsHub logo (frontend/public): the wordmark, and the same on a 1200×630 card for link previews.
const DEFAULT_LOGO = '/toolshub-logo.png';
const DEFAULT_SHARE_IMAGE = '/toolshub-og.png';
const RETIRED_LOGOS = new Set(['/toolboxlogo.jpeg']);

/** Site name, logo for structured data, and the image shared links fall back to when a page has none of its own. */
async function branding() {
  const { siteName, modules, supportPhone, supportEmail, tagline } = await settingsService.get('branding');
  const uploaded = modules.user.logo?.url && !RETIRED_LOGOS.has(modules.user.logo.url) ? absoluteUrl(modules.user.logo.url) : null;
  return {
    siteName,
    tagline,
    supportPhone,
    supportEmail,
    logo: uploaded ?? absoluteUrl(DEFAULT_LOGO),
    shareImage: uploaded ?? absoluteUrl(DEFAULT_SHARE_IMAGE),
  };
}

/**
 * Other ways people write the name, so a search for any of them finds the site: the admin's list, then the
 * site name with its words spaced and with/without a plural "s" ("ToolsHub" → "Tools Hub", "ToolsHubs",
 * "Tools Hubs"), then the domain's name if it spells the site name. Case-insensitive duplicates of the name itself are left out.
 */
export function nameVariants(siteName, extra = '') {
  const words = siteName.replace(/([a-z])([A-Z])/g, '$1 $2').split(/\s+/).filter(Boolean);
  const last = words.at(-1) ?? '';
  const stem = [...words.slice(0, -1), last.replace(/s$/i, '')];
  const plural = [...words.slice(0, -1), /s$/i.test(last) ? last : `${last}s`];
  const host = new URL(env.PUBLIC_APP_URL).hostname.replace(/^www\./, '').split('.')[0];
  const candidates = [
    ...extra.split(',').map((v) => v.trim()),
    stem.join(' '),
    stem.join(''),
    plural.join(' '),
    plural.join(''),
    // The domain's name, when it is a spelling of the site name (toolshubs.in for "ToolsHub").
    host.toLowerCase().startsWith(stem.join('').toLowerCase()) ? host.charAt(0).toUpperCase() + host.slice(1) : '',
  ];
  const seen = new Set([siteName.toLowerCase()]);
  const out = [];
  for (const v of candidates) {
    if (v.length < 3 || seen.has(v.toLowerCase())) continue;
    seen.add(v.toLowerCase());
    out.push(v);
  }
  return out.slice(0, 10);
}

/** The Organization behind the site, as search engines like to see it. */
async function organization() {
  const b = await branding();
  const { organization: org } = await settingsService.get('seo');
  const alternateName = nameVariants(b.siteName, org.alternateNames);
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': absoluteUrl('/#organization'),
    name: b.siteName,
    ...(alternateName.length ? { alternateName } : {}),
    url: absoluteUrl('/'),
    logo: b.logo,
    ...(b.tagline ? { slogan: b.tagline } : {}),
    ...(org.sameAs?.length ? { sameAs: org.sameAs } : {}),
    ...(b.supportPhone || b.supportEmail
      ? {
          contactPoint: {
            '@type': 'ContactPoint',
            contactType: 'customer support',
            areaServed: 'IN',
            availableLanguage: ['en', 'hi'],
            ...(b.supportPhone ? { telephone: b.supportPhone.startsWith('+') ? b.supportPhone : `+91${b.supportPhone.replace(/\D/g, '').slice(-10)}` } : {}),
            ...(b.supportEmail ? { email: b.supportEmail } : {}),
          },
        }
      : {}),
  };
}

/** Breadcrumb trail for a category path, or null when any category on it is hidden. */
async function trail(ids) {
  const cats = await Category.find({ _id: { $in: ids } })
    .select('name slug level status')
    .lean();
  if (cats.length !== ids.length || cats.some((c) => c.status !== 'active')) return null;
  return cats.sort((a, b) => a.level - b.level).map((c) => ({ name: c.name, path: `/c/${c.slug}` }));
}

const productLinks = (products) => products.map((p) => ({ name: p.name, path: `/p/${p.slug}`, price: p.pricing.price }));

/**
 * What a crawler needs for one storefront URL: title, description, canonical URL, social image,
 * structured data, and a plain HTML version of the page's main content.
 * Returns `{ status: 404 }` (plus a title) for anything that isn't public.
 */
export const seoService = {
  async home() {
    const { siteName, shareImage } = await branding();
    const [categories, featured, posts, org] = await Promise.all([
      Category.find({ status: 'active', level: 0 }).sort({ sortOrder: 1, name: 1 }).select('name slug').lean(),
      Product.find({ ...VISIBLE })
        .sort({ isFeatured: -1, publishedAt: -1 })
        .limit(LISTING_LINKS)
        .select('name slug pricing')
        .lean(),
      blogService.latest(6),
      organization(),
    ]);
    const { home } = await settingsService.get('seo');
    const description = fillTemplate(home.description, { site: siteName });
    return {
      siteName,
      // Same as the home page's own title (frontend HomePage.jsx).
      title: fillTemplate(home.title, { site: siteName }) || siteName,
      description: snippet(description),
      keywords: home.keywords || undefined,
      ogTitle: home.ogTitle || undefined,
      ogDescription: home.ogDescription || undefined,
      path: '/',
      image: home.ogImage?.url ? absoluteUrl(home.ogImage.url) : shareImage,
      jsonLd: [
        org,
        {
          '@context': 'https://schema.org',
          '@type': 'WebSite',
          '@id': absoluteUrl('/#website'),
          name: siteName,
          ...(org.alternateName ? { alternateName: org.alternateName } : {}),
          url: absoluteUrl('/'),
          publisher: { '@id': absoluteUrl('/#organization') },
          potentialAction: {
            '@type': 'SearchAction',
            target: { '@type': 'EntryPoint', urlTemplate: absoluteUrl('/search?q={search_term_string}') },
            'query-input': 'required name=search_term_string',
          },
        },
      ],
      content: {
        heading: siteName,
        intro: description,
        sections: [
          { heading: 'Shop by department', links: categories.map((c) => ({ name: c.name, path: `/c/${c.slug}` })) },
          { heading: 'Popular products', links: productLinks(featured) },
          { heading: 'From the blog', links: posts.map((p) => ({ name: p.title, path: `/blog/${p.slug}` })) },
        ],
      },
    };
  },

  /** /blog: the article index. */
  async blogIndex() {
    const { siteName, shareImage } = await branding();
    const { blog } = await settingsService.get('seo');
    const [{ items }, categories] = await Promise.all([blogService.publicList({ page: 1, limit: 30 }), blogService.categories()]);
    const title = fillTemplate(blog.title, { site: siteName });
    const description = snippet(fillTemplate(blog.description, { site: siteName }));
    return {
      siteName,
      title,
      description,
      path: '/blog',
      image: items[0]?.cover?.url ? absoluteUrl(items[0].cover.url) : shareImage,
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'Blog',
          name: `${siteName} blog`,
          url: absoluteUrl('/blog'),
          description,
          publisher: { '@id': absoluteUrl('/#organization') },
          blogPost: items.slice(0, 10).map((p) => ({
            '@type': 'BlogPosting',
            headline: p.title,
            url: absoluteUrl(`/blog/${p.slug}`),
            datePublished: p.publishedAt,
            ...(p.cover?.url ? { image: absoluteUrl(p.cover.url) } : {}),
          })),
        },
        breadcrumbList([
          { name: 'Home', path: '/' },
          { name: 'Blog', path: '/blog' },
        ]),
      ],
      content: {
        heading: `${siteName} blog`,
        intro: description,
        sections: [
          { heading: 'Latest articles', links: items.map((p) => ({ name: p.title, path: `/blog/${p.slug}` })) },
          ...(categories.length ? [{ heading: 'Topics', links: categories.map((c) => ({ name: c.name, path: `/blog?category=${c.slug}` })) }] : []),
        ],
      },
    };
  },

  /** /blog/:slug: one article. */
  async blogPost(slug) {
    const { siteName, shareImage, logo } = await branding();
    let post;
    try {
      post = await blogService.publicGet(slug, { countView: false });
    } catch {
      return { status: 404, title: `Article not found | ${siteName}` };
    }
    const text = articleText(post);
    const description = snippet(post.seo.description || post.excerpt || text);
    const image = post.cover?.url ? absoluteUrl(post.cover.url) : shareImage;
    const url = absoluteUrl(`/blog/${post.slug}`);
    return {
      siteName,
      title: `${post.seo.title || post.title} | ${siteName}`,
      description,
      keywords: post.tags.join(', ') || undefined,
      path: `/blog/${post.slug}`,
      ogType: 'article',
      ogTitle: post.title,
      image,
      imageAlt: post.cover?.alt,
      article: { publishedTime: post.publishedAt, modifiedTime: post.updatedAt, section: post.category, tags: post.tags },
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'BlogPosting',
          headline: post.title.slice(0, 110),
          description,
          image: [image],
          datePublished: post.publishedAt,
          dateModified: post.updatedAt,
          mainEntityOfPage: { '@type': 'WebPage', '@id': url },
          url,
          wordCount: text.split(/\s+/).filter(Boolean).length,
          ...(post.category ? { articleSection: post.category } : {}),
          ...(post.tags.length ? { keywords: post.tags.join(', ') } : {}),
          author: post.authorName ? { '@type': 'Person', name: post.authorName } : { '@type': 'Organization', name: siteName, url: absoluteUrl('/') },
          publisher: { '@type': 'Organization', name: siteName, logo: { '@type': 'ImageObject', url: logo } },
        },
        breadcrumbList([
          { name: 'Home', path: '/' },
          { name: 'Blog', path: '/blog' },
          { name: post.title, path: `/blog/${post.slug}` },
        ]),
      ],
      content: {
        breadcrumbs: [{ name: 'Blog', path: '/blog' }],
        heading: post.title,
        image: post.cover?.url ? { src: absoluteUrl(post.cover.url), alt: post.cover.alt ?? post.title } : null,
        intro: post.excerpt,
        html: blocksHtml(post.blocks, { absolute: absoluteUrl }),
        sections: [
          { heading: 'Products in this article', links: productLinks(post.products) },
          { heading: 'Keep reading', links: post.related.map((p) => ({ name: p.title, path: `/blog/${p.slug}` })) },
        ],
      },
    };
  },

  /** /reviews: what customers say, with the overall rating. */
  async reviews() {
    const { siteName, shareImage } = await branding();
    const [summary, { items }] = await Promise.all([storeReviewService.summary(), storeReviewService.feed({ page: 1, limit: 30 })]);
    const description = summary.count
      ? `Rated ${summary.average}/5 by ${summary.count} customers. Read real reviews with photos and videos from buyers of tools, machinery and spare parts on ${siteName}.`
      : `Read real reviews with photos and videos from customers of ${siteName}.`;
    return {
      siteName,
      title: `Customer reviews | ${siteName}`,
      description: snippet(description),
      path: '/reviews',
      image: shareImage,
      jsonLd: [
        breadcrumbList([
          { name: 'Home', path: '/' },
          { name: 'Customer reviews', path: '/reviews' },
        ]),
      ],
      content: {
        heading: `${siteName} customer reviews`,
        intro: description,
        facts: items.slice(0, 30).map((r) => `${'★'.repeat(r.rating)} ${r.author}${r.city ? `, ${r.city}` : ''}: ${r.title ? `${r.title}. ` : ''}${r.body ?? ''}`.trim()),
      },
    };
  },

  async product(slug) {
    const { siteName, shareImage } = await branding();
    const p = await Product.findOne({ slug, ...VISIBLE })
      .populate('vendor', 'store.name store.slug')
      .lean();
    const crumbs = p && (await trail(p.categoryPath));
    if (!p || !crumbs) return { status: 404, title: `Product not found | ${siteName}` };

    const path = `/p/${p.slug}`;
    const images = p.images.map((img) => absoluteUrl(img.url));
    const inStock = isInStock(p);
    const prices = p.variants?.length ? p.variants.map((v) => v.price) : [p.pricing.price];
    const low = Math.min(...prices);
    const high = Math.max(...prices);
    const availability = `https://schema.org/${inStock ? 'InStock' : 'OutOfStock'}`;
    const seller = p.vendor?.store?.name ? { '@type': 'Organization', name: p.vendor.store.name } : undefined;
    const templates = (await settingsService.get('seo')).product;
    const vars = { site: siteName, name: p.name, brand: p.brand, price: inr(low), category: crumbs.at(-1)?.name };
    const description = p.seo?.description || p.shortDescription || fillTemplate(templates.description, vars) || snippet(p.description);

    const product = {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: p.name,
      url: absoluteUrl(path),
      image: images.length ? images : undefined,
      description: snippet(p.description || description, 5000),
      sku: p.sku || undefined,
      mpn: p.modelNumber || undefined,
      gtin: p.barcode || undefined,
      brand: p.brand ? { '@type': 'Brand', name: p.brand } : undefined,
      category: crumbs.at(-1)?.name,
      itemCondition: `https://schema.org/${CONDITION[p.condition] ?? 'NewCondition'}`,
      offers:
        low === high
          ? { '@type': 'Offer', url: absoluteUrl(path), priceCurrency: 'INR', price: rupees(low), availability, seller }
          : {
              '@type': 'AggregateOffer',
              priceCurrency: 'INR',
              lowPrice: rupees(low),
              highPrice: rupees(high),
              offerCount: prices.length,
              availability,
              seller,
            },
      aggregateRating: p.rating?.count
        ? {
            '@type': 'AggregateRating',
            ratingValue: Number(p.rating.average.toFixed(1)),
            reviewCount: p.rating.count,
            bestRating: 5,
            worstRating: 1,
          }
        : undefined,
      additionalProperty: p.specifications?.length
        ? p.specifications.map((s) => ({ '@type': 'PropertyValue', name: s.label, value: s.value }))
        : undefined,
    };

    return {
      siteName,
      title: p.seo?.title || fillTemplate(templates.title, vars) || p.name,
      description: snippet(description),
      ogTitle: p.seo?.ogTitle || undefined,
      ogDescription: p.seo?.ogDescription || undefined,
      keywords: [...new Set([...(p.searchKeywords ?? []), ...(p.tags ?? [])])].join(', ') || undefined,
      path,
      image: images[0] ?? shareImage,
      imageAlt: images[0] ? p.images[0]?.alt || p.name : siteName,
      ogType: 'product',
      price: { amount: rupees(low), currency: 'INR' },
      jsonLd: [product, breadcrumbList([{ name: 'Home', path: '/' }, ...crumbs, { name: p.name, path }])],
      content: {
        breadcrumbs: crumbs,
        heading: p.name,
        image: images[0] && { src: images[0], alt: p.images[0]?.alt || p.name },
        facts: [
          p.brand && `Brand: ${p.brand}`,
          p.modelNumber && `Model: ${p.modelNumber}`,
          `Price: ${low === high ? inr(low) : `${inr(low)} – ${inr(high)}`}`,
          inStock ? 'In stock' : 'Out of stock',
          p.vendor?.store?.name && `Sold by ${p.vendor.store.name}`,
        ].filter(Boolean),
        intro: p.shortDescription,
        body: p.description,
        specs: p.specifications ?? [],
      },
    };
  },

  async category(slug) {
    const { siteName, shareImage } = await branding();
    const category = await Category.findOne({ slug, status: 'active' }).select('name slug description image ancestors seo').lean();
    const crumbs = category && (await trail(category.ancestors));
    if (!category || !crumbs) return { status: 404, title: `Department not found | ${siteName}` };

    const path = `/c/${category.slug}`;
    const [children, products] = await Promise.all([
      Category.find({ parent: category._id, status: 'active' }).sort({ sortOrder: 1, name: 1 }).select('name slug').lean(),
      Product.find({ ...VISIBLE, categoryPath: category._id })
        .sort({ isFeatured: -1, publishedAt: -1 })
        .limit(LISTING_LINKS)
        .select('name slug pricing')
        .lean(),
    ]);
    const templates = (await settingsService.get('seo')).category;
    const vars = { site: siteName, name: category.name };
    const description = category.seo?.description || category.description || fillTemplate(templates.description, vars);

    return {
      siteName,
      title: category.seo?.title || fillTemplate(templates.title, vars) || category.name,
      description: snippet(description),
      path,
      image: category.image?.url ? absoluteUrl(category.image.url) : shareImage,
      jsonLd: [
        breadcrumbList([{ name: 'Home', path: '/' }, ...crumbs, { name: category.name, path }]),
        {
          '@context': 'https://schema.org',
          '@type': 'ItemList',
          itemListElement: products.map((p, i) => ({
            '@type': 'ListItem',
            position: i + 1,
            url: absoluteUrl(`/p/${p.slug}`),
            name: p.name,
          })),
        },
      ],
      content: {
        breadcrumbs: crumbs,
        heading: category.name,
        intro: category.description,
        sections: [
          { heading: 'Sub-categories', links: children.map((c) => ({ name: c.name, path: `/c/${c.slug}` })) },
          { heading: `${category.name} products`, links: productLinks(products) },
        ],
      },
    };
  },

  async store(slug) {
    const { siteName, shareImage } = await branding();
    const vendor = await Vendor.findOne({ 'store.slug': slug, status: 'approved' }).select('store address.city address.state').lean();
    if (!vendor) return { status: 404, title: `Store not found | ${siteName}` };

    const path = `/store/${vendor.store.slug}`;
    const products = await Product.find({ ...VISIBLE, vendor: vendor._id })
      .sort({ 'rating.count': -1, publishedAt: -1 })
      .limit(LISTING_LINKS)
      .select('name slug pricing')
      .lean();
    const place = [vendor.address?.city, vendor.address?.state].filter(Boolean).join(', ');
    const templates = (await settingsService.get('seo')).store;
    const vars = { site: siteName, name: vendor.store.name, city: place ? ` (${place})` : null };
    const description = vendor.store.description || fillTemplate(templates.description, vars);

    return {
      siteName,
      title: fillTemplate(templates.title, vars) || vendor.store.name,
      description: snippet(description),
      path,
      image: vendor.store.logo?.url ? absoluteUrl(vendor.store.logo.url) : shareImage,
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'Store',
          name: vendor.store.name,
          url: absoluteUrl(path),
          image: vendor.store.logo?.url ? absoluteUrl(vendor.store.logo.url) : undefined,
          address: place
            ? { '@type': 'PostalAddress', addressLocality: vendor.address.city, addressRegion: vendor.address.state, addressCountry: 'IN' }
            : undefined,
        },
      ],
      content: {
        heading: vendor.store.name,
        intro: vendor.store.description,
        sections: [{ heading: `Products from ${vendor.store.name}`, links: productLinks(products) }],
      },
    };
  },

  /** An information page (terms, privacy…): its text as plain paragraphs. */
  async page(slug) {
    const { siteName, shareImage } = await branding();
    let page;
    try {
      page = await pageService.publicGet(slug);
    } catch {
      return { status: 404, title: `Page not found | ${siteName}` };
    }
    const plain = page.content.replace(/^#+\s*/gm, '').replace(/\*\*/g, '');
    return {
      siteName,
      title: `${page.seo.title || page.title} | ${siteName}`,
      description: snippet(page.seo.description || plain),
      path: `/pages/${page.slug}`,
      image: shareImage,
      content: { heading: page.title, body: plain },
    };
  },

  robots() {
    return [
      'User-agent: *',
      ...PRIVATE_PATHS.map((p) => `Disallow: ${p}`),
      'Allow: /',
      '',
      `Sitemap: ${absoluteUrl('/sitemap.xml')}`,
      '',
    ].join('\n');
  },

  sitemap: () => sitemap.get(),
};

const xmlEscape = (s) =>
  String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]);

// Rebuilt at most every 30 minutes; crawlers fetch it a few times a day at most.
const sitemap = cached(
  'seo:sitemap',
  async () => {
    const [categories, products, stores, pages, posts] = await Promise.all([
      Category.find({}).select('slug status ancestors updatedAt').lean(),
      Product.find({ ...VISIBLE })
        .sort({ publishedAt: -1 })
        .limit(SITEMAP_MAX_URLS)
        .select('slug categoryPath updatedAt')
        .lean(),
      Vendor.find({ status: 'approved', 'store.slug': { $type: 'string' } })
        .select('store.slug updatedAt')
        .lean(),
      pageService.list(),
      blogService.sitemapEntries(),
    ]);

    // A category (and anything filed under it) is public only when it and every ancestor is active.
    const active = new Set(categories.filter((c) => c.status === 'active').map((c) => String(c._id)));
    const allActive = (ids) => ids.every((id) => active.has(String(id)));

    const urls = [
      { path: '/', changefreq: 'daily', priority: '1.0' },
      ...categories
        .filter((c) => c.status === 'active' && allActive(c.ancestors))
        .map((c) => ({ path: `/c/${c.slug}`, lastmod: c.updatedAt, changefreq: 'daily', priority: '0.8' })),
      ...products
        .filter((p) => allActive(p.categoryPath))
        .map((p) => ({ path: `/p/${p.slug}`, lastmod: p.updatedAt, changefreq: 'weekly', priority: '0.7' })),
      ...stores.map((v) => ({ path: `/store/${v.store.slug}`, lastmod: v.updatedAt, changefreq: 'weekly', priority: '0.5' })),
      { path: '/blog', lastmod: posts[0]?.updatedAt, changefreq: 'daily', priority: '0.6' },
      ...posts.map((p) => ({ path: `/blog/${p.slug}`, lastmod: p.updatedAt, changefreq: 'monthly', priority: '0.6' })),
      { path: '/reviews', changefreq: 'daily', priority: '0.5' },
      ...pages
        .filter((p) => p.published)
        .map((p) => ({ path: `/pages/${p.slug}`, lastmod: p.updatedAt, changefreq: 'monthly', priority: '0.3' })),
    ].slice(0, SITEMAP_MAX_URLS);

    const entries = urls.map(
      (u) =>
        `  <url><loc>${xmlEscape(absoluteUrl(u.path))}</loc>${u.lastmod ? `<lastmod>${new Date(u.lastmod).toISOString()}</lastmod>` : ''}<changefreq>${u.changefreq}</changefreq><priority>${u.priority}</priority></url>`,
    );
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join('\n')}\n</urlset>\n`;
  },
  30 * 60_000,
);
