import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const HUB_ORIGIN = 'https://validmed.org';
const COOKIE = '__Host-validmed-hub';
const TTL = 14 * 24 * 60 * 60;
const DIGEST = value => createHash('sha256').update(value).digest();
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

export function privateHeaders(res) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('CDN-Cache-Control', 'no-store');
  res.setHeader('Vercel-CDN-Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
}
export const sameOrigin = req => req.headers.origin === HUB_ORIGIN;
export function configured() {
  return typeof process.env.CHET_HUB_PASSCODE === 'string' && process.env.CHET_HUB_PASSCODE.length >= 20 && !!kvUrl() && !!kvToken();
}
function kvUrl() { return process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL; }
function kvToken() { return process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN; }
async function command(parts) {
  const response = await fetch(kvUrl(), {
    method: 'POST',
    headers: { Authorization: `Bearer ${kvToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(parts), signal: AbortSignal.timeout(4500), cache: 'no-store',
  });
  if (!response.ok) throw new Error('Session storage unavailable');
  const result = await response.json();
  if (!result || result.error) throw new Error('Session storage unavailable');
  return result.result;
}
function sessionKey(id) { return `vm:hub:session:${DIGEST(id).toString('hex')}`; }
function passcodeTag() { return DIGEST(process.env.CHET_HUB_PASSCODE).toString('hex'); }
function readSession(req) {
  const token = typeof req.headers.cookie === 'string'
    ? req.headers.cookie.split(';').map(pair => pair.trim()).find(pair => pair.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1)
    : null;
  return token && TOKEN_SHAPE.test(token) ? token : null;
}
export async function authenticated(req) {
  const id = readSession(req);
  if (!configured() || !id) return false;
  return (await command(['GET', sessionKey(id)])) === passcodeTag();
}
function cookie(id, ttl) { return `${COOKIE}=${id}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${ttl}`; }
const BUMP_LIMIT = "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return n";
export async function login(req, res, input) {
  if (!configured()) return 'unavailable';
  if (typeof input !== 'string' || input.length > 128) return 'incorrect';
  // Vercel replaces its own forwarding header; never trust arbitrary client forwarding headers.
  const ip = String(req.headers['x-vercel-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
  const rateKey = `vm:hub:login-limit:${DIGEST(ip).toString('hex')}`;
  const attempts = await command(['EVAL', BUMP_LIMIT, '1', rateKey, '600']);
  if (!Number.isSafeInteger(attempts) || attempts > 10) return 'limited';
  if (!timingSafeEqual(DIGEST(input), DIGEST(process.env.CHET_HUB_PASSCODE))) return 'incorrect';
  const id = randomBytes(32).toString('base64url');
  if ((await command(['SET', sessionKey(id), passcodeTag(), 'EX', String(TTL)])) !== 'OK') throw new Error('Session not saved');
  res.setHeader('Set-Cookie', cookie(id, TTL));
  return 'ok';
}
export async function logout(req, res) {
  const id = readSession(req);
  if (configured() && id) await command(['DEL', sessionKey(id)]);
  res.setHeader('Set-Cookie', cookie('', 0));
}
