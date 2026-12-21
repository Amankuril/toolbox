import { Router } from 'express';
import { z } from 'zod';
import { rateLimit } from '#core/middlewares/rateLimit.js';
import { validate } from '#core/middlewares/validate.js';
import { paginationQuery } from '#core/utils/pagination.js';
import { created, ok } from '#core/utils/response.js';
import { idParams, nonEmpty, objectId, optionalText } from '#core/validation/common.js';
import { actorOf } from '#modules/auth/auth.middleware.js';
import { PAYMENT_REQUEST_DAYS, PAYMENT_REQUEST_LIMITS, PAYMENT_REQUEST_STATUSES } from './paymentRequest.model.js';
import { paymentRequestService } from './paymentRequest.service.js';

function sendPdf(res, { filename, pdf }) {
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'private, no-store' });
  res.send(pdf);
}

const pdfLimit = rateLimit({ keyPrefix: 'receipt-pdf', points: 30, duration: 60 });

const createBody = z.object({
  userId: objectId,
  // Paise.
  amount: z
    .number()
    .int()
    .min(PAYMENT_REQUEST_LIMITS.min, 'The amount must be at least ₹1')
    .max(PAYMENT_REQUEST_LIMITS.max, 'The amount can be at most ₹10,00,000'),
  purpose: nonEmpty(120),
  notes: optionalText(500),
  validDays: z.number().int().min(1).max(PAYMENT_REQUEST_DAYS.max).optional(),
});

const listQuery = z.object({
  ...paginationQuery,
  status: z.enum([...PAYMENT_REQUEST_STATUSES, 'expired']).optional(),
  q: z.string().trim().max(100).optional(),
  userId: objectId.optional(),
});

/** Mounted at /admin/payment-requests. */
export const adminPaymentRequestRoutes = Router()
  .get('/', validate({ query: listQuery }), async (req, res) => {
    const { items, meta } = await paymentRequestService.list(req.query);
    ok(res, items, meta);
  })
  .post('/', validate({ body: createBody }), async (req, res) => created(res, await paymentRequestService.create(req.body, actorOf(req))))
  .post('/:id/cancel', validate({ params: idParams }), async (req, res) => ok(res, await paymentRequestService.cancel(req.params.id)))
  .get('/:id/receipt', pdfLimit, validate({ params: idParams }), async (req, res) => sendPdf(res, await paymentRequestService.receipt(req.params.id)));

/** Mounted at /user/payment-requests: the signed-in customer's own. */
export const userPaymentRequestRoutes = Router()
  .get('/', validate({ query: z.object(paginationQuery) }), async (req, res) => {
    const { items, meta } = await paymentRequestService.listMine(req.auth.id, req.query);
    ok(res, items, meta);
  })
  .get('/:id/receipt', pdfLimit, validate({ params: idParams }), async (req, res) =>
    sendPdf(res, await paymentRequestService.receipt(req.params.id, { userId: req.auth.id })),
  );

const tokenParams = z.object({ token: z.string().trim().min(16).max(64) });
const payLimit = rateLimit({ keyPrefix: 'payment-request', points: 30, duration: 60 });

/** Mounted at /public/payment-requests: the customer's side of the link, no sign-in. */
export const publicPaymentRequestRoutes = Router()
  .use(payLimit)
  .get('/:token', validate({ params: tokenParams }), async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    ok(res, await paymentRequestService.publicView(req.params.token));
  })
  .get('/:token/receipt', validate({ params: tokenParams }), async (req, res) => sendPdf(res, await paymentRequestService.receiptByToken(req.params.token)))
  .post('/:token/start', validate({ params: tokenParams }), async (req, res) => ok(res, await paymentRequestService.startPayment(req.params.token)))
  .post(
    '/:token/verify',
    validate({
      params: tokenParams,
      body: z.object({
        providerOrderId: z.string().trim().min(1).max(100),
        paymentId: z.string().trim().min(1).max(100),
        signature: z.string().trim().min(1).max(200),
      }),
    }),
    async (req, res) => ok(res, await paymentRequestService.verifyPayment(req.params.token, req.body)),
  )
  .post('/:token/failed', validate({ params: tokenParams, body: z.object({ reason: optionalText(300) }) }), async (req, res) => {
    await paymentRequestService.paymentFailed(req.params.token, req.body.reason);
    ok(res, { recorded: true });
  });
