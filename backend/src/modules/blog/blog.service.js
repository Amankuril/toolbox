import { cached } from '#core/cache/cached.js';
import { ApiError } from '#core/errors/ApiError.js';
import { paginate } from '#core/utils/pagination.js';
import { escapeRegex, slugify, uniqueSlug } from '#core/utils/strings.js';
import { mediaService } from '#modules/media/media.service.js';
import { productService } from '#modules/products/product.service.js';
import { BlogPost } from './blog.model.js';

const WORDS_PER_MINUTE = 200;
const live = () => ({ status: 'published', publishedAt: { $lte: new Date() } });

/** Strips the light formatting, for excerpts, search snippets and reading time. */
export function plainText(text) {
  return String(text ?? '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,3}\s+/gm, '')
    .replace(/^[-*•]\s+/gm, '')
    .replace(/\*\*/g, '');
}

export function articleText(post) {
  return (post.blocks ?? [])
    .map((b) => (b.type === 'text' || b.type === 'quote' ? plainText(b.text) : (b.caption ?? '')))
    .filter(Boolean)
    .join('\n\n');
}

const readingMinutes = (post) => Math.max(1, Math.round(articleText(post).split(/\s+/).filter(Boolean).length / WORDS_PER_MINUTE));

const excerptOf = (post) => {
  if (post.excerpt) return post.excerpt;
  // The opening paragraphs of the article's text: not headings, lists, captions or quotes.
  const paragraphs = (post.blocks ?? [])
    .filter((b) => b.type === 'text')
    .flatMap((b) => String(b.text ?? '').split(/\n\s*\n/))
    .filter((para) => !/^\s*(#{1,3}\s|[-*•]\s)/.test(para));
  let text = '';
  for (const para of paragraphs) {
    text = `${text} ${plainText(para)}`.replace(/\s+/g, ' ').trim();
    if (text.length >= 120) break;
  }
  return text.length > 200 ? `${text.slice(0, 197).replace(/\s+\S*$/, '')}…` : text;
};

/** Listing card: no article body. */
export function serializeSummary(p) {
  return {
    _id: p._id,
    title: p.title,
    slug: p.slug,
    excerpt: excerptOf(p),
    cover: p.cover?.url ? { url: p.cover.url, alt: p.cover.alt ?? p.title } : null,
    category: p.category ?? null,
    categorySlug: p.category ? slugify(p.category) : null,
    tags: p.tags ?? [],
    authorName: p.authorName ?? null,
    featured: Boolean(p.featured),
    publishedAt: p.publishedAt ?? null,
    updatedAt: p.updatedAt,
    readingMinutes: p.readingMinutes ?? 1,
  };
}

function serializeBlock(b) {
  return {
    type: b.type,
    ...(b.text ? { text: b.text } : {}),
    ...(b.image?.url ? { image: { media: b.image.media, url: b.image.url, alt: b.image.alt ?? '' } } : {}),
    ...(b.video?.source ? { video: b.video } : {}),
    ...(b.caption ? { caption: b.caption } : {}),
    ...(b.cite ? { cite: b.cite } : {}),
  };
}

/** Everything, for the editor. */
function serializeAdmin(p) {
  return {
    ...serializeSummary(p),
    excerpt: p.excerpt ?? '',
    cover: p.cover?.url ? { media: p.cover.media, url: p.cover.url, alt: p.cover.alt ?? '' } : null,
    blocks: (p.blocks ?? []).map(serializeBlock),
    products: (p.products ?? []).map((x) => (x?._id ? { _id: x._id, name: x.name, slug: x.slug, image: x.images?.[0]?.url ?? null } : { _id: x })),
    status: p.status,
    views: p.views ?? 0,
    seo: { title: p.seo?.title ?? '', description: p.seo?.description ?? '' },
    createdAt: p.createdAt,
  };
}

/** Turns editor input into stored blocks: media ids resolved server-side, embeds parsed, empty blocks dropped. */
async function resolveBlocks(blocks, actor) {
  const out = [];
  for (const b of blocks ?? []) {
    if (b.type === 'text' || b.type === 'quote') {
      if (!b.text?.trim()) continue;
      out.push({ type: b.type, text: b.text, ...(b.type === 'quote' && b.cite ? { cite: b.cite } : {}) });
    } else if (b.type === 'image') {
      if (!b.image?.media) continue;
      out.push({ type: 'image', image: await mediaService.resolveOne(b.image, actor), ...(b.caption ? { caption: b.caption } : {}) });
    } else if (b.type === 'video') {
      if (!b.video) continue;
      const [video] = await mediaService.resolveVideos([b.video], actor);
      out.push({ type: 'video', video, ...(b.caption ? { caption: b.caption } : {}) });
    }
  }
  return out;
}

/** Trimmed, first spelling wins over case-only repeats ("Tillers", "tillers" → "Tillers"). */
function normTags(tags) {
  const seen = new Map();
  for (const t of (tags ?? []).map((x) => x.trim()).filter(Boolean)) if (!seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
  return [...seen.values()].slice(0, 10);
}

async function applyInput(post, input, actor) {
  for (const k of ['title', 'excerpt', 'category', 'authorName', 'featured', 'seo']) if (input[k] !== undefined) post[k] = input[k];
  if (input.tags !== undefined) post.tags = normTags(input.tags);
  if (input.products !== undefined) post.products = [...new Set(input.products.map(String))];
  if (input.cover !== undefined) post.cover = input.cover ? await mediaService.resolveOne(input.cover, actor) : undefined;
  if (input.blocks !== undefined) post.blocks = await resolveBlocks(input.blocks, actor);
  if (input.slug !== undefined && input.slug !== post.slug) {
    const slug = slugify(input.slug);
    if (!slug) throw ApiError.unprocessable('Enter a web address made of letters and numbers', { details: [{ path: 'slug', message: 'Invalid' }] });
    if (await BlogPost.exists({ slug, _id: { $ne: post._id } })) {
      throw ApiError.conflict('Another article already uses this web address', { details: [{ path: 'slug', message: 'Already in use' }] });
    }
    post.slug = slug;
  }
  if (input.status !== undefined) {
    if (input.status === 'published' && post.status !== 'published' && !input.publishedAt) post.publishedAt ??= new Date();
    post.status = input.status;
  }
  if (input.publishedAt !== undefined) post.publishedAt = input.publishedAt ?? undefined;
  if (post.status === 'published' && !post.publishedAt) post.publishedAt = new Date();
  post.readingMinutes = readingMinutes(post);
  post.updatedBy = actor;
}

const categoriesCache = cached(
  'blog:categories',
  () =>
    BlogPost.aggregate([
      { $match: live() },
      { $group: { _id: '$category', count: { $sum: 1 } } },
      { $match: { _id: { $nin: [null, ''] } } },
      { $sort: { count: -1, _id: 1 } },
      { $project: { _id: 0, name: '$_id', count: 1 } },
    ]).then((rows) => rows.map((r) => ({ ...r, slug: slugify(r.name) }))),
  10 * 60_000,
);

export const blogService = {
  /* ───────────── Admin ───────────── */

  async adminList({ page, limit, status, q }) {
    const filter = {};
    if (status) filter.status = status;
    if (q) filter.title = new RegExp(escapeRegex(q), 'i');
    const { items, meta } = await paginate(BlogPost, filter, { page, limit, sort: { updatedAt: -1 }, select: '-blocks' });
    return { items: items.map((p) => ({ ...serializeSummary(p), status: p.status, views: p.views ?? 0 })), meta };
  },

  async adminGet(id) {
    const post = await BlogPost.findById(id).populate('products', 'name slug images').lean();
    if (!post) throw ApiError.notFound('Article not found');
    return serializeAdmin(post);
  },

  async create(input, actor) {
    const post = new BlogPost({ title: input.title, slug: await uniqueSlug(BlogPost, input.slug || input.title), createdBy: actor });
    await applyInput(post, { ...input, slug: undefined }, actor);
    await post.save();
    await categoriesCache.invalidate();
    return this.adminGet(post._id);
  },

  async update(id, input, actor) {
    const post = await BlogPost.findById(id);
    if (!post) throw ApiError.notFound('Article not found');
    await applyInput(post, input, actor);
    await post.save();
    await categoriesCache.invalidate();
    return this.adminGet(post._id);
  },

  async remove(id) {
    const post = await BlogPost.findByIdAndDelete(id);
    if (!post) throw ApiError.notFound('Article not found');
    await categoriesCache.invalidate();
    return { deleted: true };
  },

  /** Distinct categories and tags already used, for the editor's suggestions. */
  async vocabulary() {
    const [categories, tags] = await Promise.all([BlogPost.distinct('category'), BlogPost.distinct('tags')]);
    return { categories: categories.filter(Boolean).sort(), tags: tags.filter(Boolean).sort() };
  },

  /* ───────────── Public ───────────── */

  async publicList({ page, limit, category, tag, q }) {
    const filter = live();
    if (category) {
      const cats = await categoriesCache.get();
      const match = cats.find((c) => c.slug === category);
      if (!match) return { items: [], meta: { page, limit, total: 0, totalPages: 1 } };
      filter.category = match.name;
    }
    if (tag) filter.tags = new RegExp(`^${escapeRegex(tag)}$`, 'i');
    if (q) filter.$text = { $search: q };
    const { items, meta } = await paginate(BlogPost, filter, { page, limit, sort: { featured: -1, publishedAt: -1 }, select: '-blocks.image -blocks.video' });
    return { items: items.map(serializeSummary), meta };
  },

  categories: () => categoriesCache.get(),

  /** The newest articles, for the home page. Featured ones lead. */
  async latest(limit = 3) {
    const posts = await BlogPost.find(live()).sort({ featured: -1, publishedAt: -1 }).limit(limit).select('-blocks.image -blocks.video').lean();
    return posts.map(serializeSummary);
  },

  /** One published article with its products and related reading. Counts the view. */
  async publicGet(slug, { countView = true } = {}) {
    const post = await BlogPost.findOne({ slug, ...live() }).lean();
    if (!post) throw ApiError.notFound('Article not found', { code: 'BLOG_NOT_FOUND' });
    if (countView) BlogPost.updateOne({ _id: post._id }, { $inc: { views: 1 } }).catch(() => {});

    const [products, related] = await Promise.all([
      post.products?.length ? productService.publicList({ page: 1, limit: post.products.length, ids: post.products.map(String) }).then((r) => r.items) : [],
      BlogPost.find({ ...live(), _id: { $ne: post._id }, ...(post.category ? { category: post.category } : {}) })
        .sort({ publishedAt: -1 })
        .limit(3)
        .select('-blocks')
        .lean(),
    ]);
    // Too few in the same category: fill with the newest.
    if (related.length < 3) {
      const more = await BlogPost.find({ ...live(), _id: { $nin: [post._id, ...related.map((r) => r._id)] } })
        .sort({ publishedAt: -1 })
        .limit(3 - related.length)
        .select('-blocks')
        .lean();
      related.push(...more);
    }
    return {
      ...serializeSummary(post),
      blocks: post.blocks.map(serializeBlock),
      seo: { title: post.seo?.title || null, description: post.seo?.description || null },
      products,
      related: related.map(serializeSummary),
    };
  },

  /** For the sitemap and server-rendered pages. */
  sitemapEntries: () => BlogPost.find(live()).select('slug updatedAt').lean(),
};

