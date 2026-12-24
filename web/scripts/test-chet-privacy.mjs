import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { gzipSync } from 'node:zlib';
import test from 'node:test';

const kv = new Map();
const calls = [];
const FIXTURE = 'unit-test-fixture-passcode-only';
process.env.CHET_HUB_PASSCODE = FIXTURE;
process.env.CHET_HUB_PAGE_GZ = gzipSync('<h1>Fixture Academics</h1><p>Fixture study plan</p>').toString('base64');
process.env.KV_REST_API_URL = 'https://mock-storage.invalid';
process.env.KV_REST_API_TOKEN = 'test-fixture-token';
const page = (await import('../api/chet.js')).default;
const sync = (await import('../api/sync.js')).default;
const productionOrigin = 'https://validmed.org';
globalThis.fetch = async (url, options) => {
  assert.ok(url.startsWith(process.env.KV_REST_API_URL));
  const [command, ...args] = options.body ? JSON.parse(options.body) : url.slice(process.env.KV_REST_API_URL.length + 1).split('/').map(decodeURIComponent);
  calls.push([command, ...args]);
  let value;
  switch (command) {
    case 'GET': case 'get': value = kv.get(args[0]) ?? null; break;
    case 'SET': case 'set': kv.set(args[0], args[1]); value = 'OK'; break;
    case 'DEL': value = kv.delete(args[0]) ? 1 : 0; break;
    case 'EVAL': value = (kv.get(args[2]) || 0) + 1; kv.set(args[2], value); break;
    case 'eval': {
      assert.match(args[0], /chet_shelf_log/);
      const prior = JSON.parse(kv.get(args[2]) || '{}');
      const next = JSON.parse(args[3]);
      if (next.chet_shelf_log === undefined) next.chet_shelf_log = prior.chet_shelf_log;
      kv.set(args[2], JSON.stringify(next)); value = 1; break;
    }
    default: throw Error(`Bad fixture command ${command}`);
  }
  return { ok: true, json: async () => ({ result: value }) };
};
async function call(handler, { method = 'GET', name, body = '', headers = {} } = {}) {
  const req = Object.assign(Readable.from(body ? [body] : []), { method, query: name === undefined ? {} : { name }, headers, socket: { remoteAddress: '127.0.0.1' } });
  const result = { headers: {}, statusCode: 200, body: '' };
  const res = {
    setHeader(key, value) { result.headers[key.toLowerCase()] = value; },
    status(code) { result.statusCode = code; return this; },
    send(data) { result.body = data; return this; },
    end() { return this; },
    json(data) { result.body = data; return this; },
  };
  await handler(req, res);
  return result;
}
const loginHeaders = { origin: productionOrigin, 'content-type': 'application/x-www-form-urlencoded' };

test('published hub URLs contain no private asset and public routing is unchanged', async () => {
  const { readFile, access } = await import('node:fs/promises');
  const { rewrites } = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url)));
  for (const source of ['/chet', '/chet/', '/chet/index.html']) assert.equal(rewrites.find(r => r.source === source).destination, '/api/chet');
  assert.equal(rewrites.find(r => r.source === '/t').destination, '/test/index.html');
  assert.equal(rewrites.find(r => r.source === '/(.*)').destination, '/index.html');
  await assert.rejects(access(new URL('../public/chet/index.html', import.meta.url)), { code: 'ENOENT' });
});

test('signed-out page and sync never send private contents, and missing config fails closed', async () => {
  const noSession = await call(page);
  assert.equal(noSession.statusCode, 200);
  assert.match(noSession.body, /Passcode/);
  assert.doesNotMatch(noSession.body, /Fixture Academics|Fixture study plan/);
  assert.match(noSession.headers['cache-control'], /no-store/);
  const start = calls.length;
  for (const method of ['GET', 'POST']) assert.equal((await call(sync, { method, name: 'CHETHUB', body: '{"state":{"fixture":true}}', headers: loginHeaders })).statusCode, 401);
  assert.equal(calls.length, start, 'no signed-out requests touch the fixture sync storage');
  delete process.env.CHET_HUB_PASSCODE;
  assert.equal((await call(page)).statusCode, 503);
  assert.equal((await call(sync, {name:'chethub'})).statusCode, 401);
  process.env.CHET_HUB_PASSCODE = FIXTURE;
});

test('owner login, protected page and save; origin check; logout; legacy slots unchanged', async () => {
  kv.set('vm:chethub', JSON.stringify({ chet_shelf_log: '{"fixture-day":{"uw":7}}', fixture: 'before' }));
  assert.equal((await call(page, { method: 'POST', headers: loginHeaders, body: 'passcode=invalid-fixture' })).statusCode, 401);
  const loginResult = await call(page, { method: 'POST', headers: loginHeaders, body: `passcode=${FIXTURE}` });
  assert.equal(loginResult.statusCode, 303);
  assert.equal(loginResult.headers.location, '/chet');
  assert.match(loginResult.headers['set-cookie'], /^__Host-validmed-hub=.{43}; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=1209600$/);
  const headers = { ...loginHeaders, cookie: loginResult.headers['set-cookie'].split(';')[0] };
  assert.match((await call(page, { headers })).body, /Fixture study plan/);
  assert.equal((await call(sync, { name: 'chethub', headers })).body.state.fixture, 'before');
  assert.equal((await call(sync, { method:'POST', name:'chethub', headers:{cookie:headers.cookie}, body:'{"state":{"fixture":"blocked"}}' })).statusCode, 403);
  assert.equal((await call(sync, { method:'POST', name:'chethub', headers, body:'{"state":null}' })).statusCode, 400);
  assert.equal((await call(sync, { method:'POST', name:'chethub', headers, body:'{"state":{"fixture":"after"}}' })).statusCode, 200);
  const persisted = (await call(sync, { name:'chethub', headers })).body.state;
  assert.equal(persisted.fixture, 'after');
  assert.equal(persisted.chet_shelf_log, '{"fixture-day":{"uw":7}}');
  assert.equal((await call(sync, { method:'POST', name:'fixturelegacy', body:'{"state":{"legacy":true}}' })).statusCode, 200);
  assert.deepEqual((await call(sync, { name:'fixturelegacy' })).body.state, { legacy: true });
  const loggedOut = await call(page, { method:'POST', headers, body:'action=sign-out' });
  assert.equal(loggedOut.statusCode, 303);
  assert.match(loggedOut.headers['set-cookie'], /Max-Age=0$/);
  assert.equal((await call(sync, { name:'chethub', headers })).statusCode, 401);
});
