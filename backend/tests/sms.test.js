import http from 'node:http';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createSmsIndiaHubProvider, parseSmsIndiaHubResponse } from '#services/sms/providers/smsindiahub.provider.js';
import { smsService } from '#services/sms/sms.service.js';
import { API, startTestApp, stopTestApp } from './helpers.js';

const BASE = 'https://cloud.smsindiahub.in/vendorsms/pushsms.aspx';

function provider(reply, seen = {}) {
  return createSmsIndiaHubProvider({
    baseUrl: BASE,
    apiKey: 'KEY123',
    senderId: 'DKNWLH',
    fetchImpl: async (url) => {
      seen.url = new URL(url);
      return new Response(reply.body, { status: reply.status ?? 200 });
    },
  });
}

describe('SMSIndiaHub provider', () => {
  it('sends the pushsms parameters with the DLT template id', async () => {
    const seen = {};
    const res = await provider(
      { body: '{"ErrorCode":"000","ErrorMessage":"Done","JobId":"77","MessageData":[{"MessageId":"m-1"}]}' },
      seen,
    ).send({
      to: '+917974161582',
      text: 'Welcome to Toolshubs. Your login OTP is 123456. Please do not share this OTP with anyone.DKNWLH',
      templateId: '1077353780027406628',
    });
    expect(res).toMatchObject({ provider: 'smsindiahub', messageId: 'm-1' });
    expect(seen.url.origin + seen.url.pathname).toBe(BASE);
    expect(Object.fromEntries(seen.url.searchParams)).toEqual({
      APIKey: 'KEY123',
      sid: 'DKNWLH',
      msisdn: '917974161582',
      msg: 'Welcome to Toolshubs. Your login OTP is 123456. Please do not share this OTP with anyone.DKNWLH',
      gwid: '2',
      fl: '0',
      DLT_TE_ID: '1077353780027406628',
    });
  });

  it('treats HTTP 200 failures (JSON codes and plain text) as failures', async () => {
    const mismatch = await provider({ body: '{"ErrorCode":"006","ErrorMessage":"Invalid template"}' })
      .send({ to: '+919800000000', text: 'x' })
      .catch((e) => e);
    expect(mismatch).toMatchObject({ code: 'SMS_SEND_FAILED' });
    expect(mismatch.cause.message).toContain('DLT template mismatch');
    const text = await provider({ body: 'Failed#Parameter Missing' })
      .send({ to: '+919800000000', text: 'x' })
      .catch((e) => e);
    expect(text.code).toBe('SMS_SEND_FAILED');
    expect(parseSmsIndiaHubResponse(500, 'oops')).toMatchObject({ ok: false, code: 'HTTP_500' });
    expect(parseSmsIndiaHubResponse(200, 'Sent.')).toMatchObject({ ok: false, code: 'TEXT' });
    expect(parseSmsIndiaHubResponse(502, '{"ErrorCode":"000"}')).toMatchObject({ ok: false, code: 'HTTP_502' });
  });

  it('refuses to start without an API key or sender id', () => {
    expect(() => createSmsIndiaHubProvider({ baseUrl: BASE, senderId: 'DKNWLH' })).toThrow(/apiKey/);
  });
});

describe('SMS relay (Cloudflare Worker)', () => {
  const original = smsService.provider;
  let app;
  let server;
  beforeAll(async () => {
    app = await startTestApp();
  });
  afterAll(stopTestApp);
  afterEach(async () => {
    smsService.useProvider(original);
    server?.closeAllConnections();
    await new Promise((done) => (server ? server.close(done) : done()));
    server = undefined;
  });

  /** A local stand-in for the Worker, reached over real HTTP. */
  async function relay(handler, options = {}) {
    const seen = [];
    server = http.createServer((req, res) => {
      seen.push(new URL(req.url, 'http://relay'));
      handler(res);
    });
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    return { seen, provider: createSmsIndiaHubProvider({ baseUrl, apiKey: 'KEY123', senderId: 'DKNWLH', ...options }) };
  }
  const reply = (status, body) => (res) => res.writeHead(status).end(body);

  it('calls the pushsms path on the relay with 91 + the last 10 digits', async () => {
    const { seen, provider: sms } = await relay(reply(200, '{"ErrorCode":"000"}'));
    await sms.send({ to: '9123456789', text: 'x' });
    await sms.send({ to: '+919123456789', text: 'x' });
    expect(seen.map((u) => [u.pathname, u.searchParams.get('msisdn')])).toEqual([
      ['/vendorsms/pushsms.aspx', '919123456789'],
      ['/vendorsms/pushsms.aspx', '919123456789'],
    ]);
  });

  it.each([
    ['another error code', reply(200, '{"ErrorCode":"021","ErrorMessage":"x"}'), 'SMS_SEND_FAILED'],
    ['plain text', reply(200, 'Failed#Parameter Missing'), 'SMS_SEND_FAILED'],
    ['HTTP 403', reply(403, 'Forbidden: 203.0.113.10'), 'SMS_SEND_FAILED'],
    ['a timeout', () => {}, 'SMS_UNREACHABLE'],
  ])('tells the app the OTP was not sent on %s, without retrying or leaking', async (_name, handler, code) => {
    const { seen, provider: sms } = await relay(handler, { timeoutMs: 300 });
    let failure;
    smsService.useProvider({
      name: 'relay',
      send: (msg) =>
        sms.send(msg).catch((err) => {
          failure = err;
          throw err;
        }),
    });
    const res = await request(app).post(`${API}/auth/otp/send`).send({ phone: '9123456789', audience: 'user' }).expect(503);
    expect(res.body.error).toMatchObject({ code, message: 'We could not send the OTP. Please try again.' });
    expect(seen).toHaveLength(1);
    expect(failure.cause.message).toContain('6789');
    expect(failure.cause.message).not.toMatch(/KEY123|9123456789|msg=/);
  });

  it('sends for customer and seller logins and never returns the OTP', async () => {
    const { seen, provider: sms } = await relay(reply(200, '{"ErrorCode":"000"}'));
    smsService.useProvider(sms);
    for (const audience of ['user', 'vendor']) {
      const res = await request(app).post(`${API}/auth/otp/send`).send({ phone: '9123456789', audience }).expect(200);
      expect(Object.keys(res.body.data).sort()).toEqual(['expiresIn', 'resendIn']);
    }
    expect(seen).toHaveLength(2);
  });
});
