import { Router } from 'express';
import { z } from 'zod';
import { rateLimit } from '#core/middlewares/rateLimit.js';
import { validate } from '#core/middlewares/validate.js';
import { noContent, ok } from '#core/utils/response.js';
import { paginationQuery } from '#core/utils/pagination.js';
import { idParams, imageInput, objectId, optionalText, queryBool, videoInput } from '#core/validation/common.js';
import { actorOf } from '#modules/auth/auth.middleware.js';
import { MAX_REVIEW_IMAGES, MAX_REVIEW_VIDEOS, REVIEW_STATUSES } from './review.model.js';
import { reviewService } from './review.service.js';
import { STORE_REVIEW_STATUSES } from './storeReview.model.js';
import { storeReviewService } from './storeReview.service.js';

const rating = z.coerce.number().int().min(1).max(5);
/** Admin moderation: a status change (with an optional note), the home-page pick, or both. */
const moderateBody = (statuses) =>
  z
    .object({ status: z.enum(statuses).optional(), note: optionalText(500), featured: z.boolean().optional() })
    .refine((v) => v.status !== undefined || v.featured !== undefined, 'Nothing to change');
const productParams = z.object({ productId: objectId });

/** Mounted at /public/products: GET /:productId/reviews. */
export const publicReviewRoutes = Router().get(
  '/:productId/reviews',
  validate({
    params: productParams,
    query: z.object({
      ...paginationQuery,
      sort: z.enum(['recent', 'highest', 'lowest']).optional(),
      rating: rating.optional(),
      withImages: queryBool,
    }),
  }),
  async (req, res) => {
    res.set('Cache-Control', 'public, max-age=30');
    const { summary, photos, items, meta } = await reviewService.listForProduct(req.params.productId, req.query);
    ok(res, { summary, photos, items }, meta);
  },
);

const writeLimit = rateLimit({ keyPrefix: 'review-write', points: 20, duration: 60 * 60, key: (req) => String(req.auth.id) });

/** Mounted at /user/products: the signed-in customer's own review. */
export const userReviewRoutes = Router()
  .get('/:productId/review', validate({ params: productParams }), async (req, res) =>
    ok(res, await reviewService.mine(req.account, req.params.productId)),
  )
  .put(
    '/:productId/review',
    writeLimit,
    validate({
      params: productParams,
      body: z.object({
        rating,
        title: optionalText(120),
        body: optionalText(2000),
        images: z.array(imageInput).max(MAX_REVIEW_IMAGES).optional(),
        videos: z.array(videoInput).max(MAX_REVIEW_VIDEOS).optional(),
      }),
    }),
    async (req, res) => ok(res, await reviewService.upsert(req.account, req.params.productId, req.body)),
  )
  .delete('/:productId/review', validate({ params: productParams }), async (req, res) => {
    await reviewService.remove(req.account, req.params.productId);
    noContent(res);
  });

/** Mounted at /admin/reviews. */
export const adminReviewRoutes = Router()
  .get(
    '/',
    validate({
      query: z.object({
        ...paginationQuery,
        status: z.enum(REVIEW_STATUSES).optional(),
        rating: rating.optional(),
        product: objectId.optional(),
        featured: queryBool,
      }),
    }),
    async (req, res) => {
      const { items, meta } = await reviewService.adminList(req.query);
      ok(res, items, meta);
    },
  )
  // Store reviews (before /:id so "store" isn't read as an id).
  .get(
    '/store',
    validate({ query: z.object({ ...paginationQuery, status: z.enum(STORE_REVIEW_STATUSES).optional(), rating: rating.optional(), featured: queryBool }) }),
    async (req, res) => {
      const { items, meta } = await storeReviewService.adminList(req.query);
      ok(res, items, meta);
    },
  )
  .patch(
    '/store/:id',
    validate({ params: idParams, body: moderateBody(STORE_REVIEW_STATUSES) }),
    async (req, res) => ok(res, await storeReviewService.moderate(req.params.id, req.body, actorOf(req))),
  )
  .patch('/:id', validate({ params: idParams, body: moderateBody(REVIEW_STATUSES) }), async (req, res) => {
    const review = await reviewService.moderate(req.params.id, req.body, actorOf(req));
    await storeReviewService.invalidateSummary();
    ok(res, review);
  });

/* ─────────────── Store reviews and the combined feed ─────────────── */

const reviewBody = z.object({
  rating,
  title: optionalText(120),
  body: optionalText(2000),
  city: optionalText(60),
  images: z.array(imageInput).max(MAX_REVIEW_IMAGES).optional(),
  videos: z.array(videoInput).max(MAX_REVIEW_VIDEOS).optional(),
});

/** Mounted at /public/reviews: every published review (store + product), with photos and videos. */
export const publicReviewFeedRoutes = Router()
  .get('/summary', async (_req, res) => {
    res.set('Cache-Control', 'public, max-age=300');
    ok(res, await storeReviewService.summary());
  })
  .get(
    '/',
    validate({
      query: z.object({
        ...paginationQuery,
        sort: z.enum(['recent', 'highest', 'lowest']).optional(),
        rating: rating.optional(),
        withMedia: queryBool,
        kind: z.enum(['store', 'product']).optional(),
      }),
    }),
    async (req, res) => {
      res.set('Cache-Control', 'public, max-age=60');
      const { items, meta } = await storeReviewService.feed(req.query);
      ok(res, items, meta);
    },
  );

/** Mounted at /user/store-review: the signed-in customer's review of the store. */
export const userStoreReviewRoutes = Router()
  .get('/', async (req, res) => ok(res, await storeReviewService.mine(req.account)))
  .put('/', writeLimit, validate({ body: reviewBody }), async (req, res) => ok(res, await storeReviewService.upsert(req.account, req.body)))
  .delete('/', async (req, res) => {
    await storeReviewService.remove(req.account);
    noContent(res);
  });
