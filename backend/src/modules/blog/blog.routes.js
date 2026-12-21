import { Router } from 'express';
import { z } from 'zod';
import { validate } from '#core/middlewares/validate.js';
import { paginationQuery } from '#core/utils/pagination.js';
import { created, ok } from '#core/utils/response.js';
import { idParams, imageInput, nonEmpty, objectId, optionalText, videoInput } from '#core/validation/common.js';
import { actorOf } from '#modules/auth/auth.middleware.js';
import { BLOG_LIMITS, BLOG_STATUSES } from './blog.model.js';
import { blogService } from './blog.service.js';

const text = z.string().trim().max(BLOG_LIMITS.text);
const block = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text }),
  z.object({ type: z.literal('quote'), text: text.max(1000), cite: optionalText(120) }),
  z.object({ type: z.literal('image'), image: imageInput, caption: optionalText(300) }),
  z.object({ type: z.literal('video'), video: videoInput, caption: optionalText(300) }),
]);

const postBody = z.object({
  title: nonEmpty(160),
  slug: z.string().trim().max(100).optional(),
  excerpt: z.string().trim().max(300).optional(),
  cover: imageInput.nullable().optional(),
  blocks: z.array(block).max(BLOG_LIMITS.blocks).optional(),
  category: z.string().trim().max(60).optional(),
  tags: z.array(z.string().trim().max(40)).max(BLOG_LIMITS.tags).optional(),
  authorName: z.string().trim().max(80).optional(),
  products: z.array(objectId).max(BLOG_LIMITS.products).optional(),
  status: z.enum(BLOG_STATUSES).optional(),
  featured: z.boolean().optional(),
  publishedAt: z.coerce.date().nullable().optional(),
  seo: z.object({ title: z.string().trim().max(160), description: z.string().trim().max(320) }).partial().optional(),
});

/** Mounted at /admin/blog (Pages & SEO). */
export const adminBlogRoutes = Router()
  .get('/', validate({ query: z.object({ ...paginationQuery, status: z.enum(BLOG_STATUSES).optional(), q: z.string().trim().max(100).optional() }) }), async (req, res) => {
    const { items, meta } = await blogService.adminList(req.query);
    ok(res, items, meta);
  })
  .get('/vocabulary', async (_req, res) => ok(res, await blogService.vocabulary()))
  .post('/', validate({ body: postBody }), async (req, res) => created(res, await blogService.create(req.body, actorOf(req))))
  .get('/:id', validate({ params: idParams }), async (req, res) => ok(res, await blogService.adminGet(req.params.id)))
  .patch('/:id', validate({ params: idParams, body: postBody.partial() }), async (req, res) => ok(res, await blogService.update(req.params.id, req.body, actorOf(req))))
  .delete('/:id', validate({ params: idParams }), async (req, res) => ok(res, await blogService.remove(req.params.id)));

/** Mounted at /public/blog. */
export const publicBlogRoutes = Router()
  .get(
    '/',
    validate({
      query: z.object({
        ...paginationQuery,
        category: z.string().trim().max(80).optional(),
        tag: z.string().trim().max(40).optional(),
        q: z.string().trim().max(100).optional(),
      }),
    }),
    async (req, res) => {
      res.set('Cache-Control', 'public, max-age=120');
      const { items, meta } = await blogService.publicList(req.query);
      ok(res, items, meta);
    },
  )
  .get('/categories', async (_req, res) => {
    res.set('Cache-Control', 'public, max-age=300');
    ok(res, await blogService.categories());
  })
  .get('/:slug', validate({ params: z.object({ slug: z.string().trim().max(100) }) }), async (req, res) => {
    res.set('Cache-Control', 'public, max-age=60');
    ok(res, await blogService.publicGet(req.params.slug.toLowerCase()));
  });
