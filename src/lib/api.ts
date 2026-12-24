import {
  API_ERROR_CODES,
  CAPTCHA_HEADER,
  type ApiErrorCode,
  type Coordinates,
  type Health,
  type Investigation,
  type InvestigationRequest,
  type LocationContext,
  type Place,
  type PlaceSearchRequest,
  type ReportProgress,
} from '../../shared/types';
import { solveCaptchaInWorker, type CaptchaSolver } from './captcha';

export type ApiRequestErrorCode = ApiErrorCode | 'NETWORK_ERROR' | 'ABORTED';

/** A failed API call. Show it with `messageFor` from `./messages`. */
export class ApiRequestError extends Error {
  /** HTTP status, or 0 when no response arrived (network failure, cancel, or the bot check failed on the device). */
  readonly status: number;
  readonly code: ApiRequestErrorCode;

  constructor(status: number, message: string, code: ApiRequestErrorCode) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = code;
  }
}

const KNOWN_CODES: ReadonlySet<string> = new Set(API_ERROR_CODES);

// Used when the body isn't our `{ error, code }` shape, e.g. a proxy page in front of the API.
function codeForStatus(status: number): ApiErrorCode {
  if (status === 413) return 'PAYLOAD_TOO_LARGE';
  if (status === 429) return 'RATE_LIMITED';
  if (status === 404) return 'NOT_FOUND';
  // A 2xx with an error is a stream that failed after it started: the server's side, like a 5xx.
  if (status >= 500 || (status >= 200 && status < 300)) return 'INTERNAL_ERROR';
  return 'INVALID_REQUEST';
}

function errorFromBody(status: number, text: string): ApiRequestError {
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    // Not JSON; fall back to the status code.
  }
  const { error, code } = (body ?? {}) as { error?: unknown; code?: unknown };
  if (typeof code === 'string' && KNOWN_CODES.has(code)) {
    return new ApiRequestError(status, typeof error === 'string' ? error : code, code as ApiErrorCode);
  }
  return new ApiRequestError(status, `Request failed with status ${status}`, codeForStatus(status));
}

const aborted = () => new ApiRequestError(0, 'The request was cancelled.', 'ABORTED');

/** What a failed fetch or body read means: the user cancelled, or the connection failed. */
const failure = (signal: AbortSignal | undefined) =>
  signal?.aborted ? aborted() : new ApiRequestError(0, 'The server could not be reached.', 'NETWORK_ERROR');

const unreadable = (status: number) => new ApiRequestError(status, 'The server sent an unreadable response.', 'INTERNAL_ERROR');

async function send(path: string, init: RequestInit & { signal?: AbortSignal }): Promise<Response> {
  if (init.signal?.aborted) throw aborted();
  try {
    return await fetch(path, init);
  } catch {
    throw failure(init.signal);
  }
}

/** The JSON body of `response`, or its `{ error, code }` as an ApiRequestError. */
async function readJson<T>(response: Response, signal: AbortSignal | undefined): Promise<T> {
  let text: string;
  try {
    text = await response.text();
  } catch {
    throw failure(signal);
  }
  if (!response.ok) throw errorFromBody(response.status, text);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw unreadable(response.status);
  }
}

async function requestJson<T>(path: string, init: RequestInit & { signal?: AbortSignal }): Promise<T> {
  const response = await send(path, { ...init, headers: { Accept: 'application/json', ...init.headers } });
  return readJson<T>(response, init.signal);
}

interface ServerEvent {
  event: string;
  data: string;
}

/** How long a stream may take to end once its caller has what it needs. */
const STREAM_END_GRACE_MS = 5_000;

/**
 * Reads what is left of `reader`, then lets it go; cancels it if it hasn't ended within STREAM_END_GRACE_MS. Never
 * rejects. The server ends the stream right after its result or error event, so this is usually a read or two;
 * cancelling instead would show a finished report's request as failed in the browser.
 */
async function finish(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
  const timer = setTimeout(() => void reader.cancel().catch(() => undefined), STREAM_END_GRACE_MS);
  try {
    while (!(await reader.read()).done);
  } catch {
    // Cancelled, aborted, or the connection dropped: nothing more to read either way.
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Server-Sent Events from `body`, each as soon as its blank line arrives. Chunks may split lines, events, `\r\n`
 * pairs, and UTF-8 characters anywhere. An event the stream ends in the middle of is dropped, as the spec says.
 */
async function* readEvents(body: ReadableStream<Uint8Array>, signal: AbortSignal | undefined): AsyncGenerator<ServerEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let event = '';
  let data: string[] = [];
  try {
    for (;;) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch {
        throw failure(signal);
      }
      const { done, value } = chunk;
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lineEnd = /\r\n|\r|\n/g;
      let consumed = 0;
      for (let match = lineEnd.exec(buffer); match; match = lineEnd.exec(buffer)) {
        // A \r at the very end may be the first half of a \r\n split across chunks.
        if (match[0] === '\r' && lineEnd.lastIndex === buffer.length && !done) break;
        const line = buffer.slice(consumed, match.index);
        consumed = lineEnd.lastIndex;
        if (line === '') {
          if (data.length > 0) yield { event: event || 'message', data: data.join('\n') };
          event = '';
          data = [];
          continue;
        }
        const colon = line.indexOf(':');
        if (colon === 0) continue; // a comment
        const field = colon === -1 ? line : line.slice(0, colon);
        const fieldValue = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');
        if (field === 'event') event = fieldValue;
        else if (field === 'data') data.push(fieldValue);
      }
      buffer = buffer.slice(consumed);
      if (done) return;
    }
  } finally {
    // The caller stops at the result or error event; the page moves on while the last bytes arrive.
    void finish(reader);
  }
}

/**
 * Posts the report and follows the server's event stream: `progress` events, then one `result` or `error`.
 * Failures before the research starts (bot check, limits, validation) are JSON with their status, as before, and so is
 * a 200 from a server that doesn't stream yet.
 */
async function postInvestigation(
  body: string,
  token: string,
  signal: AbortSignal | undefined,
  onProgress: ((event: ReportProgress) => void) | undefined,
): Promise<Investigation> {
  const response = await send('/api/investigate', {
    method: 'POST',
    headers: { Accept: 'text/event-stream, application/json', 'Content-Type': 'application/json', [CAPTCHA_HEADER]: token },
    body,
    signal,
  });
  if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
    return readJson<Investigation>(response, signal);
  }
  // Leaving the loop early (result, error) cancels the rest of the body.
  for await (const { event, data } of readEvents(response.body, signal)) {
    if (event === 'error') throw errorFromBody(response.status, data);
    if (event !== 'result' && event !== 'progress') continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      throw unreadable(response.status);
    }
    if (event === 'result') return parsed as Investigation;
    onProgress?.(parsed as ReportProgress);
  }
  if (signal?.aborted) throw aborted();
  throw new ApiRequestError(0, 'The connection closed before the report finished.', 'NETWORK_ERROR');
}

/**
 * POSTs `body` as JSON. Address lookups use this instead of a query string: URLs end up in hosting and proxy logs,
 * and what someone searched for or where they pinned must not.
 */
function postJson<T>(path: string, body: unknown, signal: AbortSignal | undefined): Promise<T> {
  return requestJson<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
}

const point = ({ latitude, longitude }: Coordinates): Coordinates => ({ latitude, longitude });

export function fetchHealth(signal?: AbortSignal): Promise<Health> {
  return requestJson<Health>('/api/health', { signal });
}

export function searchPlaces(query: string, signal?: AbortSignal): Promise<Place[]> {
  const body: PlaceSearchRequest = { query };
  return postJson<Place[]>('/api/locations/search', body, signal);
}

/** `null` when the geocoder has no address for the spot. */
export function reversePlace(spot: Coordinates, signal?: AbortSignal): Promise<Place | null> {
  return postJson<Place | null>('/api/locations/reverse', point(spot), signal);
}

export function fetchLocationContext(spot: Coordinates, signal?: AbortSignal): Promise<LocationContext> {
  return postJson<LocationContext>('/api/locations/context', point(spot), signal);
}

export interface InvestigationOptions {
  /** Called as the server starts and finishes each stage of the report. */
  onProgress?: (event: ReportProgress) => void;
  /** Test seam. Defaults to solving in a Web Worker. */
  solveCaptcha?: CaptchaSolver;
}

/**
 * Gets and solves a captcha challenge, sends the token, and reports the server's progress until the result arrives.
 * On CAPTCHA_INVALID retries once with a fresh challenge.
 */
export async function requestInvestigation(
  request: InvestigationRequest,
  signal?: AbortSignal,
  options: InvestigationOptions = {},
): Promise<Investigation> {
  const solve = options.solveCaptcha ?? solveCaptchaInWorker;
  const body = JSON.stringify(request);
  for (let attempt = 1; ; attempt++) {
    const challenge = await requestJson<unknown>('/api/captcha/challenge', { signal });
    let token: string;
    try {
      token = await solve(challenge, signal);
    } catch (error) {
      if (signal?.aborted) throw aborted();
      throw new ApiRequestError(0, error instanceof Error ? error.message : 'Bot check failed.', 'CAPTCHA_INVALID');
    }
    if (signal?.aborted) throw aborted();
    try {
      return await postInvestigation(body, token, signal, options.onProgress);
    } catch (error) {
      // Tokens are single-use and expire; one fresh challenge covers a stale or raced token.
      if (attempt === 1 && error instanceof ApiRequestError && error.code === 'CAPTCHA_INVALID') continue;
      throw error;
    }
  }
}
