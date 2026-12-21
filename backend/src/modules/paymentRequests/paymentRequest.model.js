import mongoose, { Schema } from 'mongoose';
import { actorSchema, baseOptions } from '#core/db/schemas.js';

/**
 * open      → waiting for the customer to pay
 * paid      → money received; the receipt is available
 * cancelled → withdrawn by an admin
 * (an open request past expiresAt reads as expired)
 */
export const PAYMENT_REQUEST_STATUSES = ['open', 'paid', 'cancelled'];
export const PAYMENT_REQUEST_DAYS = { default: 7, max: 30 };
/** ₹1 to ₹10,00,000, in paise. */
export const PAYMENT_REQUEST_LIMITS = { min: 100, max: 100_000_000 };

/**
 * A custom amount an admin asks a registered customer to pay (an advance, a balance, a service charge…),
 * shared as a link they pay without signing in. Not an order: it becomes a payment record with a receipt.
 */
const paymentRequestSchema = new Schema(
  {
    // PR-000123: shown to the customer and printed on the receipt.
    number: { type: String, required: true, unique: true },
    // Unguessable; the only thing that grants access to the link.
    token: { type: String, required: true, unique: true },
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    amount: { type: Number, required: true, min: PAYMENT_REQUEST_LIMITS.min, max: PAYMENT_REQUEST_LIMITS.max },
    purpose: { type: String, required: true, trim: true, maxlength: 120 },
    notes: { type: String, trim: true, maxlength: 500 },
    status: { type: String, enum: PAYMENT_REQUEST_STATUSES, default: 'open' },
    expiresAt: { type: Date, required: true },
    createdBy: { type: actorSchema, required: true },
    cancelledAt: Date,
    // The Razorpay order the customer pays against (one per request, reused across attempts).
    providerOrderId: { type: String, index: { unique: true, sparse: true } },
    payment: {
      id: String,
      method: String,
      paidAt: Date,
      lastFailure: { type: String, maxlength: 300 },
    },
  },
  baseOptions,
);

paymentRequestSchema.index({ status: 1, createdAt: -1 });
paymentRequestSchema.index({ user: 1, createdAt: -1 });

export const PaymentRequest = mongoose.models.PaymentRequest ?? mongoose.model('PaymentRequest', paymentRequestSchema);

const counterSchema = new Schema({ _id: String, seq: { type: Number, default: 0 } }, { versionKey: false });
export const PaymentRequestCounter =
  mongoose.models.PaymentRequestCounter ?? mongoose.model('PaymentRequestCounter', counterSchema);

export async function nextPaymentRequestNumber() {
  const c = await PaymentRequestCounter.findOneAndUpdate({ _id: 'payment-request' }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after' });
  return `PR-${String(c.seq).padStart(6, '0')}`;
}
