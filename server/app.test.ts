import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { PILOTS, type Circle, type Pilot } from '../shared/pilots.js';
import type { Investigation, InvestigationRequest, LocationContext, Place, ReportProgress } from '../shared/types.js';
import { createApp, type AppDeps } from './app.js';
import { ApiError } from './errors.js';

const JPEG_DATA_URL = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]).toString('base64')}`;

const PLACE: Place = { latitude: 38.9869, longitude: -76.9426, label: 'Campus Drive, College Park', address: null };

const CONTEXT: LocationContext = { road: null, campus: null, streetLights: [], area: null, partial: false };

const REPORT: Investigation = {
  issue: { kind: 'pothole', title: 'Pothole', summary: 'A pothole.', spot: null, observations: [] },
  responsibility: {
    verdict: 'unidentified',
    organization: null,
    department: null,
    reason: 'No office could be identified.',
    evidence: null,
    reportingUrl: null,
    email: null,
    phone: null,
  },
  sources: [],
  warnings: [],
  searchSuggestionsHtml: null,
  context: null,
  generatedAt: '2026-11-07T20:00:00.000Z',
};

const REQUEST: InvestigationRequest = { photoDataUrl: JPEG_DATA_URL, location: PLACE, details: 'Right lane' };

const distDir = mkdtempSync(join(tmpdir(), 'fixplease-dist-'));
const INDEX_HTML = Buffer.from('<!doctype html><title>Fix Please</title><div id="root"></div>');
writeFileSync(join(distDir, 'index.html'), INDEX_HTML);
mkdirSync(join(distDir, 'assets'));
writeFileSync(join(distDir, 'assets', 'index-abc123.js'), 'console.log(1);');
// Repetitive text so compression clearly shrinks it.
const APP_JS = Buffer.from(Array.from({ length: 400 }, (_, i) => `export const value${i} = "fix please ${i}";`).join('\n'));
writeFileSync(join(distDir, 'assets', 'app-def456.js'), APP_JS);
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
writeFileSync(join(distDir, 'icon.png'), PNG_BYTES);
writeFileSync(join(distDir, 'manifest.webmanifest'), JSON.stringify({ name: 'Fix Please', icons: [] }));
writeFileSync(join(distDir, '.env'), 'SECRET=never-served');
after(() => rmSync(distDir, { recursive: true, force: true }));

function fakeDeps(overrides: Partial<AppDeps> = {}): AppDeps {
  return {
    config: { trustProxy: false, clientIpHeader: null, researchRateLimit: 5, distDir },
    captcha: {
      createChallenge: async () => ({ parameters: { algorithm: 'PBKDF2/SHA-256', nonce: 'n', salt: 's', cost: 1, keyLength: 32, keyPrefix: '00' }, signature: 'sig' }),
      verify: async (token) => token === 'good',
    },
    geo: {
      searchPlaces: async () => [PLACE, PLACE, PLACE, PLACE, PLACE, PLACE, PLACE],
      reversePlace: async () => null,
      getLocationContext: async () => CONTEXT,
    },
    research: {
      researchConfigured: () => true,
      investigate: async () => REPORT,
    },
    ...overrides,
  };
}

async function start(deps: AppDeps) {
  const server = createApp(deps).listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return base;
}

function investigate(
  base: string,
  init: { origin?: string | null; token?: string | null; body?: string; headers?: Record<string, string> } = {},
) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...init.headers };
  const origin = init.origin === undefined ? base : init.origin;
  if (origin !== null) headers.Origin = origin;
  const token = init.token === undefined ? 'good' : init.token;
  if (token !== null) headers['X-Captcha-Token'] = token;
  return fetch(`${base}/api/investigate`, { method: 'POST', headers, body: init.body ?? JSON.stringify(REQUEST) });
}

async function expectError(response: Response, status: number, code: string) {
  assert.equal(response.status, status);
  assert.match(response.headers.get('content-type') ?? '', /application\/json/);
  const body = (await response.json()) as { error: unknown; code: unknown };
  assert.equal(body.code, code);
  assert.equal(typeof body.error, 'string');
  assert.ok((body.error as string).length > 0);
}

test('health reflects whether research is configured', async () => {
  for (const configured of [true, false]) {
    const base = await start(fakeDeps({ research: { researchConfigured: () => configured, investigate: async () => REPORT } }));
    const response = await fetch(`${base}/api/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { researchConfigured: configured });
  }
});

test('every response carries the security headers and no x-powered-by', async () => {
  const base = await start(fakeDeps());
  for (const path of ['/', '/api/health', '/tech', '/api/x']) {
    const response = await fetch(`${base}${path}`);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.equal(response.headers.get('permissions-policy'), 'camera=(self), geolocation=(self)');
    assert.equal(response.headers.get('x-powered-by'), null);
    const policy = new Map(
      (response.headers.get('content-security-policy') ?? '').split(';').map((directive) => {
        const [name, ...sources] = directive.trim().split(/\s+/);
        return [name, sources] as const;
      }),
    );
    // Scripts only from the site's own files: no inline scripts and no strings run as code.
    assert.deepEqual(policy.get('script-src'), ["'self'"], path);
    assert.deepEqual(policy.get('default-src'), ["'self'"], path);
    assert.deepEqual(policy.get('object-src'), ["'none'"], path);
    assert.deepEqual(policy.get('base-uri'), ["'none'"], path);
    assert.deepEqual(policy.get('frame-ancestors'), ["'none'"], path);
  }
});

test('investigate succeeds same-origin with a captcha, and research gets the validated request and a working map-facts lookup', async () => {
  const deps = fakeDeps();
  let seen: { request: InvestigationRequest; context: LocationContext | undefined; signal: unknown } | undefined;
  deps.research.investigate = async (request, options) => {
    const context = await options?.getContext?.(request.location, options.signal);
    seen = { request, context, signal: options?.signal };
    return REPORT;
  };
  const base = await start(deps);
  const response = await investigate(base);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), REPORT);
  assert.deepEqual(seen?.request, REQUEST);
  assert.deepEqual(seen?.context, CONTEXT);
  assert.ok(seen?.signal instanceof AbortSignal);
});

test('investigate rejects a missing or mismatched Origin before anything else', async () => {
  let calls = 0;
  const deps = fakeDeps();
  deps.research.investigate = async () => {
    calls += 1;
    return REPORT;
  };
  const base = await start(deps);
  await expectError(await investigate(base, { origin: null }), 403, 'FORBIDDEN_ORIGIN');
  await expectError(await investigate(base, { origin: 'https://evil.example.invalid' }), 403, 'FORBIDDEN_ORIGIN');
  await expectError(await investigate(base, { origin: base.replace('127.0.0.1', '127.0.0.2') }), 403, 'FORBIDDEN_ORIGIN');
  await expectError(await investigate(base, { origin: 'null' }), 403, 'FORBIDDEN_ORIGIN');
  assert.equal(calls, 0);
  assert.equal((await investigate(base, { origin: base })).status, 200);
  assert.equal(calls, 1);
});

test('investigate needs a valid captcha token', async () => {
  const base = await start(fakeDeps());
  await expectError(await investigate(base, { token: null }), 403, 'CAPTCHA_REQUIRED');
  await expectError(await investigate(base, { token: 'stale' }), 403, 'CAPTCHA_INVALID');
});

test('investigate validates the body', async () => {
  const base = await start(fakeDeps());
  const photo = { ...REQUEST, photoDataUrl: 'data:image/png;base64,' + JPEG_DATA_URL.split(',')[1] };
  await expectError(await investigate(base, { body: JSON.stringify(photo) }), 400, 'INVALID_PHOTO');
  const location = { ...REQUEST, location: { ...PLACE, latitude: 91 } };
  await expectError(await investigate(base, { body: JSON.stringify(location) }), 400, 'INVALID_LOCATION');
  const details = { ...REQUEST, details: 'x'.repeat(1501) };
  await expectError(await investigate(base, { body: JSON.stringify(details) }), 400, 'INVALID_REQUEST');
});

test('research errors keep their code and safe message', async () => {
  const deps = fakeDeps();
  deps.research.investigate = async () => {
    throw new ApiError(503, 'Report lookup is offline right now.', 'RESEARCH_UNAVAILABLE');
  };
  const base = await start(deps);
  const response = await investigate(base);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'Report lookup is offline right now.', code: 'RESEARCH_UNAVAILABLE' });
});

test('an unexpected failure is a plain 500 INTERNAL_ERROR without details', async (t) => {
  const deps = fakeDeps();
  deps.research.investigate = async () => {
    throw new Error('provider said: key AIza-secret is invalid');
  };
  const logged: string[] = [];
  t.mock.method(console, 'error', (message: string) => logged.push(message));
  const base = await start(deps);
  const response = await investigate(base);
  await expectError(response.clone(), 500, 'INTERNAL_ERROR');
  assert.doesNotMatch(await response.text(), /AIza|provider/);
  assert.equal(logged.length, 1);
  assert.doesNotMatch(logged[0], /base64/);
});

test(`the research limit returns RESEARCH_RATE_LIMITED after RESEARCH_RATE_LIMIT requests`, async () => {
  const base = await start(fakeDeps({ config: { trustProxy: false, clientIpHeader: null, researchRateLimit: 3, distDir } }));
  for (let i = 0; i < 3; i += 1) assert.equal((await investigate(base)).status, 200);
  await expectError(await investigate(base), 429, 'RESEARCH_RATE_LIMITED');
});

test('with a client-address header configured, each visitor gets their own limit and X-Forwarded-For is ignored', async () => {
  const config = { trustProxy: false, clientIpHeader: 'cf-connecting-ip', researchRateLimit: 1, distDir };
  const base = await start(fakeDeps({ config }));
  const as = (headers: Record<string, string>) => investigate(base, { headers });
  // Two visitors arriving over the same proxy connection.
  assert.equal((await as({ 'CF-Connecting-IP': '203.0.113.7', 'X-Forwarded-For': '198.51.100.1' })).status, 200);
  assert.equal((await as({ 'CF-Connecting-IP': '203.0.113.8' })).status, 200);
  await expectError(await as({ 'CF-Connecting-IP': '203.0.113.7', 'X-Forwarded-For': '198.51.100.2' }), 429, 'RESEARCH_RATE_LIMITED');
  // Addresses in one IPv6 /56 share a limit.
  assert.equal((await as({ 'CF-Connecting-IP': '2001:db8:0:100::1' })).status, 200);
  await expectError(await as({ 'CF-Connecting-IP': '2001:db8:0:1ff::2' }), 429, 'RESEARCH_RATE_LIMITED');
  // A value that isn't an address falls back to the connection's address.
  assert.equal((await as({ 'CF-Connecting-IP': 'hello' })).status, 200);
  await expectError(await as({}), 429, 'RESEARCH_RATE_LIMITED');
});

test('without a client-address header configured, the header is ignored', async () => {
  const base = await start(fakeDeps({ config: { trustProxy: false, clientIpHeader: null, researchRateLimit: 1, distDir } }));
  assert.equal((await investigate(base, { headers: { 'CF-Connecting-IP': '203.0.113.7' } })).status, 200);
  await expectError(await investigate(base, { headers: { 'CF-Connecting-IP': '203.0.113.8' } }), 429, 'RESEARCH_RATE_LIMITED');
});

/** POSTs `body` as JSON, the way the app calls the location endpoints. */
function post(url: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
}

test('location endpoints take the search or point in the body, cap search at 5 results, and rate limit at 30 per minute', async () => {
  const deps = fakeDeps();
  const seen: unknown[] = [];
  deps.geo.searchPlaces = async (query) => {
    seen.push(query);
    return [PLACE, PLACE, PLACE, PLACE, PLACE, PLACE, PLACE];
  };
  deps.geo.reversePlace = async (point) => {
    seen.push(point);
    return null;
  };
  const base = await start(deps);
  const search = await post(`${base}/api/locations/search`, { query: '  College Park ' });
  assert.equal(search.status, 200);
  assert.equal(((await search.json()) as Place[]).length, 5);
  assert.equal(await (await post(`${base}/api/locations/reverse`, { latitude: 38.98, longitude: -76.94 })).json(), null);
  assert.deepEqual(await (await post(`${base}/api/locations/context`, { latitude: 38.98, longitude: -76.94 })).json(), CONTEXT);
  assert.deepEqual(seen, ['College Park', { latitude: 38.98, longitude: -76.94 }]);
  await expectError(await post(`${base}/api/locations/reverse`, { latitude: 95, longitude: 0 }), 400, 'INVALID_LOCATION');
  await expectError(await post(`${base}/api/locations/search`, { query: 'a' }), 400, 'INVALID_REQUEST');
  // A form post or other non-JSON body is refused before it counts against the limit.
  const form = await fetch(`${base}/api/locations/search`, { method: 'POST', body: new URLSearchParams({ query: 'College Park' }) });
  await expectError(form, 415, 'INVALID_REQUEST');
  // The old query-string forms are gone, so nothing private is ever read from a URL.
  await expectError(await fetch(`${base}/api/locations/search?q=College%20Park`), 404, 'NOT_FOUND');
  await expectError(await fetch(`${base}/api/locations/reverse?lat=38.98&lon=-76.94`), 404, 'NOT_FOUND');
  await expectError(await fetch(`${base}/api/locations/context?lat=38.98&lon=-76.94`), 404, 'NOT_FOUND');
  // Two searches counted so far (the form post was refused first); the 31st is refused.
  for (let i = 0; i < 28; i += 1) await (await post(`${base}/api/locations/search`, { query: 'ab' })).arrayBuffer();
  await expectError(await post(`${base}/api/locations/search`, { query: 'ab' }), 429, 'RATE_LIMITED');
});

test('another site can’t use up a visitor’s lookups with posts the browser sends without asking', async () => {
  const base = await start(fakeDeps());
  // Text and form posts go cross-site with no CORS preflight; they must be refused before the limit counts them.
  const text = { 'Content-Type': 'text/plain' };
  const simple: Array<[string, Record<string, string>, BodyInit]> = [
    ['/api/locations/search', text, JSON.stringify({ query: 'College Park' })],
    // A form body; fetch sets application/x-www-form-urlencoded.
    ['/api/locations/reverse', {}, new URLSearchParams({ latitude: '38.98', longitude: '-76.94' })],
    ['/api/locations/context', text, '{"latitude":38.98,"longitude":-76.94}'],
  ];
  for (let i = 0; i < 35; i += 1) {
    for (const [path, headers, body] of simple) {
      const response = await fetch(`${base}${path}`, { method: 'POST', headers: { Origin: 'https://evil.example', ...headers }, body });
      await expectError(response, 415, 'INVALID_REQUEST');
    }
  }
  assert.equal((await post(`${base}/api/locations/search`, { query: 'College Park' })).status, 200);
  assert.equal((await post(`${base}/api/locations/reverse`, { latitude: 38.98, longitude: -76.94 })).status, 200);
  assert.equal((await post(`${base}/api/locations/context`, { latitude: 38.98, longitude: -76.94 })).status, 200);
});

test('a body over 6 MB is 413 PAYLOAD_TOO_LARGE; other endpoints cap at 16 kB', async () => {
  const base = await start(fakeDeps());
  const huge = JSON.stringify({ ...REQUEST, photoDataUrl: 'x'.repeat(6 * 1024 * 1024) });
  const report = await investigate(base, { body: huge });
  assert.equal(report.status, 413);
  assert.deepEqual(await report.json(), { error: 'That photo is too large to send. Try a smaller photo.', code: 'PAYLOAD_TOO_LARGE' });
  // Only a report carries a photo; a lookup that's too large says so without mentioning one.
  for (const path of ['/api/health', '/api/locations/search']) {
    const response = await post(`${base}${path}`, { query: 'x'.repeat(17 * 1024) });
    assert.equal(response.status, 413, path);
    assert.deepEqual(await response.json(), { error: 'That request is too large to send.', code: 'PAYLOAD_TOO_LARGE' }, path);
  }
});

test('malformed JSON is 400 INVALID_REQUEST', async () => {
  const base = await start(fakeDeps());
  await expectError(await investigate(base, { body: '{"photoDataUrl": ' }), 400, 'INVALID_REQUEST');
});

test('unknown API paths are JSON 404s, never the app shell', async () => {
  const base = await start(fakeDeps());
  await expectError(await fetch(`${base}/api/x`), 404, 'NOT_FOUND');
  await expectError(await fetch(`${base}/api`), 404, 'NOT_FOUND');
  await expectError(await fetch(`${base}/api/health`, { method: 'DELETE' }), 404, 'NOT_FOUND');
});

test('the built app is served: client routes get index.html uncached, hashed assets are immutable', async () => {
  const base = await start(fakeDeps());
  for (const path of ['/', '/tech', '/privacy', '/some/deep/link']) {
    const response = await fetch(`${base}${path}`);
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get('content-type') ?? '', /text\/html/);
    assert.equal(response.headers.get('cache-control'), 'no-cache');
    assert.match(await response.text(), /<title>Fix Please<\/title>/);
  }
  const asset = await fetch(`${base}/assets/index-abc123.js`);
  assert.equal(asset.status, 200);
  assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  const missing = await fetch(`${base}/assets/index-gone.js`);
  assert.equal(missing.status, 404);
  assert.doesNotMatch(await missing.text(), /<title>/);
  assert.equal((await fetch(`${base}/tech`, { method: 'HEAD' })).status, 200);
});

test('without a build, non-API paths are not served', async () => {
  const base = await start(
    fakeDeps({ config: { trustProxy: false, clientIpHeader: null, researchRateLimit: 5, distDir: join(distDir, 'nope') } }),
  );
  assert.equal((await fetch(`${base}/tech`)).status, 404);
  await expectError(await fetch(`${base}/api/x`), 404, 'NOT_FOUND');
});

test('a client that disconnects aborts the signal passed to investigate', { timeout: 5_000 }, async () => {
  const deps = fakeDeps();
  // tsconfig targets ES2023, which has no Promise.withResolvers.
  let markStarted!: () => void;
  let markAborted!: () => void;
  const started = new Promise<void>((resolve) => (markStarted = resolve));
  const aborted = new Promise<void>((resolve) => (markAborted = resolve));
  deps.research.investigate = (_request, options) =>
    new Promise<Investigation>((_resolve, reject) => {
      options?.signal?.addEventListener('abort', () => {
        markAborted();
        reject(options.signal?.reason);
      });
      markStarted();
    });
  const base = await start(deps);
  const client = new AbortController();
  const request = fetch(`${base}/api/investigate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base, 'X-Captcha-Token': 'good' },
    body: JSON.stringify(REQUEST),
    signal: client.signal,
  }).catch((error: unknown) => error);
  await started;
  client.abort();
  await request;
  // Resolves only through the abort listener; the test timeout catches a signal that never fires.
  await aborted;
});

const STREAM = { Accept: 'text/event-stream, application/json' };

/** The events in a complete SSE body, in order, with their data parsed. */
function parseEvents(text: string): Array<{ event: string; data: unknown }> {
  assert.ok(text.endsWith('\n\n'), 'the stream ends after a complete event');
  return text
    .slice(0, -2)
    .split('\n\n')
    .map((block) => {
      const lines = block.split('\n');
      assert.equal(lines.length, 2, block);
      assert.match(lines[0], /^event: /);
      assert.match(lines[1], /^data: /);
      return { event: lines[0].slice('event: '.length), data: JSON.parse(lines[1].slice('data: '.length)) };
    });
}

const PROGRESS: ReportProgress[] = [
  { step: 'facts', state: 'start' },
  { step: 'facts', state: 'done' },
  { step: 'search', state: 'start' },
  { step: 'search', state: 'done' },
  { step: 'check', state: 'start' },
  { step: 'check', state: 'done', pages: { opened: 7, loaded: 5 } },
];

test('with Accept: text/event-stream, progress streams as it happens, then the result; without it, plain JSON', { timeout: 5_000 }, async () => {
  const deps = fakeDeps();
  // tsconfig targets ES2023, which has no Promise.withResolvers.
  let release!: () => void;
  let gate = new Promise<void>((resolve) => (release = resolve));
  deps.research.investigate = async (_request, options) => {
    options?.onProgress?.(PROGRESS[0]);
    // Held until the client has read the first event, so a buffered response would time out here.
    await gate;
    for (const event of PROGRESS.slice(1)) options?.onProgress?.(event);
    return REPORT;
  };
  const base = await start(deps);
  const response = await investigate(base, { headers: STREAM });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'text/event-stream; charset=utf-8');
  assert.equal(response.headers.get('cache-control'), 'no-store, no-transform');
  assert.equal(response.headers.get('x-accel-buffering'), 'no');
  assert.equal(response.headers.get('content-encoding'), null);
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let text = '';
  while (!text.includes('\n\n')) {
    const { done, value } = await reader.read();
    assert.equal(done, false, 'the first event arrives before the research finishes');
    text += decoder.decode(value, { stream: true });
  }
  release();
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) text += decoder.decode(chunk.value, { stream: true });
  assert.deepEqual(parseEvents(text), [
    ...PROGRESS.map((data) => ({ event: 'progress', data })),
    { event: 'result', data: REPORT },
  ]);

  // A page from before streaming sends no such Accept header and still gets the report as JSON.
  gate = Promise.resolve();
  const plain = await investigate(base);
  assert.equal(plain.status, 200);
  assert.match(plain.headers.get('content-type') ?? '', /^application\/json/);
  assert.equal(plain.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await plain.json(), REPORT);
});

test('a research error after the stream started is one error event with its code and safe message', { timeout: 5_000 }, async () => {
  const deps = fakeDeps();
  let onProgress: ((event: ReportProgress) => void) | undefined;
  deps.research.investigate = async (_request, options) => {
    onProgress = options?.onProgress;
    onProgress?.({ step: 'facts', state: 'start' });
    throw new ApiError(502, "We couldn't finish finding who fixes this. Try again.", 'RESEARCH_FAILED');
  };
  const base = await start(deps);
  const response = await investigate(base, { headers: STREAM });
  assert.equal(response.status, 200);
  assert.deepEqual(parseEvents(await response.text()), [
    { event: 'progress', data: { step: 'facts', state: 'start' } },
    { event: 'error', data: { error: "We couldn't finish finding who fixes this. Try again.", code: 'RESEARCH_FAILED' } },
  ]);
  // A pilot stage still running when another one failed reports in after the response has ended.
  assert.doesNotThrow(() => onProgress?.({ step: 'contact', state: 'done', pages: { opened: 1, loaded: 1 } }));
});

test('an unexpected failure mid-stream is an INTERNAL_ERROR event, logged without details', async (t) => {
  const deps = fakeDeps();
  deps.research.investigate = async (_request, options) => {
    options?.onProgress?.({ step: 'facts', state: 'start' });
    throw new Error('provider said: key AIza-secret is invalid');
  };
  const logged: string[] = [];
  t.mock.method(console, 'error', (message: string) => logged.push(message));
  const base = await start(deps);
  const text = await (await investigate(base, { headers: STREAM })).text();
  assert.doesNotMatch(text, /AIza|provider/);
  assert.deepEqual(parseEvents(text), [
    { event: 'progress', data: { step: 'facts', state: 'start' } },
    { event: 'error', data: { error: 'Something went wrong on our side. Try again in a moment.', code: 'INTERNAL_ERROR' } },
  ]);
  assert.equal(logged.length, 1);
  assert.doesNotMatch(logged[0], /base64/);
});

test('failures before the research starts stay JSON errors with their status when streaming is asked for', async () => {
  let calls = 0;
  // Five rejected requests below count toward the limit, so the sixth is the one over it.
  const deps = fakeDeps({ config: { trustProxy: false, clientIpHeader: null, researchRateLimit: 5, distDir } });
  deps.research.investigate = async () => {
    calls += 1;
    return REPORT;
  };
  const base = await start(deps);
  const headers = STREAM;
  await expectError(await investigate(base, { headers, origin: 'https://evil.example.invalid' }), 403, 'FORBIDDEN_ORIGIN');
  await expectError(await investigate(base, { headers, token: null }), 403, 'CAPTCHA_REQUIRED');
  await expectError(await investigate(base, { headers, token: 'stale' }), 403, 'CAPTCHA_INVALID');
  const badLocation = JSON.stringify({ ...REQUEST, location: { ...PLACE, latitude: 91 } });
  await expectError(await investigate(base, { headers, body: badLocation }), 400, 'INVALID_LOCATION');
  await expectError(await investigate(base, { headers, body: '{"photoDataUrl": ' }), 400, 'INVALID_REQUEST');
  const outside = await raw(`${base}/api/investigate`, { ...pilotHeaders(base), ...STREAM }, 'POST', JSON.stringify(REQUEST));
  assert.equal(outside.status, 400);
  assert.match(outside.headers['content-type'] ?? '', /^application\/json/);
  assert.deepEqual(JSON.parse(outside.body.toString()), {
    error: 'This pilot covers Greenbelt Station only. Move the pin inside it, or report this on fixplease.work.',
    code: 'OUTSIDE_PILOT_AREA',
  });
  await expectError(await investigate(base, { headers }), 429, 'RESEARCH_RATE_LIMITED');
  assert.equal(calls, 0);
});

test('a client that disconnects mid-stream aborts the research, and later progress is dropped without throwing', { timeout: 5_000 }, async () => {
  const deps = fakeDeps();
  let markAborted!: (threw: boolean) => void;
  const aborted = new Promise<boolean>((resolve) => (markAborted = resolve));
  deps.research.investigate = (_request, options) =>
    new Promise<Investigation>((_resolve, reject) => {
      options?.signal?.addEventListener('abort', () => {
        let threw = false;
        try {
          options.onProgress?.({ step: 'search', state: 'done' });
        } catch {
          threw = true;
        }
        markAborted(threw);
        reject(options.signal?.reason);
      });
      options?.onProgress?.({ step: 'facts', state: 'start' });
    });
  const base = await start(deps);
  const client = new AbortController();
  const response = await fetch(`${base}/api/investigate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base, 'X-Captcha-Token': 'good', ...STREAM },
    body: JSON.stringify(REQUEST),
    signal: client.signal,
  });
  const reader = response.body!.getReader();
  await reader.read();
  client.abort();
  await reader.read().catch(() => undefined);
  // Resolves only through the abort listener; the test timeout catches a signal that never fires.
  assert.equal(await aborted, false);
});

test('the captcha challenge endpoint returns the challenge uncached', async () => {
  const base = await start(fakeDeps());
  const response = await fetch(`${base}/api/captcha/challenge`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(((await response.json()) as { signature: string }).signature, 'sig');
});

interface RawResponse {
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

/** fetch decompresses on its own and can't set Host, so these tests read the bytes on the wire with node:http. */
function raw(url: string, headers: Record<string, string> = {}, method = 'GET', body?: string): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(url, { method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('built text files are sent with Brotli when accepted, and decompress to the exact file', async () => {
  const base = await start(fakeDeps());
  const response = await raw(`${base}/assets/app-def456.js`, { 'Accept-Encoding': 'gzip, deflate, br' });
  assert.equal(response.status, 200);
  assert.equal(response.headers['content-encoding'], 'br');
  assert.match(response.headers['content-type'] ?? '', /^text\/javascript/);
  assert.match(response.headers.vary ?? '', /Accept-Encoding/i);
  assert.equal(response.headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.equal(Number(response.headers['content-length']), response.body.length);
  assert.ok(response.body.length < APP_JS.length / 4, `${response.body.length} bytes is not compressed`);
  assert.deepEqual(brotliDecompressSync(response.body), APP_JS);
  // Served from the in-memory cache the second time, byte for byte.
  assert.deepEqual((await raw(`${base}/assets/app-def456.js`, { 'Accept-Encoding': 'br' })).body, response.body);
});

test('gzip-only clients get gzip; clients without Accept-Encoding get the plain file', async () => {
  const base = await start(fakeDeps());
  const gzipped = await raw(`${base}/assets/app-def456.js`, { 'Accept-Encoding': 'gzip' });
  assert.equal(gzipped.headers['content-encoding'], 'gzip');
  assert.deepEqual(gunzipSync(gzipped.body), APP_JS);
  const refusesBrotli = await raw(`${base}/assets/app-def456.js`, { 'Accept-Encoding': 'br;q=0, gzip' });
  assert.equal(refusesBrotli.headers['content-encoding'], 'gzip');
  const plain = await raw(`${base}/assets/app-def456.js`);
  assert.equal(plain.headers['content-encoding'], undefined);
  assert.match(plain.headers.vary ?? '', /Accept-Encoding/i);
  assert.equal(Number(plain.headers['content-length']), APP_JS.length);
  assert.deepEqual(plain.body, APP_JS);
});

test('the SPA fallback and other text files are compressed; HEAD has headers but no body', async () => {
  const base = await start(fakeDeps());
  const tech = await raw(`${base}/tech`, { 'Accept-Encoding': 'br' });
  assert.equal(tech.status, 200);
  assert.equal(tech.headers['content-encoding'], 'br');
  assert.equal(tech.headers['cache-control'], 'no-cache');
  assert.match(tech.headers['content-type'] ?? '', /^text\/html/);
  assert.deepEqual(brotliDecompressSync(tech.body), INDEX_HTML);

  const manifest = await raw(`${base}/manifest.webmanifest`, { 'Accept-Encoding': 'gzip' });
  assert.equal(manifest.headers['content-encoding'], 'gzip');
  assert.match(manifest.headers['content-type'] ?? '', /^application\/manifest\+json/);

  const head = await raw(`${base}/assets/app-def456.js`, { 'Accept-Encoding': 'br' }, 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.headers['content-encoding'], 'br');
  assert.ok(Number(head.headers['content-length']) > 0);
  assert.equal(head.body.length, 0);
});

test('a pilot host gets its own app shell on every client route, and the main host keeps its own', async () => {
  const base = await start(fakeDeps());
  const host = `gbs.localhost:${new URL(base).port}`;
  for (const path of ['/', '/tech', '/index.html']) {
    const pilot = await raw(`${base}${path}`, { Host: host, 'Accept-Encoding': 'br' });
    assert.equal(pilot.status, 200, path);
    assert.equal(pilot.headers['cache-control'], 'no-cache', path);
    assert.match(brotliDecompressSync(pilot.body).toString(), /<title>Fix Please · Greenbelt Station pilot<\/title>/, path);
  }
  // Asked after the pilot's shell is cached, so a shared cache entry would show up here.
  const main = await raw(`${base}/`, { 'Accept-Encoding': 'br' });
  assert.deepEqual(brotliDecompressSync(main.body), INDEX_HTML);
});

test('images are not recompressed, revalidation gets 304, and dotfiles or traversal never leak files', async () => {
  const base = await start(fakeDeps());
  const png = await raw(`${base}/icon.png`, { 'Accept-Encoding': 'br, gzip' });
  assert.equal(png.status, 200);
  assert.equal(png.headers['content-encoding'], undefined);
  assert.deepEqual(png.body, PNG_BYTES);

  const first = await raw(`${base}/tech`, { 'Accept-Encoding': 'br' });
  const again = await raw(`${base}/tech`, { 'Accept-Encoding': 'br', 'If-None-Match': String(first.headers.etag) });
  assert.equal(again.status, 304);

  for (const path of ['/.env', '/%2e%2e/%2e%2e/package.json', '/assets/..%2f.env', '/assets/%2e%2e%5c.env']) {
    const response = await raw(`${base}${path}`, { 'Accept-Encoding': 'identity' });
    assert.doesNotMatch(response.body.toString(), /never-served|"dependencies"/, path);
  }
});

test('API responses are not compressed by the static file path', async () => {
  const base = await start(fakeDeps());
  const response = await raw(`${base}/api/health`, { 'Accept-Encoding': 'br, gzip' });
  assert.equal(response.headers['content-encoding'], undefined);
  assert.deepEqual(JSON.parse(response.body.toString()), { researchConfigured: true });
});

/** Inside the Greenbelt Station pilot's circle. `PLACE` (College Park) is outside it. */
const PILOT_PLACE: Place = { latitude: 39.0011, longitude: -76.91561, label: 'Davis Point Lane, Greenbelt', address: null };

/** Headers for a same-origin request to the pilot host, the way a browser on gbs.localhost sends them. */
function pilotHeaders(base: string): Record<string, string> {
  const host = `gbs.localhost:${new URL(base).port}`;
  return { Host: host, Origin: `http://${host}`, 'Content-Type': 'application/json', 'X-Captcha-Token': 'good' };
}

test('a pilot host takes reports only inside its circle and hands research the pilot', async () => {
  const deps = fakeDeps();
  const pilots: Array<Pilot | null | undefined> = [];
  deps.research.investigate = async (_request, options) => {
    pilots.push(options?.pilot);
    return REPORT;
  };
  const base = await start(deps);
  const inside = await raw(`${base}/api/investigate`, pilotHeaders(base), 'POST', JSON.stringify({ ...REQUEST, location: PILOT_PLACE }));
  assert.equal(inside.status, 200);
  const outside = await raw(`${base}/api/investigate`, pilotHeaders(base), 'POST', JSON.stringify(REQUEST));
  assert.equal(outside.status, 400);
  assert.deepEqual(JSON.parse(outside.body.toString()), {
    error: 'This pilot covers Greenbelt Station only. Move the pin inside it, or report this on fixplease.work.',
    code: 'OUTSIDE_PILOT_AREA',
  });
  // The main site takes the same College Park pin and runs normal research.
  assert.equal((await investigate(base)).status, 200);
  assert.deepEqual(
    pilots.map((pilot) => pilot?.id ?? null),
    ['gbs', null],
  );
});

test('on a pilot host, address search is bounded to the circle and drops results outside it', async () => {
  const deps = fakeDeps();
  const circles: Array<Circle | undefined> = [];
  deps.geo.searchPlaces = async (_query, _signal, within) => {
    circles.push(within);
    return [PLACE, PILOT_PLACE];
  };
  const base = await start(deps);
  const pilot = await raw(`${base}/api/locations/search`, pilotHeaders(base), 'POST', JSON.stringify({ query: 'Davis Point' }));
  assert.deepEqual(JSON.parse(pilot.body.toString()), [PILOT_PLACE]);
  const main = await post(`${base}/api/locations/search`, { query: 'Davis Point' });
  assert.deepEqual(await main.json(), [PLACE, PILOT_PLACE]);
  assert.deepEqual(
    circles.map((circle) => circle && { center: circle.center, radiusMeters: circle.radiusMeters }),
    [{ center: PILOTS[0].center, radiusMeters: PILOTS[0].radiusMeters }, undefined],
  );
});
