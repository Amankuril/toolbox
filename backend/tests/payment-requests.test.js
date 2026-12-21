import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hmacSha256 } from '#core/utils/crypto.js';
import { PaymentRequest } from '#modules/paymentRequests/paymentRequest.model.js';
import { createRazorpayProvider } from '#services/payment/providers/razorpay.provider.js';
import { paymentService } from '#services/payment/payment.service.js';
import { settingsService } from '#services/settings/settings.service.js';
import { API, bearer, createAdmin, otpSignIn, startTestApp, stopTestApp } from './helpers.js';

const KEY_SECRET = 'rzp_test_secret';
const WEBHOOK_SECRET = 'whsec_pr';

function fakeRazorpay() {
  const real = createRazorpayProvider({ keyId: 'rzp_test_key', keySecret: KEY_SECRET, webhookSecret: WEBHOOK_SECRET });
  let n = 0;
  const created = [];
  return {
    ...real,
    created,
    async createOrder(input) {
      n += 1;
      created.push(input);
      return { providerOrderId: `order_pr_${n}`, amount: input.amount, currency: input.currency, status: 'created' };
    },
    async fetchPayment(id) {
      return { id, method: 'upi', status: 'captured' };
    },
  };
}

let app;
let admin;
let customer;
let other;
const razorpay = fakeRazorpay();
const A = () => bearer(admin.accessToken);
const tokenOf = (url) => url.split('/payment/')[1];

function webhook(paymentId, orderId, eventId) {
  const body = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: paymentId, order_id: orderId } } } });
  return request(app)
    .post(`${API}/webhooks/razorpay`)
    .set('Content-Type', 'application/json')
    .set('x-razorpay-signature', hmacSha256(WEBHOOK_SECRET, body))
    .set('x-razorpay-event-id', eventId)
    .send(body);
}

beforeAll(async () => {
  app = await startTestApp();
  admin = await createAdmin(app);
  customer = await otpSignIn(app, { phone: '9411000001', audience: 'user', register: { name: 'Ramesh Kumar' } });
  other = await otpSignIn(app, { phone: '9411000002', audience: 'user', register: { name: 'Other' } });
  paymentService.useRazorpay(razorpay);
  await settingsService.update('payments', { razorpayEnabled: true }, { kind: 'system' });
});
afterAll(stopTestApp);

describe('custom payment requests', () => {
  it('admin asks a customer for a custom amount; they pay by link without signing in and get a receipt', async () => {
    const made = await request(app)
      .post(`${API}/admin/payment-requests`)
      .set(A())
      .send({ userId: customer.account._id, amount: 250_000, purpose: 'Advance for tractor rotavator', notes: 'Balance on delivery' })
      .expect(201);
    const pr = made.body.data;
    expect(pr).toMatchObject({ number: 'PR-000001', status: 'open', amount: 250_000, customer: { name: 'Ramesh Kumar', phone: '+919411000001' } });
    expect(pr.url).toMatch(/^https:\/\/shop\.example\.com\/payment\/[\w-]{20,}$/);
    const token = tokenOf(pr.url);

    // The customer's view: no internal ids, phone masked.
    const view = (await request(app).get(`${API}/public/payment-requests/${token}`).expect(200)).body.data;
    expect(view).toMatchObject({ number: 'PR-000001', status: 'open', customerName: 'Ramesh Kumar', amount: 250_000, purpose: 'Advance for tractor rotavator' });
    expect(view.phone).toBe('+••••••••0001');
    expect(view._id).toBeUndefined();

    // Retrying reuses the same gateway order.
    const start = (await request(app).post(`${API}/public/payment-requests/${token}/start`).expect(200)).body.data.payment;
    const again = (await request(app).post(`${API}/public/payment-requests/${token}/start`).expect(200)).body.data.payment;
    expect(again.providerOrderId).toBe(start.providerOrderId);
    expect(start).toMatchObject({ amount: 250_000, currency: 'INR', orderNumber: 'PR-000001' });
    expect(razorpay.created).toHaveLength(1);

    // A forged signature is refused.
    await request(app)
      .post(`${API}/public/payment-requests/${token}/verify`)
      .send({ providerOrderId: start.providerOrderId, paymentId: 'pay_x', signature: 'nope' })
      .expect(400);

    const paymentId = 'pay_pr_1';
    const signature = hmacSha256(KEY_SECRET, `${start.providerOrderId}|${paymentId}`);
    const paid = (await request(app).post(`${API}/public/payment-requests/${token}/verify`).send({ providerOrderId: start.providerOrderId, paymentId, signature }).expect(200)).body.data;
    expect(paid).toMatchObject({ status: 'paid', paymentId });

    // The webhook arriving afterwards changes nothing.
    await webhook(paymentId, start.providerOrderId, 'evt_pr_1').expect(200);
    const stored = await PaymentRequest.findOne({ number: 'PR-000001' }).lean();
    expect(stored).toMatchObject({ status: 'paid', payment: { id: paymentId, method: 'upi' } });

    // Can't pay twice.
    await request(app).post(`${API}/public/payment-requests/${token}/start`).expect(409);

    // Receipt: from the link, the customer's account and the admin panel.
    const pdf = await request(app).get(`${API}/public/payment-requests/${token}/receipt`).expect(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.headers['content-disposition']).toContain('Receipt-PR-000001.pdf');
    const mine = (await request(app).get(`${API}/user/payment-requests`).set(bearer(customer.accessToken)).expect(200)).body;
    expect(mine.data).toHaveLength(1);
    await request(app).get(`${API}/user/payment-requests/${pr._id}/receipt`).set(bearer(customer.accessToken)).expect(200);
    await request(app).get(`${API}/user/payment-requests/${pr._id}/receipt`).set(bearer(other.accessToken)).expect(404);
    await request(app).get(`${API}/admin/payment-requests/${pr._id}/receipt`).set(A()).expect(200);
  });

  it('settles from the webhook alone when the browser never came back', async () => {
    const pr = (await request(app).post(`${API}/admin/payment-requests`).set(A()).send({ userId: customer.account._id, amount: 99_900, purpose: 'Service visit' }).expect(201)).body.data;
    const token = tokenOf(pr.url);
    const start = (await request(app).post(`${API}/public/payment-requests/${token}/start`).expect(200)).body.data.payment;
    await webhook('pay_pr_2', start.providerOrderId, 'evt_pr_2').expect(200);
    expect((await request(app).get(`${API}/public/payment-requests/${token}`).expect(200)).body.data.status).toBe('paid');
  });

  it('lists with filters and totals, cancels open links, and refuses closed or expired ones', async () => {
    const pr = (await request(app).post(`${API}/admin/payment-requests`).set(A()).send({ userId: other.account._id, amount: 50_000, purpose: 'Spare parts', validDays: 3 }).expect(201)).body.data;
    const token = tokenOf(pr.url);

    const list = (await request(app).get(`${API}/admin/payment-requests?status=paid`).set(A()).expect(200)).body;
    expect(list.data).toHaveLength(2);
    expect(list.meta.summary).toMatchObject({ received: 349_900, paidCount: 2, pending: 50_000, openCount: 1 });
    expect((await request(app).get(`${API}/admin/payment-requests?q=Other`).set(A()).expect(200)).body.data).toHaveLength(1);
    expect((await request(app).get(`${API}/admin/payment-requests?q=PR-000003`).set(A()).expect(200)).body.data).toHaveLength(1);

    await request(app).post(`${API}/admin/payment-requests/${pr._id}/cancel`).set(A()).expect(200);
    await request(app).post(`${API}/admin/payment-requests/${pr._id}/cancel`).set(A()).expect(409);
    await request(app).post(`${API}/public/payment-requests/${token}/start`).expect(422);
    // Cancelled requests stay out of the customer's account.
    expect((await request(app).get(`${API}/user/payment-requests`).set(bearer(other.accessToken)).expect(200)).body.data).toHaveLength(0);

    const late = (await request(app).post(`${API}/admin/payment-requests`).set(A()).send({ userId: other.account._id, amount: 10_000, purpose: 'Late' }).expect(201)).body.data;
    await PaymentRequest.updateOne({ _id: late._id }, { expiresAt: new Date(Date.now() - 1000) });
    expect((await request(app).get(`${API}/public/payment-requests/${tokenOf(late.url)}`).expect(200)).body.data.status).toBe('expired');
    await request(app).post(`${API}/public/payment-requests/${tokenOf(late.url)}/start`).expect(422);
    await request(app).get(`${API}/public/payment-requests/${tokenOf(late.url)}/receipt`).expect(422);
  });

  it('validates the amount and the customer', async () => {
    await request(app).post(`${API}/admin/payment-requests`).set(A()).send({ userId: customer.account._id, amount: 50, purpose: 'Too small' }).expect(422);
    await request(app).post(`${API}/admin/payment-requests`).set(A()).send({ userId: customer.account._id, amount: 1000 }).expect(422);
    await request(app).post(`${API}/admin/payment-requests`).set(A()).send({ userId: '64b000000000000000000000', amount: 1000, purpose: 'x' }).expect(404);
    await request(app).get(`${API}/public/payment-requests/not-a-real-token-at-all`).expect(404);
    // Customers can't reach the admin routes.
    await request(app).get(`${API}/admin/payment-requests`).set(bearer(customer.accessToken)).expect(401);
  });
});
