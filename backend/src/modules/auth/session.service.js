import crypto from 'node:crypto';
import { env } from '#config/env.js';
import { ApiError } from '#core/errors/ApiError.js';
import { randomToken, sha256 } from '#core/utils/crypto.js';
import { refreshCookieName, refreshCookiePath, sessionHintCookieName } from './auth.constants.js';
import { Session } from './session.model.js';

// A rotated token presented again within this window is treated as a benign race
// (two tabs refreshing at once) rather than theft.
const ROTATION_GRACE_MS = 30_000;

const ttlMs = () => env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000;

function cookieOptions(audience, expires) {
  return {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'strict',
    path: refreshCookiePath(audience),
    domain: env.COOKIE_DOMAIN || undefined,
    ...(expires ? { expires } : {}),
  };
}

/**
 * Readable "you have a session" flag for the SPA, so it knows to restore the session on a fresh tab.
 * A cookie rather than localStorage: Safari wipes script-written storage after 7 days without a visit,
 * which signed people out long before the 30-day session ended. Holds no secret.
 */
function hintCookieOptions(expires) {
  return {
    httpOnly: false,
    secure: env.COOKIE_SECURE,
    sameSite: 'lax',
    path: '/',
    domain: env.COOKIE_DOMAIN || undefined,
    ...(expires ? { expires } : {}),
  };
}

function setCookie(res, audience, token, expires) {
  res.cookie(refreshCookieName(audience), token, cookieOptions(audience, expires));
  res.cookie(sessionHintCookieName(audience), '1', hintCookieOptions(expires));
}

export function clearRefreshCookie(res, audience) {
  res.clearCookie(refreshCookieName(audience), cookieOptions(audience));
  res.clearCookie(sessionHintCookieName(audience), hintCookieOptions());
}

function clientMeta(req) {
  return { userAgent: req.get('user-agent')?.slice(0, 400), ip: req.ip };
}

async function createSession({ subject, audience, family, req }) {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + ttlMs());
  const doc = await Session.create({ subject, audience, tokenHash: sha256(token), family, expiresAt, ...clientMeta(req) });
  return { id: doc._id, token, expiresAt };
}

/**
 * The browser sent a token that was already rotated, but the token it was rotated into has never been
 * used, from the same browser. That is a lost refresh response (tab closed or network dropped mid-refresh),
 * not theft: hand the new session over instead of signing the person out. Returns the claimed successor.
 */
async function claimUnusedSuccessor(session, req) {
  if (session.revokedReason !== 'rotated' || !session.replacedBy) return null;
  const userAgent = clientMeta(req).userAgent;
  if (!userAgent) return null;
  return Session.findOneAndUpdate(
    { _id: session.replacedBy, revokedAt: null, userAgent, expiresAt: { $gt: new Date() } },
    { revokedAt: new Date(), revokedReason: 'rotated' },
  ).lean();
}

async function rotateInto(claimed, { audience, req, res }) {
  const next = await createSession({ subject: claimed.subject, audience, family: claimed.family, req });
  await Session.updateOne({ _id: claimed._id }, { replacedBy: next.id });
  setCookie(res, audience, next.token, next.expiresAt);
  return { subject: claimed.subject };
}

export const sessionService = {
  /** Starts a new session family and sets the refresh cookie. */
  async start({ subject, audience, req, res }) {
    const { token, expiresAt } = await createSession({ subject, audience, family: crypto.randomUUID(), req });
    setCookie(res, audience, token, expiresAt);
  },

  /**
   * Validates the refresh cookie, rotates it and returns the session subject.
   * Reuse of an already-rotated token (outside the grace window) revokes the whole family.
   */
  async rotate({ audience, req, res }) {
    const token = req.cookies?.[refreshCookieName(audience)];
    if (!token) throw ApiError.unauthorized('Not signed in', { code: 'NO_SESSION' });

    const session = await Session.findOne({ tokenHash: sha256(token), audience }).lean();
    if (!session || session.expiresAt < new Date()) {
      clearRefreshCookie(res, audience);
      throw ApiError.unauthorized('Session expired. Please sign in again.', { code: 'SESSION_EXPIRED' });
    }

    if (session.revokedAt) {
      const successor = await claimUnusedSuccessor(session, req);
      if (successor) return rotateInto(successor, { audience, req, res });

      const withinGrace = session.revokedReason === 'rotated' && Date.now() - session.revokedAt.getTime() < ROTATION_GRACE_MS;
      if (!withinGrace) {
        await Session.updateMany({ family: session.family, revokedAt: null }, { revokedAt: new Date(), revokedReason: 'reuse_detected' });
        clearRefreshCookie(res, audience);
      }
      throw ApiError.unauthorized('Session is no longer valid. Please sign in again.', {
        code: withinGrace ? 'SESSION_ROTATED' : 'SESSION_REVOKED',
      });
    }

    // Conditional update makes concurrent rotations of the same token safe: only one wins.
    const claimed = await Session.findOneAndUpdate(
      { _id: session._id, revokedAt: null },
      { revokedAt: new Date(), revokedReason: 'rotated' },
    );
    if (!claimed) throw ApiError.unauthorized('Session is no longer valid.', { code: 'SESSION_ROTATED' });

    return rotateInto(claimed, { audience, req, res });
  },

  async end({ audience, req, res }) {
    const token = req.cookies?.[refreshCookieName(audience)];
    if (token) {
      await Session.updateOne({ tokenHash: sha256(token), audience, revokedAt: null }, { revokedAt: new Date(), revokedReason: 'logout' });
    }
    clearRefreshCookie(res, audience);
  },

  /** Sign an account out everywhere (password change, suspension, admin action). */
  async revokeAll(subject, audience, reason = 'admin') {
    await Session.updateMany({ subject, audience, revokedAt: null }, { revokedAt: new Date(), revokedReason: reason });
  },
};
