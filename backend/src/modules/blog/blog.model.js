import mongoose, { Schema } from 'mongoose';
import { actorSchema, baseOptions } from '#core/db/schemas.js';

export const BLOG_STATUSES = ['draft', 'published'];
export const BLOCK_TYPES = ['text', 'image', 'video', 'quote'];
export const BLOG_LIMITS = { blocks: 80, text: 20_000, tags: 10, products: 8 };

const imageRefSchema = new Schema({ media: { type: Schema.Types.ObjectId, ref: 'Media' }, url: String, alt: String }, { _id: false });
const videoSchema = new Schema(
  {
    source: { type: String, enum: ['upload', 'youtube', 'vimeo'] },
    media: { type: Schema.Types.ObjectId, ref: 'Media' },
    url: String,
    embedUrl: String,
    thumbnailUrl: String,
    title: String,
  },
  { _id: false },
);

/**
 * One piece of the article, in order:
 *   text  → light formatting (frontend ui/RichText.jsx): "## " headings, "- " lists, **bold**, [links](/p/…)
 *   image → a photo with an optional caption
 *   video → an uploaded file or a YouTube/Vimeo embed
 *   quote → a pull quote with an optional source
 * Never HTML, so nothing an admin pastes can inject markup.
 */
const blockSchema = new Schema(
  {
    type: { type: String, enum: BLOCK_TYPES, required: true },
    text: { type: String, trim: true, maxlength: BLOG_LIMITS.text },
    image: imageRefSchema,
    video: videoSchema,
    caption: { type: String, trim: true, maxlength: 300 },
    cite: { type: String, trim: true, maxlength: 120 },
  },
  { _id: false },
);

/** An article written in the admin panel, published at /blog/:slug. */
const blogPostSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 160 },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    excerpt: { type: String, trim: true, maxlength: 300 },
    cover: imageRefSchema,
    blocks: { type: [blockSchema], default: [] },
    category: { type: String, trim: true, maxlength: 60 },
    tags: { type: [String], default: [] },
    authorName: { type: String, trim: true, maxlength: 80 },
    // Shop the article: products shown under it (and linked for search engines).
    products: [{ type: Schema.Types.ObjectId, ref: 'Product' }],
    status: { type: String, enum: BLOG_STATUSES, default: 'draft' },
    featured: { type: Boolean, default: false },
    publishedAt: Date,
    readingMinutes: { type: Number, default: 1 },
    views: { type: Number, default: 0 },
    seo: {
      title: { type: String, trim: true, maxlength: 160 },
      description: { type: String, trim: true, maxlength: 320 },
    },
    createdBy: actorSchema,
    updatedBy: actorSchema,
  },
  baseOptions,
);

blogPostSchema.index({ status: 1, publishedAt: -1 });
blogPostSchema.index({ status: 1, category: 1, publishedAt: -1 });
blogPostSchema.index({ status: 1, tags: 1, publishedAt: -1 });
blogPostSchema.index({ title: 'text', excerpt: 'text', tags: 'text' }, { weights: { title: 5, tags: 3, excerpt: 1 }, name: 'blog_text' });

export const BlogPost = mongoose.models.BlogPost ?? mongoose.model('BlogPost', blogPostSchema);
