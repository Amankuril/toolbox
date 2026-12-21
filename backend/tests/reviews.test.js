import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Product } from '#modules/products/product.model.js';
import {
  API,
  approvedVendor,
  bearer,
  createAdmin,
  otpSignIn,
  setModeration,
  startTestApp,
  stopTestApp,
  testImage,
  upload,
} from './helpers.js';

let app;
let admin;
let vendor;
let buyer;
let other;
let product;

async function deliveredOrder(customer) {
  const U = bearer(customer.accessToken);
  const addressId = (
    await request(app)
      .post(`${API}/user/addresses`)
      .set(U)
      .send({ name: 'Buyer', phone: '9700000099', line1: 'Gat 1', city: 'Nashik', state: 'Maharashtra', pincode: '422001' })
      .expect(201)
  ).body.data[0]._id;
  await request(app).put(`${API}/user/cart/items/${product._id}`).set(U).send({ quantity: 1 }).expect(200);
  const order = (await request(app).post(`${API}/user/orders/checkout`).set(U).send({ addressId, paymentMethod: 'cod' }).expect(201)).body
    .data.order;
  const V = bearer(vendor.accessToken);
  for (const status of ['confirmed', 'shipped', 'delivered']) {
    await request(app).patch(`${API}/vendor/orders/${order._id}/items/${order.items[0]._id}`).set(V).send({ status }).expect(200);
  }
  return order;
}

beforeAll(async () => {
  app = await startTestApp();
  admin = await createAdmin(app);
  vendor = await approvedVendor(app, admin.accessToken, { phone: '9700000001' });
  await setModeration({ autoApproveProducts: true });
  const cat = (await request(app).post(`${API}/admin/categories`).set(bearer(admin.accessToken)).send({ name: 'Mops' }).expect(201)).body
    .data;
  product = (
    await request(app)
      .post(`${API}/vendor/products`)
      .set(bearer(vendor.accessToken))
      .send({
        type: 'tool',
        name: 'Heavy Duty Mop Wringer Trolley 20L',
        category: cat._id,
        pricing: { mrp: 300_000, price: 250_000, gstRate: 18 },
        hsnCode: '9603',
        inventory: { stock: 20, moq: 1 },
        publish: true,
      })
      .expect(201)
  ).body.data;
  buyer = await otpSignIn(app, { phone: '9700000002', audience: 'user', register: { name: 'Pradip Kumar Panigrahi' } });
  other = await otpSignIn(app, { phone: '9700000003', audience: 'user', register: { name: 'Bessy Parakkal' } });
});
afterAll(stopTestApp);

describe('reviews', () => {
  it('only customers who received the item can review it', async () => {
    const mine = (await request(app).get(`${API}/user/products/${product._id}/review`).set(bearer(buyer.accessToken)).expect(200)).body
      .data;
    expect(mine).toEqual({ review: null, canReview: false });
    const res = await request(app)
      .put(`${API}/user/products/${product._id}/review`)
      .set(bearer(buyer.accessToken))
      .send({ rating: 5 })
      .expect(403);
    expect(res.body.error.code).toBe('REVIEW_NOT_ELIGIBLE');
  });

  it('publishes verified reviews, keeps one per customer, and keeps the product rating in sync', async () => {
    await deliveredOrder(buyer);
    await deliveredOrder(other);
    const B = bearer(buyer.accessToken);
    expect((await request(app).get(`${API}/user/products/${product._id}/review`).set(B).expect(200)).body.data.canReview).toBe(true);

    await request(app).put(`${API}/user/products/${product._id}/review`).set(B).send({ rating: 4, title: 'Good' }).expect(200);
    // Editing replaces the same review rather than adding a second one.
    await request(app)
      .put(`${API}/user/products/${product._id}/review`)
      .set(B)
      .send({ rating: 5, title: 'Excellent product', body: 'Sturdy wheels.' })
      .expect(200);
    await request(app)
      .put(`${API}/user/products/${product._id}/review`)
      .set(bearer(other.accessToken))
      .send({ rating: 4, title: 'Good' })
      .expect(200);

    const list = (await request(app).get(`${API}/public/products/${product._id}/reviews`).expect(200)).body;
    expect(list.data.summary).toEqual({ average: 4.5, count: 2, breakdown: [0, 0, 0, 1, 1] });
    expect(list.data.items.map((r) => r.author).sort()).toEqual(['Bessy P.', 'Pradip P.']);
    expect(list.data.items[0]).toMatchObject({ verified: true });
    expect(list.data.items[0]).not.toHaveProperty('user');
    expect(list.data.items[0].purchasedAt).toBeTruthy();

    const card = (await request(app).get(`${API}/public/products?ids=${product._id}`).expect(200)).body.data[0];
    expect(card.rating).toEqual({ average: 4.5, count: 2 });
    const top = (await request(app).get(`${API}/public/products/${product._id}/reviews?rating=5`).expect(200)).body.data.items;
    expect(top).toHaveLength(1);
  });

  it('lets an admin hide a review, which drops it from the page and the rating', async () => {
    const A = bearer(admin.accessToken);
    const all = (await request(app).get(`${API}/admin/reviews`).set(A).expect(200)).body.data;
    const four = all.find((r) => r.rating === 4);
    expect(four.user.name).toBe('Bessy Parakkal');
    await request(app).patch(`${API}/admin/reviews/${four._id}`).set(A).send({ status: 'hidden', note: 'Off-topic' }).expect(200);

    const list = (await request(app).get(`${API}/public/products/${product._id}/reviews`).expect(200)).body.data;
    expect(list.summary).toMatchObject({ average: 5, count: 1 });
    expect((await Product.findById(product._id).lean()).rating.count).toBe(1);
    await request(app).get(`${API}/admin/reviews`).set(bearer(buyer.accessToken)).expect(401);
  });

  it("attaches the reviewer's own photos, shows them publicly and keeps them across edits", async () => {
    const B = bearer(buyer.accessToken);
    const [a, b] = (
      await upload(app, buyer.accessToken, 'reviews', [
        await testImage({ width: 800, height: 600 }),
        await testImage({ width: 800, height: 600 }),
      ])
    ).body.data;
    // Someone else's upload can't be attached.
    const [foreign] = (await upload(app, other.accessToken, 'reviews', [await testImage({ width: 800, height: 600 })])).body.data;
    const denied = await request(app)
      .put(`${API}/user/products/${product._id}/review`)
      .set(B)
      .send({ rating: 5, images: [{ media: foreign._id }] })
      .expect(403);
    expect(denied.body.error.code).toBe('MEDIA_FORBIDDEN');
    await request(app)
      .put(`${API}/user/products/${product._id}/review`)
      .set(B)
      .send({ rating: 5, images: Array.from({ length: 6 }, () => ({ media: a._id })) })
      .expect(422);

    const saved = (
      await request(app)
        .put(`${API}/user/products/${product._id}/review`)
        .set(B)
        .send({ rating: 5, title: 'With photos', images: [{ media: a._id }, { media: b._id }] })
        .expect(200)
    ).body.data.review;
    expect(saved.images.map((i) => i.url)).toEqual([a.url, b.url]);

    // Editing text without sending images keeps them.
    await request(app).put(`${API}/user/products/${product._id}/review`).set(B).send({ rating: 4, title: 'Still good' }).expect(200);
    const list = (await request(app).get(`${API}/public/products/${product._id}/reviews?withImages=true`).expect(200)).body.data;
    expect(list.items).toHaveLength(1);
    expect(list.items[0].images).toHaveLength(2);
    expect(list.photos.map((p) => p.url)).toEqual([a.url, b.url]);

    await request(app).put(`${API}/user/products/${product._id}/review`).set(B).send({ rating: 4, images: [] }).expect(200);
    expect((await request(app).get(`${API}/public/products/${product._id}/reviews`).expect(200)).body.data.photos).toEqual([]);
  });

  it('deletes your own review', async () => {
    await request(app).delete(`${API}/user/products/${product._id}/review`).set(bearer(buyer.accessToken)).expect(204);
    expect((await request(app).get(`${API}/public/products/${product._id}/reviews`).expect(200)).body.data.summary.count).toBe(0);
  });

  it('serves live store stats and hides numbers too small to reassure', async () => {
    const stats = (await request(app).get(`${API}/public/stats`).expect(200)).body.data;
    expect(stats).toEqual({ products: null, sellers: null, customers: null });
  });
});

const MP4 = Buffer.from('000000206674797069736f6d0000020069736f6d69736f32617663316d703431', 'hex');

describe('review videos, store reviews and the home page', () => {
  it('lets a verified buyer add a clip (upload or YouTube) to a product review, and admins feature it', async () => {
    const B = bearer(buyer.accessToken);
    const clip = (
      await request(app).post(`${API}/user/media/videos?folder=reviews`).set(B).attach('file', MP4, { filename: 'clip.mp4', contentType: 'video/mp4' }).expect(201)
    ).body.data;
    expect(clip).toMatchObject({ source: 'upload' });
    const mine = (
      await request(app)
        .put(`${API}/user/products/${product._id}/review`)
        .set(B)
        .send({ rating: 5, body: 'Sturdy wheels, easy to wring.', videos: [{ media: clip.media }, { url: 'https://youtu.be/dQw4w9WgXcQ' }] })
        .expect(200)
    ).body.data.review;
    expect(mine.videos).toHaveLength(2);
    expect(mine.videos[1]).toMatchObject({ source: 'youtube', embedUrl: expect.stringContaining('youtube-nocookie.com/embed/dQw4w9WgXcQ') });
    // Someone else's upload can't be attached.
    await request(app).put(`${API}/user/products/${product._id}/review`).set(bearer(other.accessToken)).send({ rating: 5, videos: [{ media: clip.media }] }).expect(403);

    const A = bearer(admin.accessToken);
    const [row] = (await request(app).get(`${API}/admin/reviews`).set(A).expect(200)).body.data;
    expect(row.featured).toBe(false);
    expect((await request(app).patch(`${API}/admin/reviews/${row._id}`).set(A).send({ featured: true }).expect(200)).body.data.featured).toBe(true);
    await request(app).patch(`${API}/admin/reviews/${row._id}`).set(A).send({}).expect(422);
  });

  it('takes one store review per customer, held for approval, and re-checks it after edits', async () => {
    const fresh = await otpSignIn(app, { phone: '9700000005', audience: 'user', register: { name: 'Meena Sharma' } });
    const O = bearer(fresh.accessToken);
    expect((await request(app).get(`${API}/user/store-review`).set(O).expect(200)).body.data).toEqual({ review: null });
    const photo = (await upload(app, fresh.accessToken, 'reviews', [await testImage({ width: 800, height: 600 })]).expect(201)).body.data[0];
    const first = (
      await request(app)
        .put(`${API}/user/store-review`)
        .set(O)
        .send({ rating: 5, title: 'Quick delivery', body: 'Ordered spare parts, came in 3 days.', city: 'Meerut', images: [{ media: photo._id }] })
        .expect(200)
    ).body.data.review;
    expect(first).toMatchObject({ status: 'pending', verified: false, author: 'Meena S.', city: 'Meerut', images: [{ url: photo.url }] });

    // Not public until approved.
    expect((await request(app).get(`${API}/public/reviews?kind=store`).expect(200)).body.data).toHaveLength(0);

    const A = bearer(admin.accessToken);
    const list = (await request(app).get(`${API}/admin/reviews/store?status=pending`).set(A).expect(200)).body;
    expect(list.meta.counts).toEqual({ pending: 1 });
    const approved = (await request(app).patch(`${API}/admin/reviews/store/${first._id}`).set(A).send({ status: 'published', featured: true }).expect(200)).body.data;
    expect(approved).toMatchObject({ status: 'published', featured: true });

    const feed = (await request(app).get(`${API}/public/reviews`).expect(200)).body;
    expect(feed.data.map((r) => r.kind).sort()).toEqual(['product', 'store']);
    expect(feed.data[0]).toMatchObject({ featured: true });
    const productRow = feed.data.find((r) => r.kind === 'product');
    expect(productRow).toMatchObject({ author: 'Pradip P.', verified: true, product: { slug: product.slug } });
    expect((await request(app).get(`${API}/public/reviews?withMedia=true&kind=store`).expect(200)).body.data).toHaveLength(1);

    const summary = (await request(app).get(`${API}/public/reviews/summary`).expect(200)).body.data;
    expect(summary).toMatchObject({ count: 2, average: 5, withMedia: 2 });

    // Editing sends it back for approval and off the home page.
    const edited = (await request(app).put(`${API}/user/store-review`).set(O).send({ rating: 4, body: 'Good, packing could be better.' }).expect(200)).body.data.review;
    expect(edited.status).toBe('pending');
    expect(edited.images).toHaveLength(1);
    expect((await request(app).get(`${API}/public/reviews?kind=store`).expect(200)).body.data).toHaveLength(0);

    // Hidden stays hidden however it's edited.
    await request(app).patch(`${API}/admin/reviews/store/${first._id}`).set(A).send({ status: 'hidden', note: 'Spam' }).expect(200);
    expect((await request(app).put(`${API}/user/store-review`).set(O).send({ rating: 5 }).expect(200)).body.data.review.status).toBe('hidden');
  });

  it('marks a store review from a customer with a delivered order as a verified buyer', async () => {
    const review = (await request(app).put(`${API}/user/store-review`).set(bearer(buyer.accessToken)).send({ rating: 4, body: 'Good prices.' }).expect(200)).body.data.review;
    expect(review.verified).toBe(true);
  });

  it('shows featured reviews on the home page, with the overall rating', async () => {
    const { sections } = (await request(app).get(`${API}/public/home`).expect(200)).body.data;
    const block = sections.find((s) => s.kind === 'reviews');
    expect(block.title).toBe('What our customers say');
    expect(block.reviews[0]).toMatchObject({ kind: 'product', featured: true, videos: expect.any(Array) });
    expect(block.summary.count).toBeGreaterThan(0);
    // No articles yet: the blog block is left out.
    expect(sections.some((s) => s.kind === 'blog')).toBe(false);
  });
});
