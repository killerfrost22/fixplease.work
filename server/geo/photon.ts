import { z } from 'zod';
import type { Place, PlaceAddress } from '../../shared/types.js';
import { type Circle, insideCircle } from '../../shared/pilots.js';
import { buildLabel, normalizeQuery, viewboxAround } from './nominatim.js';
import { type Clock, ProviderError, TtlCache, baseUrlFrom, fetchJson, stringTag, userAgentFrom, withTimeout } from './support.js';

/**
 * Photon, komoot's geocoder over OpenStreetMap data (https://photon.komoot.io, "please be fair - extensive usage
 * will be throttled"). The last search fallback: asked only when Nominatim failed and the Census Geocoder matched
 * nothing, so a place name like `McKeldin Library` is still found while Nominatim is down.
 */
const DEFAULT_BASE_URL = 'https://photon.komoot.io';
const TIMEOUT_MS = 6_000;
const CACHE_TTL_MS = 5 * 60_000;
const SEARCH_LIMIT = 5;

const Feature = z.object({
  geometry: z.object({ coordinates: z.tuple([z.number(), z.number()]) }),
  properties: z.record(z.string(), z.unknown()).catch({}),
});

const Body = z.object({ features: z.array(z.unknown()) });

/**
 * Photon's address fields. `county` stays empty: Photon drops the word "County" (`Prince George's`), which would
 * read as a place of its own in a label, and adding it back would be a guess (Louisiana has parishes).
 */
function addressFrom(properties: Record<string, unknown>): PlaceAddress | null {
  const address: PlaceAddress = {
    houseNumber: stringTag(properties.housenumber),
    // A street result is named after the street itself.
    road: stringTag(properties.street) ?? (properties.type === 'street' ? stringTag(properties.name) : null),
    locality: stringTag(properties.city),
    county: null,
    state: stringTag(properties.state),
    postcode: stringTag(properties.postcode),
    country: stringTag(properties.country),
    countryCode: stringTag(properties.countrycode)?.toLowerCase() ?? null,
  };
  return Object.values(address).some((value) => value !== null) ? address : null;
}

export function toPhotonPlaces(body: unknown): Place[] {
  const parsed = Body.safeParse(body);
  if (!parsed.success) throw new ProviderError('Photon answer had an unexpected shape');
  const places: Place[] = [];
  for (const raw of parsed.data.features) {
    const feature = Feature.safeParse(raw);
    if (!feature.success) continue;
    const [longitude, latitude] = feature.data.geometry.coordinates;
    if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) continue;
    const address = addressFrom(feature.data.properties);
    const label = buildLabel(feature.data.properties.name, address, null);
    if (!label) continue;
    places.push({ latitude, longitude, label, address });
    if (places.length === SEARCH_LIMIT) break;
  }
  return places;
}

export class PhotonClient {
  readonly #cache: TtlCache<Place[]>;

  constructor(
    clock: Clock,
    private readonly env: NodeJS.ProcessEnv,
  ) {
    this.#cache = new TtlCache(CACHE_TTL_MS, clock);
  }

  /** Up to 5 places, only those inside `within` if given. Throws `ProviderError` on failure, or when aborted. */
  async search(query: string, signal?: AbortSignal, within?: Circle): Promise<Place[]> {
    const bbox = within ? viewboxAround(within) : null;
    const key = bbox ? `${normalizeQuery(query)}\n${bbox}` : normalizeQuery(query);
    let places = this.#cache.get(key)?.value;
    if (!places) {
      const params = new URLSearchParams({ q: query.trim(), limit: String(SEARCH_LIMIT) });
      if (bbox) params.set('bbox', bbox);
      const body = await fetchJson(`${baseUrlFrom(this.env.PHOTON_BASE_URL, DEFAULT_BASE_URL)}/api/?${params}`, {
        signal: withTimeout(signal, TIMEOUT_MS),
        userAgent: userAgentFrom(this.env),
      });
      places = toPhotonPlaces(body);
      this.#cache.set(key, places);
    }
    // `bbox` is the square around the circle; its corners are outside it.
    return within ? places.filter((place) => insideCircle(within, place)) : places;
  }
}
