import crypto from 'node:crypto';
import { env } from '#config/env.js';
import { logger } from '#config/logger.js';
import { ApiError } from '#core/errors/ApiError.js';
import { withLock } from '#core/utils/lock.js';
import { paginate } from '#core/utils/pagination.js';
import { escapeRegex } from '#core/utils/strings.js';
import { User } from '#modules/users/user.model.js';
import { paymentService } from '#services/payment/payment.service.js';
import { renderPaymentReceiptPdf } from './paymentRequest.pdf.js';
import { nextPaymentRequestNumber, PAYMENT_REQUEST_DAYS, PaymentRequest } from './paymentRequest.model.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const USER_FIELDS = 'name phone email status';

export const paymentRequestUrl = (token) => `${env.PUBLIC_APP_URL}/payment/${token}`;

/** open past its expiry reads as expired. */
const stateOf = (r) => (r.status === 'open' && r.expiresAt < new Date() ? 'expired' : r.status);

function serialize(r) {
  return {
    _id: r._id,
    number: r.number,
    url: paymentRequestUrl(r.token),
    status: stateOf(r),
    customer: r.user?.name ? { _id: r.user._id, name: r.user.name, phone: r.user.phone ?? null, email: r.user.email ?? null } : { _id: r.user },
    amount: r.amount,
    purpose: r.purpose,
    notes: r.notes ?? null,
    expiresAt: r.expiresAt,
    paidAt: r.payment?.paidAt ?? null,
    paymentId: r.payment?.id ?? null,
    paymentMethod: r.payment?.method ?? null,
    createdAt: r.createdAt,
  };
}

/** What the customer sees on the link: no internal ids, the phone masked. */
function serializePublic(r) {
  const state = stateOf(r);
  return {
    number: r.number,
    status: state,
    customerName: r.user?.name ?? null,
    phone: r.user?.phone ? r.user.phone.replace(/\d(?=\d{4})/g, '•') : null,
    amount: r.amount,
    purpose: r.purpose,
    notes: r.notes ?? null,
    expiresAt: r.expiresAt,
    paidAt: r.payment?.paidAt ?? null,
    paymentId: state === 'paid' ? (r.payment?.id ?? null) : null,
  };
}

async function byToken(token) {
  const r = await PaymentRequest.findOne({ token }).populate('user', USER_FIELDS).lean();
  if (!r) throw ApiError.notFound('This payment link is not valid', { code: 'PAYMENT_REQUEST_NOT_FOUND' });
  return r;
}

function assertPayable(r) {
  const state = stateOf(r);
  if (state === 'paid') throw ApiError.conflict('This payment has already been received.', { code: 'PAYMENT_REQUEST_PAID' });
  if (state !== 'open') throw ApiError.unprocessable(`This payment link has ${state === 'expired' ? 'expired' : 'been cancelled'}.`, { code: 'PAYMENT_REQUEST_CLOSED' });
}

export const paymentRequestService = {
  /* ───────────── Admin ───────────── */

  async create({ userId, amount, purpose, notes, validDays = PAYMENT_REQUEST_DAYS.default }, actor) {
    await paymentService.requireOnlineProvider();
    const user = await User.findById(userId).select(USER_FIELDS).lean();
    if (!user) throw ApiError.notFound('Customer not found');
    if (user.status === 'blocked') throw ApiError.unprocessable('This customer is blocked.', { code: 'ACCOUNT_BLOCKED' });

    const doc = await PaymentRequest.create({
      number: await nextPaymentRequestNumber(),
      token: crypto.randomBytes(18).toString('base64url'),
      user: user._id,
      amount,
      purpose,
      notes,
      expiresAt: new Date(Date.now() + validDays * DAY_MS),
      createdBy: actor,
    });
    logger.info({ requestId: doc._id, number: doc.number, amount }, 'Payment request created');
    return serialize({ ...doc.toObject(), user });
  },

  async list({ page, limit, status, q, userId }) {
    const filter = {};
    const now = new Date();
    if (status === 'expired') Object.assign(filter, { status: 'open', expiresAt: { $lt: now } });
    else if (status === 'open') Object.assign(filter, { status: 'open', expiresAt: { $gte: now } });
    else if (status) filter.status = status;
    if (userId) filter.user = userId;
    if (q) {
      const rx = new RegExp(escapeRegex(q), 'i');
      const digits = q.replace(/\D/g, '');
      const users = await User.find({ $or: [{ name: rx }, ...(digits.length >= 4 ? [{ phone: new RegExp(escapeRegex(digits)) }] : [])] })
        .select('_id')
        .limit(200)
        .lean();
      filter.$or = [{ number: rx }, { purpose: rx }, { user: { $in: users.map((u) => u._id) } }];
    }
    const { items, meta } = await paginate(PaymentRequest, filter, { page, limit, populate: { path: 'user', select: USER_FIELDS } });
    // Totals for the summary cards (all time).
    const [sums] = await PaymentRequest.aggregate([
      { $group: { _id: null, received: { $sum: { $cond: [{ $eq: ['$status', 'paid'] }, '$amount', 0] } }, paidCount: { $sum: { $cond: [{ $eq: ['$status', 'paid'] }, 1, 0] } }, pending: { $sum: { $cond: [{ $and: [{ $eq: ['$status', 'open'] }, { $gte: ['$expiresAt', now] }] }, '$amount', 0] } }, openCount: { $sum: { $cond: [{ $and: [{ $eq: ['$status', 'open'] }, { $gte: ['$expiresAt', now] }] }, 1, 0] } } } },
    ]);
    return { items: items.map(serialize), meta: { ...meta, summary: { received: sums?.received ?? 0, paidCount: sums?.paidCount ?? 0, pending: sums?.pending ?? 0, openCount: sums?.openCount ?? 0 } } };
  },

  async cancel(id) {
    const r = await PaymentRequest.findOneAndUpdate({ _id: id, status: 'open' }, { status: 'cancelled', cancelledAt: new Date() }, { returnDocument: 'after' })
      .populate('user', USER_FIELDS)
      .lean();
    if (!r) {
      if (!(await PaymentRequest.exists({ _id: id }))) throw ApiError.notFound('Payment request not found');
      throw ApiError.conflict('Only an unpaid link can be cancelled.', { code: 'PAYMENT_REQUEST_NOT_OPEN' });
    }
    return serialize(r);
  },

  /** The receipt PDF; `userId` limits it to that customer's own requests. */
  async receipt(id, { userId } = {}) {
    const r = await PaymentRequest.findOne({ _id: id, ...(userId ? { user: userId } : {}) })
      .populate('user', USER_FIELDS)
      .lean();
    if (!r) throw ApiError.notFound('Payment not found');
    if (r.status !== 'paid') throw ApiError.unprocessable('The receipt is available once the payment is received.', { code: 'PAYMENT_REQUEST_NOT_PAID' });
    return { filename: `Receipt-${r.number}.pdf`, pdf: await renderPaymentReceiptPdf(r) };
  },

  /* ───────────── Customer (signed in) ───────────── */

  async listMine(userId, { page, limit }) {
    // Cancelled requests were withdrawn before they reached the customer's attention: keep them out.
    const { items, meta } = await paginate(PaymentRequest, { user: userId, status: { $ne: 'cancelled' } }, { page, limit, populate: { path: 'user', select: USER_FIELDS } });
    return { items: items.map(serialize), meta };
  },

  /* ───────────── Public link (no sign-in) ───────────── */

  async publicView(token) {
    return serializePublic(await byToken(token));
  },

  async receiptByToken(token) {
    const r = await byToken(token);
    if (r.status !== 'paid') throw ApiError.unprocessable('The receipt is available once the payment is received.', { code: 'PAYMENT_REQUEST_NOT_PAID' });
    return { filename: `Receipt-${r.number}.pdf`, pdf: await renderPaymentReceiptPdf(r) };
  },

  /** Razorpay Checkout payload. One gateway order per request, reused if the customer retries. */
  startPayment(token) {
    return withLock(`payment-request:${token}`, async () => {
      const r = await byToken(token);
      assertPayable(r);
      const provider = await paymentService.requireOnlineProvider();
      let providerOrderId = r.providerOrderId;
      if (!providerOrderId) {
        const order = await provider.createOrder({
          amount: r.amount,
          currency: 'INR',
          receipt: r.number,
          notes: { purpose: 'payment_request', number: r.number, userId: String(r.user._id) },
        });
        providerOrderId = order.providerOrderId;
        await PaymentRequest.updateOne({ _id: r._id }, { providerOrderId });
      }
      return {
        payment: {
          provider: 'razorpay',
          keyId: provider.publicKey,
          providerOrderId,
          amount: r.amount,
          currency: 'INR',
          orderNumber: r.number,
          prefill: { name: r.user.name, contact: r.user.phone ?? undefined, email: r.user.email ?? undefined },
        },
      };
    }, { waitMs: 10_000 });
  },

  async verifyPayment(token, { providerOrderId, paymentId, signature }) {
    const r = await byToken(token);
    if (!r.providerOrderId || r.providerOrderId !== providerOrderId) throw ApiError.badRequest('This payment does not belong to this link.', { code: 'PAYMENT_MISMATCH' });
    const provider = paymentService.webhookProvider('razorpay');
    if (!provider?.verifyCheckoutSignature({ providerOrderId, paymentId, signature })) {
      throw ApiError.badRequest('Payment verification failed. If money was deducted it will be confirmed automatically.', { code: 'PAYMENT_VERIFICATION_FAILED' });
    }
    await this.settle(providerOrderId, paymentId);
    return serializePublic(await byToken(token));
  },

  async paymentFailed(token, reason) {
    await PaymentRequest.updateOne({ token, status: 'open' }, { 'payment.lastFailure': reason?.slice(0, 300) ?? 'Payment not completed' });
  },

  /**
   * Money arrived (checkout callback or webhook): mark it paid once. True when it was one of ours.
   * A link cancelled or expired while the customer was paying is still marked paid: the money is in.
   */
  async settle(providerOrderId, paymentId) {
    const r = await PaymentRequest.findOneAndUpdate(
      { providerOrderId, status: { $ne: 'paid' } },
      { status: 'paid', 'payment.id': paymentId, 'payment.paidAt': new Date(), $unset: { 'payment.lastFailure': 1 } },
      { returnDocument: 'after' },
    ).lean();
    if (!r) return Boolean(await PaymentRequest.exists({ providerOrderId }));
    logger.info({ requestId: r._id, number: r.number, amount: r.amount }, 'Payment request paid');
    // Best effort: the method (UPI, card…) for the receipt.
    try {
      const p = paymentId ? await paymentService.webhookProvider('razorpay')?.fetchPayment(paymentId) : null;
      if (p?.method) await PaymentRequest.updateOne({ _id: r._id }, { 'payment.method': p.method });
    } catch (err) {
      logger.warn({ err, requestId: r._id }, 'Could not fetch the payment method');
    }
    return true;
  },
};

// Gateway events for these aren't orders: let the payment service hand them over.
paymentService.useUnknownOrderHandler((providerOrderId, paymentId) => paymentRequestService.settle(providerOrderId, paymentId));
