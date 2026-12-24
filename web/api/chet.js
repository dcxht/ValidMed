import { gunzipSync } from 'node:zlib';
import { randomBytes } from 'node:crypto';
import { authenticated, configured, login, logout, privateHeaders, sameOrigin } from '../server/chet-session.js';

const MESSAGE = { incorrect: 'Passcode did not match.', limited: 'Too many attempts. Try again in 10 minutes.', unavailable: 'The private hub is temporarily unavailable.' };
function locked(reason = '') {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex,nofollow"><link rel="manifest" href="/chet/manifest.webmanifest"><title>Private Hub</title><style>
  *{box-sizing:border-box}body{margin:0;background:#f5f5f4;min-height:100dvh;display:grid;place-items:center;padding:24px;font:16px system-ui,sans-serif;color:#171717}main{width:min(100%,320px);padding:23px;background:white;border-radius:15px;text-align:center;box-shadow:0 6px 22px #0001}h1{font-size:20px;margin:0 0 18px}label{display:block;color:#57534e;margin-bottom:8px}input,button{width:100%;height:46px;border-radius:9px;font:inherit}input{border:1px solid #d6d3d1;padding:0 10px}button{margin-top:10px;border:0;background:#c2410c;color:white;font-weight:700;cursor:pointer}p{margin:12px 0 0;color:#991b1b;font-size:14px}</style></head><body><main><h1>Private hub</h1><form method="post" action="/chet"><label for="hub-passcode">Passcode</label><input name="passcode" id="hub-passcode" type="password" autocomplete="current-password" autocapitalize="off" spellcheck="false" required maxlength="128"><button type="submit">Open</button>${reason ? `<p role="alert">${MESSAGE[reason]}</p>` : ''}</form></main></body></html>`;
}
function html(res, status, body) {
  const nonce = randomBytes(18).toString('base64');
  res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.status(status).send(body.replace('<script>', `<script nonce="${nonce}">`));
}
function redirect(res) { res.setHeader('Location', '/chet'); res.status(303).end(); }
function privatePage() {
  const payload = process.env.CHET_HUB_PAGE_GZ;
  if (!payload || payload.length > 60000) return null;
  return gunzipSync(Buffer.from(payload, 'base64'), { maxOutputLength: 250000 }).toString('utf8');
}
async function form(req) {
  if (!String(req.headers['content-type'] || '').startsWith('application/x-www-form-urlencoded')) return null;
  if (typeof req.body === 'string') return req.body.length <= 2048 ? Object.fromEntries(new URLSearchParams(req.body)) : null;
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  let raw = '';
  for await (const chunk of req) {
    if (raw.length + chunk.length > 2048) return null;
    raw += chunk;
  }
  return Object.fromEntries(new URLSearchParams(raw));
}
export default async function handler(req, res) {
  privateHeaders(res);
  try {
    if ((req.method === 'GET' || req.method === 'HEAD') && ['med-radar-blue.vercel.app', 'www.validmed.org'].includes(req.headers.host)) {
      res.setHeader('Location', 'https://validmed.org/chet');
      return res.status(307).end();
    }
    if (!configured()) return html(res, 503, locked('unavailable'));
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (!(await authenticated(req))) return html(res, 200, locked());
      const page = privatePage();
      return page ? html(res, 200, page) : html(res, 503, locked('unavailable'));
    }
    if (req.method !== 'POST') { res.setHeader('Allow', 'GET, HEAD, POST'); return res.status(405).end(); }
    if (!sameOrigin(req)) return res.status(403).end();
    const fields = await form(req);
    if (!fields) return res.status(400).end();
    if (fields.action === 'sign-out') {
      await logout(req, res);
      return redirect(res);
    }
    if (!privatePage()) return html(res, 503, locked('unavailable'));
    const result = await login(req, res, fields.passcode);
    if (result === 'ok') return redirect(res);
    return html(res, result === 'limited' ? 429 : result === 'unavailable' ? 503 : 401, locked(result));
  } catch {
    return html(res, 503, locked('unavailable'));
  }
}
