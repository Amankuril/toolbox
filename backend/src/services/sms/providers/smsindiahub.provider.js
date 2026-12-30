import { ApiError } from '#core/errors/ApiError.js';

const SUCCESS_CODE = '000';
const PUSH_PATH = '/vendorsms/pushsms.aspx';
const SEND_FAILED = 'We could not send the OTP. Please try again.';

/**
 * SMSIndiaHub answers HTTP 200 for failures too. Success is JSON `{"ErrorCode":"000", ...}`;
 * failures come as JSON with another code, or as plain text such as "Failed#Parameter Missing".
 * Only code 000 on a 2xx reply counts as sent.
 */
export function parseSmsIndiaHubResponse(status, text) {
  const body = String(text ?? '').trim();
  let parsed = null;
  try {
    parsed = JSON.parse(body);
  } catch {
    /* plain text */
  }
  if (status < 200 || status >= 300) return { ok: false, code: `HTTP_${status}` };
  if (parsed && typeof parsed === 'object' && 'ErrorCode' in parsed) {
    const code = String(parsed.ErrorCode);
    return code === SUCCESS_CODE ? { ok: true, messageId: parsed.MessageData?.[0]?.MessageId ?? parsed.JobId } : { ok: false, code };
  }
  return { ok: false, code: 'TEXT' };
}

/** What to check for the failures we can explain. Logged, never shown to customers. */
const HINTS = {
  '006': 'DLT template mismatch: check SMSINDIAHUB_OTP_TEMPLATE and SMSINDIAHUB_SENDER_ID',
  '007': 'wrong API key: check SMSINDIAHUB_API_KEY',
  '021': 'no SMS balance: recharge the SMSIndiaHub account',
  HTTP_403: "relay refused this server: add its IPv4 and IPv6 to the Worker's ALLOWED list",
  HTTP_404: 'wrong relay address: check SMS_INDIA_HUB_URL',
  HTTP_502: 'relay could not reach SMSIndiaHub',
};

/**
 * SMSIndiaHub "pushsms" HTTP API (GET vendorsms/pushsms.aspx), the same call used in production
 * by our other apps on this account. India's DLT rules apply: `sid` must be the header linked
 * to the template, `DLT_TE_ID` the approved template id, and the text must match it exactly.
 * `baseUrl` is SMSIndiaHub itself or the Cloudflare Worker relaying to it; both use the same path.
 * Never retried: after a timeout the SMS may still arrive, and a retry would send it twice.
 * The request URL carries the API key and the OTP, so errors and logs must not include it.
 */
export function createSmsIndiaHubProvider({ baseUrl, apiKey, senderId, channel = '2', username, timeoutMs = 15_000, fetchImpl = fetch }) {
  const missing = Object.entries({ apiKey, senderId })
    .filter(([, v]) => !v)
    .map(([k]) => k);
  if (missing.length) {
    throw new Error(`SMSIndiaHub provider misconfigured, missing: ${missing.join(', ')}`);
  }

  return {
    name: 'smsindiahub',
    async send({ to, text, templateId }) {
      const url = new URL(PUSH_PATH, baseUrl);
      const digits = to.replace(/\D/g, '').slice(-10);
      const recipient = `to ******${digits.slice(-4)}`;
      url.search = new URLSearchParams({
        APIKey: apiKey,
        sid: senderId,
        // Country code without "+", e.g. 917974161582.
        msisdn: `91${digits}`,
        msg: text,
        gwid: channel,
        fl: '0',
        ...(username ? { uname: username } : {}),
        ...(templateId ? { DLT_TE_ID: templateId } : {}),
      }).toString();

      let response;
      try {
        response = await fetchImpl(url, { method: 'GET', signal: AbortSignal.timeout(timeoutMs) });
      } catch (err) {
        throw ApiError.serviceUnavailable(SEND_FAILED, {
          code: 'SMS_UNREACHABLE',
          cause: new Error(`SMS gateway ${url.host} unreachable ${recipient}: ${err?.cause?.code ?? err?.name ?? 'unknown'}`),
        });
      }

      const result = parseSmsIndiaHubResponse(response.status, await response.text().catch(() => ''));
      if (!result.ok) {
        const hint = HINTS[result.code] ? ` (${HINTS[result.code]})` : '';
        throw ApiError.serviceUnavailable(SEND_FAILED, {
          code: 'SMS_SEND_FAILED',
          cause: new Error(`SMS not accepted ${recipient}: HTTP ${response.status}, code ${result.code}${hint}`),
        });
      }
      return { provider: 'smsindiahub', messageId: result.messageId ?? null };
    },
  };
}
