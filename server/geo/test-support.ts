// Offline helpers for the geo tests. Not a test file itself.
import type { Coordinates } from '../../shared/types.js';
import type { Clock } from './support.js';

export interface VirtualClock extends Clock {
  advance(ms: number): void;
}

/** Time only moves when code sleeps or a test advances it, so spacing checks run instantly. */
export function virtualClock(start = 1_700_000_000_000): VirtualClock {
  let now = start;
  return {
    now: () => now,
    sleep: async (ms, signal) => {
      signal?.throwIfAborted();
      now += ms;
    },
    advance: (ms) => {
      now += ms;
    },
  };
}

export interface FetchCall {
  url: URL;
  init: RequestInit;
  /** Virtual time when the request left, if a clock was given. */
  at: number | null;
}

/** `'hang'` never answers; it rejects when the request's signal aborts. */
export type FakeAnswer = Response | 'hang';

export const geoEnv: NodeJS.ProcessEnv = {
  NOMINATIM_BASE_URL: 'https://nominatim.invalid',
  OVERPASS_URL: 'https://overpass.invalid/api/interpreter',
  PHOTON_BASE_URL: 'https://photon.invalid',
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** Replaces `globalThis.fetch` until `restore()`. */
export function installFetch(handler: (url: URL, init: RequestInit) => FakeAnswer | Promise<FakeAnswer>, clock?: Clock) {
  const original = globalThis.fetch;
  const calls: FetchCall[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    calls.push({ url, init, at: clock ? clock.now() : null });
    init.signal?.throwIfAborted();
    const answer = await handler(url, init);
    if (answer !== 'hang') return answer;
    return new Promise<Response>((_, reject) => {
      init.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
    });
  }) as typeof fetch;
  return {
    calls,
    count: (host: string) => calls.filter((call) => call.url.hostname === host).length,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

export const NOMINATIM_HOST = 'nominatim.invalid';
export const OVERPASS_HOST = 'overpass.invalid';
export const PHOTON_HOST = 'photon.invalid';
export const CENSUS_HOST = 'geocoding.geo.census.gov';
export const TIGERWEB_HOST = 'tigerweb.geo.census.gov';

/** Degrees of latitude per meter, close enough for test geometry. */
export const M = 1 / 111_320;

/** A TIGERweb road feature along `points`, each `[metersNorth, metersEast]` of `origin`, sent as `[lon, lat]` like the service. */
export function tigerLine(origin: Coordinates, attributes: Record<string, string | null>, points: Array<[number, number]>) {
  const lonM = M / Math.cos((origin.latitude * Math.PI) / 180);
  return {
    attributes,
    geometry: { paths: [points.map(([north, east]) => [origin.longitude + east * lonM, origin.latitude + north * M])] },
  };
}

export interface TigerAnswers {
  /** Road features per Transportation layer: 2 primary, 6 secondary, 8 local. */
  roads?: Partial<Record<2 | 6 | 8, unknown[]>>;
  /** Features of the Colleges and Universities layer containing the pin. */
  campus?: unknown[];
  state?: string;
}

/** Answers TIGERweb queries the way the live service does, from the features each layer holds at the pin. */
export function tigerweb({ roads = {}, campus = [], state = 'MD' }: TigerAnswers = {}): (url: URL) => Response {
  return (url) => {
    const layer = url.pathname.match(/\/TIGERweb\/(.+)\/query$/)?.[1];
    if (layer === 'Special_Land_Use_Areas/MapServer/2') return json({ features: campus });
    if (layer === 'tigerWMS_Current/MapServer/80') return json({ features: [{ attributes: { STUSAB: state } }] });
    const roadLayer = Number(layer?.match(/^Transportation\/MapServer\/(2|6|8)$/)?.[1]);
    if (roadLayer === 2 || roadLayer === 6 || roadLayer === 8) return json({ features: roads[roadLayer] ?? [] });
    throw new Error(`unexpected TIGERweb layer ${layer}`);
  };
}

/**
 * US 1 at 8600 Baltimore Ave, College Park, as TIGERweb draws it (Dec 22 probe): one line per name over the same
 * vertices, some drawn in the opposite direction, for each carriageway (6 m and 15 m east), and Quebec St 42 m west.
 */
export const US1_PIN = { latitude: 38.995029, longitude: -76.931966 };
export function us1Roads(): TigerAnswers['roads'] {
  const near: Array<[number, number]> = [
    [-300, 6],
    [0, 6],
    [300, 6],
  ];
  const far: Array<[number, number]> = [
    [-300, 15],
    [300, 15],
  ];
  const secondary = (name: string, routeType: string, baseName: string, reversed = false) => [
    tigerLine(US1_PIN, { NAME: name, BASENAME: baseName, RTTYP: routeType, MTFCC: 'S1200' }, reversed ? [...near].reverse() : near),
    tigerLine(US1_PIN, { NAME: name, BASENAME: baseName, RTTYP: routeType, MTFCC: 'S1200' }, far),
  ];
  return {
    6: [...secondary('W City Ave', 'M', 'City', true), ...secondary('US Hwy 1', 'U', '1'), ...secondary('Baltimore Ave', 'M', 'Baltimore')],
    8: [tigerLine(US1_PIN, { NAME: 'Quebec St', BASENAME: 'Quebec', RTTYP: 'M', MTFCC: 'S1400' }, [[-100, -42], [100, -42]])],
  };
}

/** A promise plus its resolver (`Promise.withResolvers` is ES2024; the project's lib is ES2023). */
export function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
