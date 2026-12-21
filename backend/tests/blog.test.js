import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BlogPost } from '#modules/blog/blog.model.js';
import { Setting } from '#modules/settings/setting.model.js';
import { settingsService } from '#services/settings/settings.service.js';
import { API, bearer, createAdmin, startTestApp, stopTestApp, testImage, upload } from './helpers.js';

let app;
let admin;
const A = () => bearer(admin.accessToken);
const MP4 = Buffer.from('000000206674797069736f6d0000020069736f6d69736f32617663316d703431', 'hex');

beforeAll(async () => {
  app = await startTestApp();
  admin = await createAdmin(app);
});
afterAll(stopTestApp);

describe('blog', () => {
  let post;

  it('admin writes an article with photos, a video and a quote; drafts stay private', async () => {
    const [cover, photo] = (await upload(app, admin.accessToken, 'blog', [await testImage({ width: 1600, height: 900 }), await testImage({ width: 800, height: 600, color: '#2f9e44' })]).expect(201)).body.data;
    const clip = (await request(app).post(`${API}/admin/media/videos?folder=blog`).set(A()).attach('file', MP4, { filename: 'demo.mp4', contentType: 'video/mp4' }).expect(201)).body.data;

    post = (
      await request(app)
        .post(`${API}/admin/blog`)
        .set(A())
        .send({
          title: 'How to choose a power tiller for a small farm',
          cover: { media: cover._id, alt: 'Power tiller in a field' },
          category: 'Buying guides',
          tags: ['Tillers', 'tillers', ' Farming '],
          authorName: 'ToolsHub team',
          blocks: [
            { type: 'text', text: '## Engine size\n\nMost **small farms** need 6–9 HP. See [our tillers](/c/tillers).\n\n- Petrol\n- Diesel' },
            { type: 'image', image: { media: photo._id, alt: 'Tiller blades' }, caption: 'Rotary blades up close' },
            { type: 'video', video: { media: clip.media } },
            { type: 'video', video: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }, caption: 'Field demo' },
            { type: 'quote', text: 'Buy for the soil you have.', cite: 'A farmer in Meerut' },
            { type: 'text', text: '   ' },
          ],
        })
        .expect(201)
    ).body.data;
    expect(post).toMatchObject({ slug: 'how-to-choose-a-power-tiller-for-a-small-farm', status: 'draft', tags: ['Tillers', 'Farming'], readingMinutes: 1 });
    expect(post.blocks.map((b) => b.type)).toEqual(['text', 'image', 'video', 'video', 'quote']);
    expect(post.blocks[3].video).toMatchObject({ source: 'youtube' });
    expect(post.excerpt).toBe('');

    await request(app).get(`${API}/public/blog/${post.slug}`).expect(404);
    expect((await request(app).get(`${API}/public/blog`).expect(200)).body.data).toHaveLength(0);
  });

  it('publishes, lists by category and tag, searches and counts views', async () => {
    const published = (await request(app).patch(`${API}/admin/blog/${post._id}`).set(A()).send({ status: 'published', featured: true }).expect(200)).body.data;
    expect(published.publishedAt).toBeTruthy();
    // A second post in another category, and a scheduled one that isn't live yet.
    await request(app).post(`${API}/admin/blog`).set(A()).send({ title: 'Caring for chainsaw chains', category: 'Maintenance', status: 'published', blocks: [{ type: 'text', text: 'Sharpen every few hours of cutting.' }] }).expect(201);
    await request(app).post(`${API}/admin/blog`).set(A()).send({ title: 'Coming soon', status: 'published', publishedAt: new Date(Date.now() + 86_400_000).toISOString() }).expect(201);

    const list = (await request(app).get(`${API}/public/blog`).expect(200)).body;
    expect(list.data.map((p) => p.title)).toEqual(['How to choose a power tiller for a small farm', 'Caring for chainsaw chains']);
    expect(list.data[0].excerpt).toBe('Most small farms need 6–9 HP. See our tillers.');
    expect(list.data[0].blocks).toBeUndefined();

    expect((await request(app).get(`${API}/public/blog/categories`).expect(200)).body.data).toEqual([
      { name: 'Buying guides', count: 1, slug: 'buying-guides' },
      { name: 'Maintenance', count: 1, slug: 'maintenance' },
    ]);
    expect((await request(app).get(`${API}/public/blog?category=maintenance`).expect(200)).body.data).toHaveLength(1);
    expect((await request(app).get(`${API}/public/blog?tag=tillers`).expect(200)).body.data).toHaveLength(1);
    expect((await request(app).get(`${API}/public/blog?q=chainsaw`).expect(200)).body.data[0].title).toBe('Caring for chainsaw chains');

    const article = (await request(app).get(`${API}/public/blog/${post.slug}`).expect(200)).body.data;
    expect(article.blocks).toHaveLength(5);
    expect(article.related.map((r) => r.title)).toEqual(['Caring for chainsaw chains']);
    await new Promise((r) => setTimeout(r, 50));
    expect((await BlogPost.findById(post._id).lean()).views).toBe(1);
  });

  it('rejects a taken web address and non-video links', async () => {
    const other = (await request(app).get(`${API}/admin/blog?q=chainsaw`).set(A()).expect(200)).body.data[0];
    await request(app).patch(`${API}/admin/blog/${other._id}`).set(A()).send({ slug: post.slug }).expect(409);
    await request(app)
      .patch(`${API}/admin/blog/${other._id}`)
      .set(A())
      .send({ blocks: [{ type: 'video', video: { url: 'https://example.com/clip' } }] })
      .expect(422);
    await request(app).post(`${API}/admin/blog`).set(A()).send({ title: '', status: 'published' }).expect(422);
  });

  it('shows the newest articles on the home page and in the sitemap, with an Article page for crawlers', async () => {
    const { sections } = (await request(app).get(`${API}/public/home`).expect(200)).body.data;
    const blog = sections.find((s) => s.kind === 'blog');
    expect(blog.posts.map((p) => p.title)).toEqual(['How to choose a power tiller for a small farm', 'Caring for chainsaw chains']);

    const sitemap = (await request(app).get('/sitemap.xml').expect(200)).text;
    expect(sitemap).toContain(`/blog/${post.slug}</loc>`);
    expect(sitemap).toContain('/blog</loc>');

    const html = (await request(app).get(`/blog/${post.slug}`).expect(200)).text;
    expect(html).toContain('<title data-ssr>How to choose a power tiller for a small farm');
    expect(html).toContain('"@type":"BlogPosting"');
    expect(html).toContain('<a href="/c/tillers">our tillers</a>');
    const index = (await request(app).get('/blog').expect(200)).text;
    expect(index).toContain('How to choose a power tiller for a small farm');
    await request(app).get('/blog/no-such-article').expect(404);
  });

  it('deletes an article', async () => {
    await request(app).delete(`${API}/admin/blog/${post._id}`).set(A()).expect(200);
    await request(app).get(`${API}/public/blog/${post.slug}`).expect(404);
  });
});

describe('home layout upgrade', () => {
  it('slots new blocks into a layout saved before they existed, once', async () => {
    const old = ['parts-finder', 'featured', 'stats', 'how-it-works', 'sell'].map((id) => ({
      id,
      kind: { 'parts-finder': 'partsFinder', featured: 'products', stats: 'stats', 'how-it-works': 'howItWorks', sell: 'sellCta' }[id],
      enabled: true,
      title: '',
      subtitle: '',
      source: 'featured',
      category: null,
      rows: 1,
      shuffle: true,
      count: 3,
    }));
    await Setting.findOneAndUpdate({ key: 'homepage' }, { value: { sections: old } }, { upsert: true });
    settingsService.invalidate();

    const layout = (await request(app).get(`${API}/admin/home-sections`).set(A()).expect(200)).body.data;
    expect(layout.sections.map((s) => s.id)).toEqual(['parts-finder', 'featured', 'stats', 'reviews', 'how-it-works', 'blog', 'sell']);

    // Removing one and saving keeps it removed.
    await request(app)
      .put(`${API}/admin/home-sections`)
      .set(A())
      .send({ sections: layout.sections.filter((s) => s.kind !== 'reviews') })
      .expect(200);
    const after = (await request(app).get(`${API}/admin/home-sections`).set(A()).expect(200)).body.data;
    expect(after.sections.map((s) => s.kind)).not.toContain('reviews');
  });
});
