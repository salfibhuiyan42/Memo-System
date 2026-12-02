// Cloudflare Turnstile bot check. Off unless BOTH keys are set.
import { HttpError } from './util.js';

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const SITE_KEY = (process.env.TURNSTILE_SITE_KEY || '').trim();
const SECRET_KEY = (process.env.TURNSTILE_SECRET_KEY || '').trim();
const enabled = Boolean(SITE_KEY && SECRET_KEY);

if (!enabled && (SITE_KEY || SECRET_KEY)) {
  console.warn('Turnstile is OFF: set both TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY.');
}

export const turnstileSiteKey = enabled ? SITE_KEY : null;

async function verify(token, action) {
  if (typeof token !== 'string' || !token || token.length > 2048) {
    throw new HttpError(400, 'Please complete the security check and try again');
  }
  let result;
  try {
    const res = await fetch(VERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret: SECRET_KEY, response: token }),
      signal: AbortSignal.timeout(8000),
    });
    result = await res.json();
  } catch (err) {
    console.error('Turnstile verification unavailable:', err.message);
    throw new HttpError(503, 'The security check is unavailable right now. Please try again shortly.');
  }
  // Cloudflare's test keys omit `action`; real keys always return it.
  if (!result.success || (result.action && result.action !== action)) {
    console.warn('Turnstile rejected a request:', (result['error-codes'] || []).join(', ') || 'action mismatch');
    throw new HttpError(400, 'The security check failed or expired. Please try again.');
  }
}

export function requireHuman(action) {
  return (req, _res, next) => {
    if (!enabled) return next();
    verify(req.body?.captcha, action).then(() => next(), next);
  };
}
