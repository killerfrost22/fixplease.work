import type { Coordinates, LocationContext, Place } from '../../shared/types.js';
import type { Circle } from '../../shared/pilots.js';
import { ApiError } from '../errors.js';
import { CensusClient } from './census.js';
import { CensusSearchClient } from './census-search.js';
import { ContextService } from './context.js';
import { NominatimClient } from './nominatim.js';
import { OverpassClient } from './overpass.js';
import { PhotonClient } from './photon.js';
import { type Clock, failureReason, realClock, withTimeout } from './support.js';
import { TigerClient } from './tigerweb.js';

/** Search and reverse lookups give up after this, counting time spent in the one-per-second queue. */
const GEOCODER_DEADLINE_MS = 10_000;
const GEOCODER_DOWN = 'The address lookup is not responding right now. Try again in a minute.';

export interface GeoService {
  searchPlaces(query: string, signal?: AbortSignal, within?: Circle): Promise<Place[]>;
  reversePlace(point: Coordinates, signal?: AbortSignal): Promise<Place | null>;
  getLocationContext(point: Coordinates, signal?: AbortSignal): Promise<LocationContext>;
}

export interface GeoOptions {
  clock?: Clock;
  /** Read at call time, so values `dotenv` loads after import still apply. */
  env?: NodeJS.ProcessEnv;
}

/**
 * Each service owns its caches, Overpass backoff, Nominatim queue, and in-flight context lookups. The app uses one,
 * so the pin step and the report share lookups; tests make fresh ones.
 */
export function createGeoService({ clock = realClock, env = process.env }: GeoOptions = {}): GeoService {
  const nominatim = new NominatimClient(clock, env);
  const censusSearch = new CensusSearchClient(clock, env);
  const photon = new PhotonClient(clock, env);
  const context = new ContextService(nominatim, new OverpassClient(clock, env), new TigerClient(clock, env), new CensusClient(clock, env));

  async function geocode<T>(work: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
    try {
      return await work(withTimeout(signal, GEOCODER_DEADLINE_MS));
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      console.warn(`[geo] address lookup failed: ${failureReason(error)}`);
      throw new ApiError(502, GEOCODER_DOWN, 'GEOCODER_UNAVAILABLE');
    }
  }

  /**
   * Runs `fallback` only when Nominatim failed, never when it found nothing. If the fallback fails too or returns
   * `null`, the original GEOCODER_UNAVAILABLE stands: "no matches" would be wrong while the main geocoder is down.
   */
  async function orFallback<T>(main: Promise<T>, fallback: () => Promise<T | null>, signal?: AbortSignal): Promise<T> {
    try {
      return await main;
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      let rescued: T | null = null;
      try {
        rescued = await fallback();
      } catch (fallbackError) {
        if (signal?.aborted) throw signal.reason;
        console.warn(`[geo] address fallback failed: ${failureReason(fallbackError)}`);
      }
      if (rescued === null) throw error;
      return rescued;
    }
  }

  /**
   * Search while Nominatim is down: the Census Geocoder for a street address (it matches only house numbers, so a
   * query without a digit skips it), then Photon for what Census can't match, like a place name. Photon searches the
   * same OpenStreetMap data as Nominatim, so its answer stands even when it finds nothing.
   */
  async function searchWithoutNominatim(query: string, signal?: AbortSignal, within?: Circle): Promise<Place[]> {
    if (/\d/.test(query)) {
      try {
        const places = await censusSearch.search(query, signal, within);
        if (places.length > 0) return places;
      } catch (error) {
        if (signal?.aborted) throw signal.reason;
        console.warn(`[geo] address fallback failed: ${failureReason(error)}`);
      }
    }
    return photon.search(query, signal, within);
  }

  return {
    searchPlaces: (query, signal, within) =>
      orFallback(
        geocode((deadline) => nominatim.search(query, deadline, within), signal),
        () => searchWithoutNominatim(query, signal, within),
        signal,
      ),
    reversePlace: (point, signal) =>
      orFallback(
        geocode(async (deadline) => {
          const details = await nominatim.reverse(point, deadline);
          if (!details.label) return null;
          return { latitude: point.latitude, longitude: point.longitude, label: details.label, address: details.address };
        }, signal),
        () => context.placeFromFacts(point, signal),
        signal,
      ),
    getLocationContext: (point, signal) => context.get(point, signal),
  };
}

const service = createGeoService();

/**
 * Up to 5 places for a free-text query, inside `within` if given. When Nominatim fails, a street address is looked up
 * with the Census Geocoder, and anything else with Photon. Throws `ApiError` `GEOCODER_UNAVAILABLE` when both fail.
 */
export function searchPlaces(query: string, signal?: AbortSignal, within?: Circle): Promise<Place[]> {
  return service.searchPlaces(query, signal, within);
}

/**
 * Address for a pin, or `null` when the geocoder has none. When Nominatim fails, the label is built from the nearest
 * TIGER road and the Census area (no house number). Throws `ApiError` `GEOCODER_UNAVAILABLE` if neither knows the spot.
 */
export function reversePlace(point: Coordinates, signal?: AbortSignal): Promise<Place | null> {
  return service.reversePlace(point, signal);
}

/**
 * Map facts for a pin. Never throws for provider failures; sets `partial` instead. When `signal` aborts, resolves at
 * once with the facts that have arrived. Rejects only if `signal` was already aborted. Concurrent lookups for the same
 * ~11 m cell share one run.
 */
export function getLocationContext(point: Coordinates, signal?: AbortSignal): Promise<LocationContext> {
  return service.getLocationContext(point, signal);
}
