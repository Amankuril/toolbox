import mongoose from 'mongoose';
import { cached } from '#core/cache/cached.js';
import { ApiError } from '#core/errors/ApiError.js';
import { mediaService } from '#modules/media/media.service.js';
import { Order } from '#modules/orders/order.model.js';
import { Review } from './review.model.js';
import { displayName } from './review.service.js';
import { StoreReview } from './storeReview.model.js';

const SORTS = {
  recent: { featured: -1, at: -1 },
  highest: { rating: -1, at: -1 },
  lowest: { rating: 1, at: -1 },
};

const hasDeliveredOrder = (userId) => Order.exists({ user: userId, 'items.status': 'delivered' }).then(Boolean);

function serializeStoreReview(r, { admin = false } = {}) {
  return {
    _id: r._id,
    kind: 'store',
    rating: r.rating,
    title: r.title ?? null,
    body: r.body ?? null,
    images: (r.images ?? []).map((i) => ({ url: i.url, alt: i.alt ?? null, media: i.media })),
    videos: r.videos ?? [],
    author: displayName(r.user?.name),
    city: r.city ?? null,
    verified: Boolean(r.verifiedBuyer),
    createdAt: r.publishedAt ?? r.createdAt,
    ...(admin
      ? {
          status: r.status,
          featured: Boolean(r.featured),
          user: r.user ? { _id: r.user._id, name: r.user.name, phone: r.user.phone ?? null } : null,
          moderation: r.moderation ?? null,
          updatedAt: r.updatedAt,
        }
      : {}),
  };
}

/**
 * Store reviews and published product reviews as one feed (MongoDB $unionWith), newest first, for the
 * reviews page and the home page. Product reviews carry the product they're about.
 */
function feedPipeline({ rating, withMedia, kind, featuredOnly }) {
  const common = (extra) => [
    { $match: { status: 'published', ...(rating ? { rating } : {}), ...(featuredOnly ? { featured: true } : {}), ...extra } },
    ...(withMedia ? [{ $match: { $or: [{ 'images.0': { $exists: true } }, { 'videos.0': { $exists: true } }] } }] : []),
  ];
  const storePart = [
    ...common({}),
    { $project: { kind: { $literal: 'store' }, user: 1, rating: 1, title: 1, body: 1, images: 1, videos: 1, city: 1, verified: '$verifiedBuyer', featured: 1, at: { $ifNull: ['$publishedAt', '$createdAt'] } } },
  ];
  const productPart = [
    // On the general feed, product reviews need some words or media to be worth showing.
    ...common({ $or: [{ body: { $nin: [null, ''] } }, { 'images.0': { $exists: true } }, { 'videos.0': { $exists: true } }] }),
    { $project: { kind: { $literal: 'product' }, user: 1, product: 1, rating: 1, title: 1, body: 1, images: 1, videos: 1, verified: { $literal: true }, featured: 1, at: '$createdAt' } },
  ];
  if (kind === 'store') return { model: StoreReview, pipeline: storePart };
  if (kind === 'product') return { model: Review, pipeline: productPart };
  return { model: StoreReview, pipeline: [...storePart, { $unionWith: { coll: Review.collection.name, pipeline: productPart } }] };
}

async function hydrate(rows) {
  const userIds = [...new Set(rows.map((r) => String(r.user)))];
  const productIds = [...new Set(rows.filter((r) => r.product).map((r) => String(r.product)))];
  const [users, products] = await Promise.all([
    mongoose.model('User').find({ _id: { $in: userIds } }).select('name').lean(),
    productIds.length ? mongoose.model('Product').find({ _id: { $in: productIds } }).select('name slug images status').lean() : [],
  ]);
  const userById = new Map(users.map((u) => [String(u._id), u]));
  const productById = new Map(products.map((p) => [String(p._id), p]));
  return rows.map((r) => {
    const p = r.product ? productById.get(String(r.product)) : null;
    return {
      _id: r._id,
      kind: r.kind,
      rating: r.rating,
      title: r.title ?? null,
      body: r.body ?? null,
      images: (r.images ?? []).map((i) => ({ url: i.url, alt: i.alt ?? null })),
      videos: r.videos ?? [],
      author: displayName(userById.get(String(r.user))?.name),
      city: r.city ?? null,
      verified: Boolean(r.verified),
      featured: Boolean(r.featured),
      createdAt: r.at,
      product: p ? { name: p.name, slug: p.slug, image: p.images?.[0]?.url ?? null } : null,
    };
  });
}

/** Average and count across store and product reviews, plus the store-only figures. Cached briefly. */
const summaryCache = cached(
  'reviews:summary',
  async () => {
    const agg = (model) =>
      model.aggregate([{ $match: { status: 'published' } }, { $group: { _id: '$rating', n: { $sum: 1 } } }]);
    const [store, product] = await Promise.all([agg(StoreReview), agg(Review)]);
    const breakdown = [0, 0, 0, 0, 0];
    for (const r of [...store, ...product]) breakdown[r._id - 1] += r.n;
    const count = breakdown.reduce((a, b) => a + b, 0);
    const average = count ? Math.round((breakdown.reduce((sum, n, i) => sum + n * (i + 1), 0) / count) * 10) / 10 : 0;
    const withMedia = await Promise.all([
      StoreReview.countDocuments({ status: 'published', $or: [{ 'images.0': { $exists: true } }, { 'videos.0': { $exists: true } }] }),
      Review.countDocuments({ status: 'published', $or: [{ 'images.0': { $exists: true } }, { 'videos.0': { $exists: true } }] }),
    ]);
    return { average, count, breakdown, withMedia: withMedia[0] + withMedia[1] };
  },
  5 * 60_000,
);

export const storeReviewService = {
  /* ───────────── Public feed ───────────── */

  summary: () => summaryCache.get(),

  async feed({ page, limit, sort = 'recent', rating, withMedia, kind }) {
    const { model, pipeline } = feedPipeline({ rating, withMedia, kind });
    const [res] = await model.aggregate([
      ...pipeline,
      { $sort: SORTS[sort] ?? SORTS.recent },
      { $facet: { rows: [{ $skip: (page - 1) * limit }, { $limit: limit }], total: [{ $count: 'n' }] } },
    ]);
    const total = res?.total?.[0]?.n ?? 0;
    return { items: await hydrate(res?.rows ?? []), meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } };
  },

  /** Home page: the admin's picks first, topped up with recent reviews that have photos, videos or words. */
  async forHome(limit = 8) {
    const picked = await StoreReview.aggregate([...feedPipeline({ featuredOnly: true }).pipeline, { $sort: { at: -1 } }, { $limit: limit }]);
    let rows = picked;
    if (rows.length < limit) {
      const seen = new Set(rows.map((r) => String(r._id)));
      const more = await StoreReview.aggregate([
        ...feedPipeline({}).pipeline,
        { $match: { rating: { $gte: 4 } } },
        { $addFields: { hasMedia: { $gt: [{ $add: [{ $size: { $ifNull: ['$images', []] } }, { $size: { $ifNull: ['$videos', []] } }] }, 0] } } },
        { $sort: { hasMedia: -1, at: -1 } },
        { $limit: limit * 2 },
      ]);
      rows = [...rows, ...more.filter((r) => !seen.has(String(r._id)))].slice(0, limit);
    }
    const [items, summary] = await Promise.all([hydrate(rows), this.summary()]);
    return { items, summary };
  },

  /* ───────────── The customer's own ───────────── */

  async mine(user) {
    const review = await StoreReview.findOne({ user: user._id }).populate('user', 'name').lean();
    return { review: review ? { ...serializeStoreReview(review), status: review.status } : null };
  },

  async upsert(user, { rating, title, body, city, images, videos }) {
    const actor = { kind: 'user', id: user._id };
    const [photos, clips, verifiedBuyer] = await Promise.all([
      images === undefined ? undefined : mediaService.resolve(images, actor),
      videos === undefined ? undefined : mediaService.resolveVideos(videos, actor),
      hasDeliveredOrder(user._id),
    ]);
    const review = (await StoreReview.findOne({ user: user._id })) ?? new StoreReview({ user: user._id });
    review.set({ rating, title, body, city, verifiedBuyer, ...(photos ? { images: photos } : {}), ...(clips ? { videos: clips } : {}) });
    // Every new or edited review is checked again before it shows; a hidden one stays hidden.
    if (review.status !== 'hidden') review.status = 'pending';
    review.featured = false;
    await review.save();
    await summaryCache.invalidate();
    return this.mine(user);
  },

  async remove(user) {
    const res = await StoreReview.deleteOne({ user: user._id });
    if (!res.deletedCount) throw ApiError.notFound('Review not found');
    await summaryCache.invalidate();
  },

  /* ───────────── Admin ───────────── */

  async adminList({ page, limit, status, rating, featured }) {
    const filter = { ...(status ? { status } : {}), ...(rating ? { rating } : {}), ...(featured !== undefined ? { featured } : {}) };
    const [rows, total, counts] = await Promise.all([
      StoreReview.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate('user', 'name phone')
        .lean(),
      StoreReview.countDocuments(filter),
      StoreReview.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
    ]);
    return {
      items: rows.map((r) => serializeStoreReview(r, { admin: true })),
      meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)), counts: Object.fromEntries(counts.map((c) => [c._id, c.n])) },
    };
  },

  async moderate(id, { status, note, featured }, admin) {
    const review = await StoreReview.findById(id);
    if (!review) throw ApiError.notFound('Review not found');
    if (status) {
      review.status = status;
      review.moderation = { note, at: new Date(), by: admin.id };
      if (status === 'published' && !review.publishedAt) review.publishedAt = new Date();
    }
    if (featured !== undefined) review.featured = featured;
    if (review.status !== 'published') review.featured = false;
    await review.save();
    await summaryCache.invalidate();
    return serializeStoreReview(await StoreReview.findById(id).populate('user', 'name phone').lean(), { admin: true });
  },

  invalidateSummary: () => summaryCache.invalidate(),
};
