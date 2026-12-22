import type { AreaFact, CampusFact, Coordinates, LocationContext, Place, PlaceAddress } from '../../shared/types.js';
import type { CensusArea, CensusClient } from './census.js';
import { type NominatimClient, type ReverseDetails, buildLabel } from './nominatim.js';
import type { OverpassClient, OverpassFacts } from './overpass.js';
import { type TigerClient, type TigerFacts, roadFact } from './tigerweb.js';
import { failureReason, pointKey, withTimeout } from './support.js';

/** Upper bound for the whole lookup. Each provider carries its own, shorter deadline (Overpass 6 s, Census 7 s, TIGERweb 4 s). */
const OVERALL_TIMEOUT_MS = 9_000;
/** Includes time spent waiting in the shared one-per-second Nominatim queue. */
const REVERSE_TIMEOUT_MS = 7_000;
/**
 * Once TIGERweb has found the road or the campus and every other provider has answered, callers wait for Overpass
 * only until the lookup is this old. Overpass keeps going after that, so a late answer still lands in its cache for
 * the report that follows the pin step. With nothing from TIGERweb (outside the U.S., or no road within 50 m and no
 * campus), Overpass is the only source left, so callers wait for it.
 */
const OVERPASS_PATIENCE_MS = 1_000;

type Outcome<T> = { ok: true; value: T } | { ok: false; error: unknown };

async function settle<T>(work: Promise<T>): Promise<Outcome<T>> {
  try {
    return { ok: true, value: await work };
  } catch (error) {
    return { ok: false, error };
  }
}

interface Facts {
  reverse: ReverseDetails;
  overpass: OverpassFacts;
  tiger: TigerFacts;
  census: CensusArea | null;
}

/** What each provider has answered so far; a missing key is still running. */
type Settled = { [K in keyof Facts]?: Outcome<Facts[K]> };

/** One run of every provider for a ~11 m cell, shared by everyone who asks about that cell while it runs. */
interface Lookup {
  readonly settled: Settled;
  readonly controller: AbortController;
  /** Resolves when every provider has settled, or when the facts are good enough without Overpass. */
  readonly ready: Promise<void>;
  isReady: boolean;
  waiting: number;
}

function areaFromAddress(address: PlaceAddress | null): AreaFact | null {
  if (!address) return null;
  const { locality, county, state, country, countryCode } = address;
  if (!locality && !county && !state && !country) return null;
  return { municipality: locality, municipalityKind: null, incorporation: 'unknown', county, state, country, countryCode };
}

function areaFromCensus(census: CensusArea, address: PlaceAddress | null): AreaFact {
  return {
    municipality: census.municipality,
    municipalityKind: census.municipalityKind,
    incorporation: census.incorporation,
    county: census.county ?? address?.county ?? null,
    state: census.state ?? address?.state ?? null,
    // Census only answers inside the U.S. and its territories; the geocoder names territories more precisely.
    country: address?.country ?? 'United States',
    countryCode: address?.countryCode ?? 'us',
  };
}

/**
 * TIGERweb's campus area contains the pin, so it comes before Nominatim's, which exists only when the object at the
 * pin is the campus itself. When both name the same campus, Nominatim's copy wins: it carries the website.
 */
function pickCampus(tiger: CampusFact | null, mapped: CampusFact | null): CampusFact | null {
  if (!tiger || !mapped) return tiger ?? mapped;
  const [tigerName, mappedName] = [tiger.name, mapped.name].map((name) => name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim());
  return tigerName === mappedName ? mapped : tiger;
}

/**
 * The context from whatever has arrived. OSM's facts win whenever Overpass answered. When it failed or is still
 * running, TIGERweb fills the road and campus, but nothing replaces the street lights, so `partial` stays true:
 * it is set whenever Nominatim, Overpass, or Census failed or hasn't finished.
 */
function assemble(settled: Settled): LocationContext {
  const reverse = settled.reverse?.ok ? settled.reverse.value : null;
  const overpass = settled.overpass?.ok ? settled.overpass.value : null;
  const tiger = settled.tiger?.ok ? settled.tiger.value : null;
  const census = settled.census?.ok ? settled.census.value : null;
  const address = reverse?.address ?? null;
  return {
    road: overpass ? overpass.road : tiger?.road ? roadFact(tiger.road, address?.road ?? null) : null,
    campus: overpass ? overpass.campus : pickCampus(tiger?.campus ?? null, reverse?.campus ?? null),
    streetLights: overpass?.streetLights ?? [],
    area: census ? areaFromCensus(census, address) : areaFromAddress(address),
    partial: !settled.reverse?.ok || !settled.overpass?.ok || !settled.census?.ok,
  };
}

/** Resolves when `work` does or `signal` aborts, whichever comes first. */
function untilAborted(work: Promise<void>, signal?: AbortSignal): Promise<void> {
  if (!signal) return work;
  return new Promise<void>((resolve) => {
    const done = () => {
      signal.removeEventListener('abort', done);
      resolve();
    };
    signal.addEventListener('abort', done, { once: true });
    void work.then(done);
  });
}

export class ContextService {
  readonly #running = new Map<string, Lookup>();

  constructor(
    private readonly nominatim: NominatimClient,
    private readonly overpass: OverpassClient,
    private readonly tiger: TigerClient,
    private readonly census: CensusClient,
  ) {}

  /**
   * Never throws for provider failures: missing facts stay empty and `partial` is set. When `signal` aborts (a report's
   * 4 s wait), resolves at once with the facts that have arrived. Rejects only if `signal` was aborted before the call.
   * The pin step's lookup and the report's for the same spot share one run, so the report reuses work already started.
   */
  async get(point: Coordinates, signal?: AbortSignal): Promise<LocationContext> {
    signal?.throwIfAborted();
    const key = pointKey(point);
    const lookup = this.#running.get(key) ?? this.#start(point, key);
    lookup.waiting++;
    await untilAborted(lookup.ready, signal);
    lookup.waiting--;
    // The last caller gave up: stop asking providers, as nobody is waiting for the answer.
    if (!lookup.isReady && lookup.waiting === 0) {
      if (this.#running.get(key) === lookup) this.#running.delete(key);
      lookup.controller.abort(signal?.reason);
    }
    return assemble(lookup.settled);
  }

  /**
   * A label for the pin from the road TIGERweb finds and the Census area, for when Nominatim is down. It never has
   * a house number. `null` when neither provider knows anything about the spot.
   */
  async placeFromFacts(point: Coordinates, signal?: AbortSignal): Promise<Place | null> {
    const [tiger, census] = await Promise.all([settle(this.tiger.lookup(point, signal)), settle(this.census.lookup(point, signal))]);
    signal?.throwIfAborted();
    if (!tiger.ok) console.warn(`[geo] address fallback: TIGERweb lookup failed: ${failureReason(tiger.error)}`);
    if (!census.ok) console.warn(`[geo] address fallback: Census lookup failed: ${failureReason(census.error)}`);
    const road = tiger.ok && tiger.value.road ? roadFact(tiger.value.road, null) : null;
    const area = census.ok ? census.value : null;
    // Both providers cover only the U.S., so either one answering places the pin there.
    const inUs = road !== null || area !== null;
    const address: PlaceAddress = {
      houseNumber: null,
      road: road?.name ?? road?.ref?.split(';')[0] ?? null,
      locality: area?.municipality ?? null,
      county: area?.county ?? null,
      state: area?.state ?? null,
      postcode: null,
      country: inUs ? 'United States' : null,
      countryCode: inUs ? 'us' : null,
    };
    const label = buildLabel(null, address, null);
    return label ? { latitude: point.latitude, longitude: point.longitude, label, address } : null;
  }

  #start(point: Coordinates, key: string): Lookup {
    const controller = new AbortController();
    const overall = withTimeout(controller.signal, OVERALL_TIMEOUT_MS);
    const settled: Settled = {};
    let markReady!: () => void;
    const lookup: Lookup = {
      settled,
      controller,
      ready: new Promise<void>((resolve) => {
        markReady = () => {
          lookup.isReady = true;
          resolve();
        };
      }),
      isReady: false,
      waiting: 0,
    };
    this.#running.set(key, lookup);

    let patienceOver = false;
    const readyWithoutOverpass = () => {
      const tiger = settled.tiger?.ok ? settled.tiger.value : null;
      if (patienceOver && settled.reverse && settled.census && (tiger?.road || tiger?.campus)) markReady();
    };
    const patience = setTimeout(() => {
      patienceOver = true;
      readyWithoutOverpass();
    }, OVERPASS_PATIENCE_MS);

    const arrived = (outcome: Outcome<unknown>, provider: string | null) => {
      // A run stopped because every caller left isn't a provider failure. Overpass logs its own when it backs off.
      if (!outcome.ok && provider && !controller.signal.aborted) {
        console.warn(`[geo] map facts: ${provider} failed: ${failureReason(outcome.error)}`);
      }
      readyWithoutOverpass();
    };

    void Promise.all([
      settle(this.nominatim.reverse(point, withTimeout(overall, REVERSE_TIMEOUT_MS))).then((outcome) => {
        settled.reverse = outcome;
        arrived(outcome, 'address lookup');
      }),
      settle(this.overpass.lookup(point, overall)).then((outcome) => {
        settled.overpass = outcome;
        arrived(outcome, null);
      }),
      settle(this.tiger.lookup(point, overall)).then((outcome) => {
        settled.tiger = outcome;
        arrived(outcome, 'TIGERweb lookup');
      }),
      settle(this.census.lookup(point, overall)).then((outcome) => {
        settled.census = outcome;
        arrived(outcome, 'Census lookup');
      }),
    ]).then(() => {
      clearTimeout(patience);
      if (this.#running.get(key) === lookup) this.#running.delete(key);
      markReady();
    });
    return lookup;
  }
}
