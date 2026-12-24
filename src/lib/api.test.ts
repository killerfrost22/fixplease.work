import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { CAPTCHA_HEADER, type Investigation, type InvestigationRequest, type Place, type ReportProgress } from '../../shared/types';
import { ApiRequestError, fetchHealth, fetchLocationContext, requestInvestigation, reversePlace, searchPlaces } from './api';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

interface Call {
  url: string;
  init: RequestInit | undefined;
}

/** Replaces fetch; `respond` answers each call in order. */
function fakeFetch(respond: (call: Call, index: number) => Response | Promise<Response>): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(input), init };
    calls.push(call);
    return respond(call, calls.length - 1);
  }) as typeof fetch;
  return calls;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const isCode = (code: string, status?: number) => (error: unknown) =>
  error instanceof ApiRequestError && error.code === code && (status === undefined || error.status === status);

const request: InvestigationRequest = {
  photoDataUrl: 'data:image/jpeg;base64,AAAA',
  location: { latitude: 38.98, longitude: -76.93, label: 'Campus Drive', address: null },
  details: '',
};

const investigation = { issue: { title: 'Pothole' } } as Investigation;

describe('JSON helpers', () => {
  test('an `{ error, code }` body becomes an ApiRequestError with that code', async () => {
    fakeFetch(() => json({ error: 'Address lookup is down.', code: 'GEOCODER_UNAVAILABLE' }, 502));
    await assert.rejects(searchPlaces('campus drive'), isCode('GEOCODER_UNAVAILABLE', 502));
  });

  test('a body that is not ours falls back to the status', async () => {
    fakeFetch(() => new Response('<html>Bad Gateway</html>', { status: 502 }));
    await assert.rejects(fetchHealth(), isCode('INTERNAL_ERROR', 502));
    fakeFetch(() => json({ error: 'nope', code: 'SOMETHING_ELSE' }, 429));
    await assert.rejects(fetchHealth(), isCode('RATE_LIMITED', 429));
  });

  test('a network failure is NETWORK_ERROR with status 0', async () => {
    fakeFetch(() => {
      throw new TypeError('fetch failed');
    });
    await assert.rejects(fetchHealth(), isCode('NETWORK_ERROR', 0));
  });

  test('aborting is ABORTED, before or during the request', async () => {
    fakeFetch(() => json({ researchConfigured: true }));
    await assert.rejects(fetchHealth(AbortSignal.abort()), isCode('ABORTED', 0));

    const controller = new AbortController();
    fakeFetch(
      (call) =>
        new Promise<Response>((_, reject) => {
          call.init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );
    const pending = fetchHealth(controller.signal);
    controller.abort();
    await assert.rejects(pending, isCode('ABORTED', 0));
  });

  /** Hosting and proxy logs record URLs, so what the user searched for or pinned goes in a JSON body instead. */
  const postedJson = (call: Call) => {
    assert.equal(call.init?.method, 'POST');
    assert.equal(new Headers(call.init?.headers).get('Content-Type'), 'application/json');
    return JSON.parse(String(call.init?.body)) as unknown;
  };

  test('reversePlace accepts a null body and posts only the point', async () => {
    const calls = fakeFetch(() => json(null));
    assert.equal(await reversePlace({ latitude: 38.98, longitude: -76.93 }), null);
    assert.equal(calls[0].url, '/api/locations/reverse');
    assert.deepEqual(postedJson(calls[0]), { latitude: 38.98, longitude: -76.93 });
  });

  test('fetchLocationContext posts the point without the place name', async () => {
    const calls = fakeFetch(() => json({}));
    const place: Place = { latitude: 38.98, longitude: -76.93, label: '4306 Campus Drive', address: null };
    await fetchLocationContext(place);
    assert.equal(calls[0].url, '/api/locations/context');
    assert.deepEqual(postedJson(calls[0]), { latitude: 38.98, longitude: -76.93 });
  });

  test('searchPlaces posts the query as it was typed', async () => {
    const calls = fakeFetch(() => json([]));
    assert.deepEqual(await searchPlaces('4306 Campus Dr & Regents'), []);
    assert.equal(calls[0].url, '/api/locations/search');
    assert.deepEqual(postedJson(calls[0]), { query: '4306 Campus Dr & Regents' });
  });
});

describe('requestInvestigation', () => {
  const challengeFor = (index: number) => ({ id: `n${index}` });
  const solveCaptcha = async (challenge: unknown) => `token-${JSON.stringify(challenge)}`;

  test('solves the challenge and sends the token header', async () => {
    const calls = fakeFetch((call, index) => (call.url === '/api/captcha/challenge' ? json(challengeFor(index)) : json(investigation)));
    assert.deepEqual(await requestInvestigation(request, undefined, { solveCaptcha }), investigation);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].init?.method, 'POST');
    assert.equal(new Headers(calls[1].init?.headers).get(CAPTCHA_HEADER), 'token-{"id":"n0"}');
    assert.deepEqual(JSON.parse(String(calls[1].init?.body)), request);
  });

  test('retries once with a fresh challenge after CAPTCHA_INVALID', async () => {
    let posts = 0;
    const calls = fakeFetch((call, index) => {
      if (call.url === '/api/captcha/challenge') return json(challengeFor(index));
      posts++;
      return posts === 1 ? json({ error: 'Bot check failed.', code: 'CAPTCHA_INVALID' }, 403) : json(investigation);
    });
    assert.deepEqual(await requestInvestigation(request, undefined, { solveCaptcha }), investigation);
    assert.deepEqual(
      calls.map((call) => call.url),
      ['/api/captcha/challenge', '/api/investigate', '/api/captcha/challenge', '/api/investigate'],
    );
    assert.equal(new Headers(calls[3].init?.headers).get(CAPTCHA_HEADER), 'token-{"id":"n2"}', 'the retry uses the fresh challenge');
  });

  test('a second CAPTCHA_INVALID surfaces', async () => {
    const calls = fakeFetch((call, index) =>
      call.url === '/api/captcha/challenge' ? json(challengeFor(index)) : json({ error: 'Bot check failed.', code: 'CAPTCHA_INVALID' }, 403),
    );
    await assert.rejects(requestInvestigation(request, undefined, { solveCaptcha }), isCode('CAPTCHA_INVALID', 403));
    assert.equal(calls.length, 4);
  });

  test('other errors are not retried', async () => {
    const calls = fakeFetch((call, index) =>
      call.url === '/api/captcha/challenge'
        ? json(challengeFor(index))
        : json({ error: 'Too many reports.', code: 'RESEARCH_RATE_LIMITED' }, 429),
    );
    await assert.rejects(requestInvestigation(request, undefined, { solveCaptcha }), isCode('RESEARCH_RATE_LIMITED', 429));
    assert.equal(calls.length, 2);
  });

  test('a solver failure is CAPTCHA_INVALID; aborting while solving is ABORTED', async () => {
    fakeFetch(() => json(challengeFor(0)));
    const failing = async () => {
      throw new Error('timed out');
    };
    await assert.rejects(requestInvestigation(request, undefined, { solveCaptcha: failing }), isCode('CAPTCHA_INVALID', 0));

    const controller = new AbortController();
    const calls = fakeFetch(() => json(challengeFor(0)));
    let solving!: () => void;
    const started = new Promise<void>((resolve) => (solving = resolve));
    const slow = (_: unknown, signal?: AbortSignal) => {
      solving();
      return new Promise<string>((_, reject) => signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
    };
    const pending = requestInvestigation(request, controller.signal, { solveCaptcha: slow });
    await started;
    controller.abort();
    await assert.rejects(pending, isCode('ABORTED', 0));
    assert.equal(calls.length, 1, 'nothing is posted after cancelling');
  });
});

describe('requestInvestigation event stream', () => {
  const solveCaptcha = async () => 'token';
  const encoder = new TextEncoder();
  const PROGRESS: ReportProgress[] = [
    { step: 'facts', state: 'start' },
    { step: 'facts', state: 'done' },
    { step: 'check', state: 'done', pages: { opened: 7, loaded: 5 } },
  ];
  /** A title with a three-byte character, so byte-sized chunks split it. */
  const report = { issue: { title: 'Pothole by the 7‑Eleven’s door' } } as Investigation;

  /** An event-stream response; the test pushes bytes with `push` and ends it with `close`. */
  function stream() {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) });
    return {
      response: new Response(body, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } }),
      push: (text: string) => controller.enqueue(encoder.encode(text)),
      pushBytes: (bytes: Uint8Array) => controller.enqueue(bytes),
      close: () => controller.close(),
      fail: (reason: unknown) => controller.error(reason),
    };
  }

  /** Answers the challenge, then the POST with `response`. */
  function serve(response: (call: Call) => Response): Call[] {
    return fakeFetch((call) => (call.url === '/api/captcha/challenge' ? json({ id: 'n' }) : response(call)));
  }

  test('asks for events, reports progress as each event arrives, and returns the result', { timeout: 5_000 }, async () => {
    const sse = stream();
    const calls = serve(() => sse.response);
    const seen: ReportProgress[] = [];
    let firstSeen!: () => void;
    const first = new Promise<void>((resolve) => (firstSeen = resolve));
    const pending = requestInvestigation(request, undefined, {
      solveCaptcha,
      onProgress: (event) => {
        seen.push(event);
        firstSeen();
      },
    });
    sse.push(`event: progress\ndata: ${JSON.stringify(PROGRESS[0])}\n\n`);
    // Only resolves if the event is handed over while the stream is still open.
    await first;
    assert.deepEqual(seen, [PROGRESS[0]]);
    sse.push(`event: result\ndata: ${JSON.stringify(report)}\n\n`);
    sse.close();
    assert.deepEqual(await pending, report);
    assert.match(new Headers(calls[1].init?.headers).get('Accept') ?? '', /text\/event-stream/);
  });

  test('events split anywhere, CRLF line ends, comments, and multi-line data all parse', async () => {
    const sse = stream();
    serve(() => sse.response);
    const seen: ReportProgress[] = [];
    const pending = requestInvestigation(request, undefined, { solveCaptcha, onProgress: (event) => seen.push(event) });
    const text = [
      ': keep-alive\r\n\r\n',
      ...PROGRESS.map((event) => `event: progress\r\ndata: ${JSON.stringify(event)}\r\n\r\n`),
      // A data field may span lines; they join with \n, which JSON reads as whitespace.
      `event: result\r\ndata: {"issue":\r\ndata: ${JSON.stringify(report.issue)}}\r\n\r\n`,
    ].join('');
    // One byte at a time splits every \r\n pair and every multi-byte character.
    for (const byte of encoder.encode(text)) sse.pushBytes(Uint8Array.of(byte));
    sse.close();
    assert.deepEqual(await pending, report);
    assert.deepEqual(seen, PROGRESS);
  });

  test('an error event is an ApiRequestError with its code', async () => {
    const sse = stream();
    serve(() => sse.response);
    const pending = requestInvestigation(request, undefined, { solveCaptcha });
    sse.push(`event: progress\ndata: ${JSON.stringify(PROGRESS[0])}\n\n`);
    sse.push(`event: error\ndata: ${JSON.stringify({ error: 'No luck.', code: 'RESEARCH_QUOTA' })}\n\n`);
    sse.close();
    await assert.rejects(pending, isCode('RESEARCH_QUOTA'));
  });

  test('a stream that ends without a result is NETWORK_ERROR, even mid-event', async () => {
    const sse = stream();
    serve(() => sse.response);
    const pending = requestInvestigation(request, undefined, { solveCaptcha });
    sse.push(`event: progress\ndata: ${JSON.stringify(PROGRESS[0])}\n\nevent: result\ndata: ${JSON.stringify(report)}`);
    sse.close();
    await assert.rejects(pending, isCode('NETWORK_ERROR', 0));

    const dropped = stream();
    serve(() => dropped.response);
    const failing = requestInvestigation(request, undefined, { solveCaptcha });
    dropped.push(`event: progress\ndata: ${JSON.stringify(PROGRESS[0])}\n\n`);
    dropped.fail(new TypeError('network error'));
    await assert.rejects(failing, isCode('NETWORK_ERROR', 0));
  });

  test('returns the result as soon as it arrives, then reads the rest of the stream, or cancels one that never ends', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const settle = () => new Promise((resolve) => setImmediate(resolve));
    for (const ends of [true, false]) {
      let controller!: ReadableStreamDefaultController<Uint8Array>;
      let cancelled = false;
      const body = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c), cancel: () => void (cancelled = true) });
      serve(() => new Response(body, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } }));
      const pending = requestInvestigation(request, undefined, { solveCaptcha });
      controller.enqueue(encoder.encode(`event: result\ndata: ${JSON.stringify(report)}\n\n`));
      // Resolves while the stream is still open: the page never waits for the end.
      assert.deepEqual(await pending, report);
      if (ends) controller.close();
      await settle();
      t.mock.timers.tick(5_000);
      await settle();
      // Cancelling a finished report's request would show it as failed in the browser.
      assert.equal(cancelled, !ends, ends ? 'a stream that ends is read to its end' : 'a stream that never ends is cancelled');
    }
  });

  test('cancelling mid-stream is ABORTED and stops progress', async () => {
    const sse = stream();
    serve((call) => {
      call.init?.signal?.addEventListener('abort', () => sse.fail(new DOMException('aborted', 'AbortError')));
      return sse.response;
    });
    const controller = new AbortController();
    const seen: ReportProgress[] = [];
    let firstSeen!: () => void;
    const first = new Promise<void>((resolve) => (firstSeen = resolve));
    const pending = requestInvestigation(request, controller.signal, {
      solveCaptcha,
      onProgress: (event) => {
        seen.push(event);
        firstSeen();
      },
    });
    sse.push(`event: progress\ndata: ${JSON.stringify(PROGRESS[0])}\n\n`);
    await first;
    controller.abort();
    await assert.rejects(pending, isCode('ABORTED', 0));
    assert.deepEqual(seen, [PROGRESS[0]]);
  });

  test('errors before the stream starts are JSON with their status, and the bot-check retry still applies', async () => {
    let posts = 0;
    const sse = stream();
    serve(() => {
      posts++;
      return posts === 1 ? json({ error: 'Bot check failed.', code: 'CAPTCHA_INVALID' }, 403) : sse.response;
    });
    const pending = requestInvestigation(request, undefined, { solveCaptcha });
    sse.push(`event: result\ndata: ${JSON.stringify(report)}\n\n`);
    sse.close();
    assert.deepEqual(await pending, report);
    assert.equal(posts, 2);

    serve(() => json({ error: 'Move the pin.', code: 'OUTSIDE_PILOT_AREA' }, 400));
    await assert.rejects(requestInvestigation(request, undefined, { solveCaptcha }), isCode('OUTSIDE_PILOT_AREA', 400));
  });
});
