import { z } from 'zod';
import type { Place, PlaceAddress } from '../../shared/types.js';
import { type Circle, insideCircle } from '../../shared/pilots.js';
import { buildLabel, normalizeQuery } from './nominatim.js';
import { type Clock, ProviderError, TtlCache, fetchJson, stringTag, userAgentFrom, withTimeout } from './support.js';

/**
 * Census Geocoder, one-line address search. Documented at
 * https://geocoding.geo.census.gov/geocoder/Geocoding_Services_API.html (last updated 02/2026).
 * The fallback for when Nominatim fails. It matches street addresses against TIGER address ranges, so it finds
 * `8600 Baltimore Avenue, College Park, MD` but not a place name like `Stamp Student Union`.
 */
const ENDPOINT = 'https://geocoding.geo.census.gov/geocoder/locations/onelineaddress';
const TIMEOUT_MS = 7_000;
const CACHE_TTL_MS = 5 * 60_000;
const SEARCH_LIMIT = 5;

/** Directionals and route prefixes stay capitals: `PENNSYLVANIA AVE NW` → `Pennsylvania Ave NW`, `US HWY 1` → `US Hwy 1`. */
const UPPER_WORDS: Record<string, true> = { NE: true, NW: true, SE: true, SW: true, US: true };

/**
 * Census answers in capitals. `BALTIMORE AVE` → `Baltimore Ave`, `16TH ST NW` → `16th St NW`, `E ST` → `E St`,
 * `O'DONNELL` → `O'Donnell`, `PRINCE GEORGE'S` → `Prince George's`. Single letters are directionals or letter streets.
 */
export function titleCase(text: string): string {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      const upper = word.toUpperCase();
      if (upper.length === 1 || UPPER_WORDS[upper] === true) return upper;
      return word
        .toLowerCase()
        .replace(/(^|-)([a-z])/g, (_, before: string, letter: string) => before + letter.toUpperCase())
        .replace(/'([a-z])(?=[a-z])/g, (_, letter: string) => `'${letter.toUpperCase()}`);
    })
    .join(' ');
}

const Match = z.object({
  matchedAddress: z.unknown().optional(),
  coordinates: z.object({ x: z.number(), y: z.number() }),
  addressComponents: z.record(z.string(), z.unknown()).optional().catch(undefined),
});
type Match = z.infer<typeof Match>;

const Body = z.object({
  result: z.object({ addressMatches: z.array(z.unknown()) }),
});

const STREET_PARTS = ['preQualifier', 'preDirection', 'preType', 'streetName', 'suffixType', 'suffixDirection', 'suffixQualifier'];

/** `matchedAddress` is `8600 BALTIMORE AVE, COLLEGE PARK, MD, 20740`; the house number appears only there. */
function addressFrom(match: Match): PlaceAddress {
  const parts = match.addressComponents ?? {};
  const firstSegment = stringTag(match.matchedAddress)?.split(',')[0].trim() ?? '';
  const houseNumber = firstSegment.match(/^(\d[\dA-Z-]*)\s/)?.[1] ?? null;
  const street =
    STREET_PARTS.map((part) => stringTag(parts[part]))
      .filter(Boolean)
      .join(' ') || (houseNumber ? firstSegment.slice(houseNumber.length) : firstSegment).trim();
  const city = stringTag(parts.city);
  const road = street ? titleCase(street) : null;
  return {
    houseNumber: road ? houseNumber : null,
    road,
    // The postal city: like Nominatim's locality, not proof of city limits.
    locality: city ? titleCase(city) : null,
    county: null,
    state: stringTag(parts.state)?.toUpperCase() ?? null,
    postcode: stringTag(parts.zip),
    // The Census Bureau geocodes U.S. addresses only.
    country: 'United States',
    countryCode: 'us',
  };
}

export function toCensusPlaces(body: unknown): Place[] {
  const parsed = Body.safeParse(body);
  if (!parsed.success) throw new ProviderError('Census address answer had an unexpected shape');
  const places: Place[] = [];
  for (const raw of parsed.data.result.addressMatches) {
    const match = Match.safeParse(raw);
    if (!match.success) continue;
    const { x: longitude, y: latitude } = match.data.coordinates;
    if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) continue;
    const address = addressFrom(match.data);
    const label = buildLabel(null, address, null);
    if (!label) continue;
    places.push({ latitude, longitude, label, address });
    if (places.length === SEARCH_LIMIT) break;
  }
  return places;
}

export class CensusSearchClient {
  readonly #cache: TtlCache<Place[]>;

  constructor(
    clock: Clock,
    private readonly env: NodeJS.ProcessEnv,
  ) {
    this.#cache = new TtlCache(CACHE_TTL_MS, clock);
  }

  /** Up to 5 matches, only those inside `within` if given. Throws `ProviderError` on failure, or when aborted. */
  async search(query: string, signal?: AbortSignal, within?: Circle): Promise<Place[]> {
    const key = normalizeQuery(query);
    let places = this.#cache.get(key)?.value;
    if (!places) {
      const params = new URLSearchParams({ address: query.trim(), benchmark: 'Public_AR_Current', format: 'json' });
      const body = await fetchJson(`${ENDPOINT}?${params}`, {
        signal: withTimeout(signal, TIMEOUT_MS),
        userAgent: userAgentFrom(this.env),
      });
      places = toCensusPlaces(body);
      this.#cache.set(key, places);
    }
    return within ? places.filter((place) => insideCircle(within, place)) : places;
  }
}
