import mongoose, { Schema } from 'mongoose';
import { baseOptions } from '#core/db/schemas.js';
import { MAX_REVIEW_IMAGES, reviewVideoSchema } from './review.model.js';

/**
 * pending   → waiting for an admin (new, or edited after publishing)
 * published → on the reviews page (and the home page when featured)
 * hidden    → removed by an admin; the customer can't re-publish it by editing
 */
export const STORE_REVIEW_STATUSES = ['pending', 'published', 'hidden'];

/** A customer's review of the store as a whole (service, delivery, support), one per customer. */
const storeReviewSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    rating: { type: Number, required: true, min: 1, max: 5 },
    title: { type: String, trim: true, maxlength: 120 },
    body: { type: String, trim: true, maxlength: 2000 },
    images: {
      type: [{ _id: false, media: { type: Schema.Types.ObjectId, ref: 'Media' }, url: String, alt: String }],
      default: [],
      validate: [(v) => v.length <= MAX_REVIEW_IMAGES, 'Too many photos'],
    },
    videos: { type: [reviewVideoSchema], default: [] },
    // City shown next to the name ("Ravi K., Meerut"), optional.
    city: { type: String, trim: true, maxlength: 60 },
    // Set when the customer had a delivered order at the time of writing.
    verifiedBuyer: { type: Boolean, default: false },
    status: { type: String, enum: STORE_REVIEW_STATUSES, default: 'pending' },
    featured: { type: Boolean, default: false },
    publishedAt: Date,
    moderation: {
      note: { type: String, trim: true, maxlength: 500 },
      at: Date,
      by: { type: Schema.Types.ObjectId, ref: 'Admin' },
    },
  },
  baseOptions,
);

storeReviewSchema.index({ status: 1, featured: -1, publishedAt: -1 });
storeReviewSchema.index({ status: 1, createdAt: -1 });

export const StoreReview = mongoose.models.StoreReview ?? mongoose.model('StoreReview', storeReviewSchema);
