import { z } from 'zod';
import type { CampusFact, Coordinates, RoadFact } from '../../shared/types.js';
import {
  type Clock,
  type PlanePoint,
  ProviderError,
  TtlCache,
  distanceToSegment,
  fetchJson,
  makeProjector,
  pointKey,
  stringTag,
  userAgentFrom,
  withTimeout,
} from './support.js';

/**
 * Census TIGERweb map services (ArcGIS REST), queried by point. Layer IDs checked against each service's `?f=json`
 * listing on Dec 22, 2026:
 * - `Transportation` 2 Primary Roads (S1100), 6 Secondary Roads (S1200), 8 Local Roads (S1400 plus the ramp, alley,
 *   service-road, and path classes). Its other road layers repeat these roads, simplified for small map scales.
 * - `Special_Land_Use_Areas` 2 Colleges and Universities.
 * - `tigerWMS_Current` 80 States, for the postal code in a state route number (`MD 193`).
 */
const BASE_URL = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb';
const ROAD_LAYERS = ['Transportation/MapServer/2', 'Transportation/MapServer/6', 'Transportation/MapServer/8'];
const CAMPUS_LAYER = 'Special_Land_Use_Areas/MapServer/2';
const STATE_LAYER = 'tigerWMS_Current/MapServer/80';
const ROAD_RADIUS_M = 50;
/** Each query answered in ~0.1–0.4 s in probes. Reports wait 4 s for map facts, so a later answer can't help one. */
const TIMEOUT_MS = 4_000;
const CACHE_TTL_MS = 15 * 60_000;

/**
 * MAF/TIGER Feature Class Code → the closest OpenStreetMap `highway` value, so a TIGER road reads like an Overpass one.
 * Classes not listed (S1500 4WD trails, S1710 walkways, S1720 stairways, S1750 Census-internal, S1820 bike paths,
 * S1830 bridle paths) are skipped, as Overpass skips footways and tracks, so a path doesn't hide the street.
 */
const KIND_BY_CLASS: Record<string, string> = {
  S1100: 'motorway', // primary road: limited-access highway
  S1200: 'primary', // secondary road: main artery in the U.S., state, or county highway system
  S1400: 'residential', // local neighborhood road, rural road, city street
  S1630: 'motorway_link', // ramp
  S1640: 'service', // service drive along a limited-access highway
  S1730: 'service', // alley
  S1740: 'service', // private road for service vehicles
  S1780: 'service', // parking lot road
};
/** At equal distance (the pin on an intersection), the bigger road is the better clue. */
const CLASS_RANK: Record<string, number> = { S1100: 0, S1200: 1 };

/** Route types (RTTYP) with a number: Interstate, U.S., state, county, in the order refs are listed. M (common name) and O (other) are street names. */
const ROUTE_RANK: Record<string, number> = { I: 0, U: 1, S: 2, C: 3 };

/** TIGER's landmark abbreviations, spelled out for the campus chip: `Univ of Maryland` → `University of Maryland`. */
const CAMPUS_WORDS: Record<string, string> = {
  Acdmy: 'Academy',
  Cmps: 'Campus',
  Colg: 'College',
  Ctr: 'Center',
  Inst: 'Institute',
  Sch: 'School',
  Smry: 'Seminary',
  Univ: 'University',
};

/** Street-name words normalized for comparing TIGER's `Baltimore Ave` with the geocoder's `Baltimore Avenue`. */
const STREET_WORDS: Record<string, string> = {
  av: 'avenue',
  ave: 'avenue',
  blvd: 'boulevard',
  cir: 'circle',
  ct: 'court',
  dr: 'drive',
  expy: 'expressway',
  fwy: 'freeway',
  hwy: 'highway',
  ln: 'lane',
  pkwy: 'parkway',
  pl: 'place',
  rd: 'road',
  sq: 'square',
  st: 'street',
  ter: 'terrace',
  trl: 'trail',
  n: 'north',
  s: 'south',
  e: 'east',
  w: 'west',
  ne: 'northeast',
  nw: 'northwest',
  se: 'southeast',
  sw: 'southwest',
};

/** Keys come from the provider's text, so inherited names like `constructor` must not match. */
function entry<V>(table: Record<string, V>, key: string): V | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

/** The road TIGER puts nearest the pin, before a name is picked (see `roadFact`). */
export interface TigerRoad {
  /** Every street name TIGER gives that stretch, e.g. `Baltimore Ave` and `W City Ave` for US 1 in College Park. */
  names: string[];
  /** `US 1`, `MD 193;US 1`, or `null`, in the `RoadFact.ref` format. */
  ref: string | null;
  kind: string;
  distanceMeters: number;
}

export interface TigerFacts {
  road: TigerRoad | null;
  campus: CampusFact | null;
}

const Attributes = z.record(z.string(), z.unknown()).catch({});
const Feature = z.object({
  attributes: Attributes.optional(),
  geometry: z
    .object({ paths: z.array(z.array(z.array(z.number()).min(2))) })
    .optional()
    .catch(undefined),
});
type Feature = z.infer<typeof Feature>;
const Body = z.object({ features: z.array(z.unknown()) });
/** ArcGIS reports a failed query as HTTP 200 with an `error` object. */
const ErrorBody = z.object({ error: z.object({ code: z.number().optional() }) });

function featuresOf(body: unknown): Feature[] {
  const failed = ErrorBody.safeParse(body);
  if (failed.success) throw new ProviderError(`TIGERweb answered error ${failed.data.error.code ?? 'without a code'}`);
  const parsed = Body.safeParse(body);
  if (!parsed.success) throw new ProviderError('TIGERweb answer had an unexpected shape');
  return parsed.data.features.flatMap((raw) => {
    const feature = Feature.safeParse(raw);
    return feature.success ? [feature.data] : [];
  });
}

/** Vertices as TIGERweb sent them, `[lon, lat]`; the same stretch has the same numbers in every line it belongs to. */
function segmentKey(a: number[], b: number[]): string {
  const first = `${a[0]},${a[1]}`;
  const second = `${b[0]},${b[1]}`;
  return first < second ? `${first}|${second}` : `${second}|${first}`;
}

interface Nearest {
  distance: number;
  segment: string;
}

function nearestSegment(paths: number[][][], project: (lat: number, lon: number) => PlanePoint): Nearest | null {
  const origin = { x: 0, y: 0 };
  let best: Nearest | null = null;
  const consider = (a: PlanePoint, b: PlanePoint, rawA: number[], rawB: number[]) => {
    const distance = distanceToSegment(origin, a, b);
    if (!best || distance < best.distance) best = { distance, segment: segmentKey(rawA, rawB) };
  };
  for (const path of paths) {
    if (path.length === 0) continue;
    let previous = project(path[0][1], path[0][0]);
    if (path.length === 1) consider(previous, previous, path[0], path[0]);
    for (let i = 1; i < path.length; i++) {
      const next = project(path[i][1], path[i][0]);
      consider(previous, next, path[i - 1], path[i]);
      previous = next;
    }
  }
  return best;
}

function hasSegment(paths: number[][][], segment: string): boolean {
  for (const path of paths) {
    for (let i = 1; i < path.length; i++) if (segmentKey(path[i - 1], path[i]) === segment) return true;
  }
  return false;
}

interface Piece {
  kind: string;
  rank: number;
  routeType: string | null;
  name: string | null;
  baseName: string | null;
  paths: number[][][];
  nearest: Nearest;
}

/** `I 95`, `US 1`, `MD 193`, `CR 622` from the route type and base name; `null` for a street name. */
function routeRef(piece: Piece, state: string | null): string | null {
  if (!piece.routeType || entry(ROUTE_RANK, piece.routeType) === undefined) return null;
  // Base names carry extras: `95 Hov`, `I- 495 Express`.
  const number = piece.baseName?.match(/\d+[A-Z]?/)?.[0];
  if (!number) return null;
  if (piece.routeType === 'I') return `I ${number}`;
  if (piece.routeType === 'U') return `US ${number}`;
  if (piece.routeType === 'C') return `CR ${number}`;
  // Without the state, TIGER's own name (`State Hwy 193`) still says it's a state route.
  return state ? `${state} ${number}` : piece.name;
}

/**
 * The road nearest the pin, from the answers of the three road layers. TIGER keeps one line per name, so the stretch
 * at the pin comes back once for each name it carries (US 1 in College Park: `US Hwy 1`, `Baltimore Ave`, and
 * `W City Ave`). Lines that share the nearest segment are that one stretch; their route numbers become `ref`.
 */
export function parseRoads(layers: unknown[], point: Coordinates, state: string | null): TigerRoad | null {
  const project = makeProjector(point);
  const pieces: Piece[] = [];
  for (const body of layers) {
    for (const feature of featuresOf(body)) {
      const attributes = feature.attributes ?? {};
      const roadClass = stringTag(attributes.MTFCC);
      const kind = roadClass ? entry(KIND_BY_CLASS, roadClass) : undefined;
      const paths = feature.geometry?.paths;
      if (!roadClass || !kind || !paths) continue;
      const nearest = nearestSegment(paths, project);
      if (!nearest) continue;
      pieces.push({
        kind,
        rank: entry(CLASS_RANK, roadClass) ?? 2,
        routeType: stringTag(attributes.RTTYP),
        name: stringTag(attributes.NAME),
        baseName: stringTag(attributes.BASENAME),
        paths,
        nearest,
      });
    }
  }
  if (pieces.length === 0) return null;

  let closest = pieces[0];
  for (const piece of pieces) {
    const { distance } = piece.nearest;
    if (distance < closest.nearest.distance || (distance === closest.nearest.distance && piece.rank < closest.rank)) closest = piece;
  }

  const names: string[] = [];
  const refs: Array<{ rank: number; ref: string }> = [];
  for (const piece of pieces) {
    if (piece !== closest && (piece.nearest.distance > closest.nearest.distance + 0.5 || !hasSegment(piece.paths, closest.nearest.segment))) continue;
    const ref = routeRef(piece, state);
    if (ref) {
      if (!refs.some((known) => known.ref === ref)) refs.push({ rank: entry(ROUTE_RANK, piece.routeType ?? '') ?? 9, ref });
    } else if (piece.name && !names.includes(piece.name)) {
      names.push(piece.name);
    }
  }
  refs.sort((a, b) => a.rank - b.rank);
  return {
    names,
    ref: refs.length > 0 ? refs.map((known) => known.ref).join(';') : null,
    kind: closest.kind,
    distanceMeters: Math.round(closest.nearest.distance),
  };
}

/** When campus areas overlap, the smallest is the most specific (a medical campus inside a university's land). */
export function parseCampus(body: unknown): CampusFact | null {
  let best: { name: string; area: number } | null = null;
  for (const feature of featuresOf(body)) {
    const name = stringTag(feature.attributes?.NAME);
    if (!name) continue;
    const land = feature.attributes?.AREALAND;
    const area = typeof land === 'number' ? land : Number.POSITIVE_INFINITY;
    if (!best || area < best.area) best = { name, area };
  }
  if (!best) return null;
  const name = best.name.replace(/[A-Za-z]+/g, (word) => entry(CAMPUS_WORDS, word) ?? word);
  return { name, operator: null, website: null };
}

export function parseState(body: unknown): string | null {
  for (const feature of featuresOf(body)) {
    const code = stringTag(feature.attributes?.STUSAB);
    if (code) return code;
  }
  return null;
}

function streetWords(name: string): string {
  return name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((word) => entry(STREET_WORDS, word) ?? word)
    .join(' ');
}

/**
 * The `RoadFact` for a TIGER road. When the stretch has several street names, the geocoder's road name for the pin
 * (`mappedName`) picks one. Without it, a stray alternate (`W City Ave` on US 1) could be shown as the street, so a
 * numbered road is named by its route number alone, and an unnumbered one keeps every name TIGER gives it.
 */
export function roadFact(road: TigerRoad, mappedName: string | null): RoadFact {
  let name: string | null = road.names[0] ?? null;
  if (road.names.length > 1) {
    const mapped = mappedName ? streetWords(mappedName) : null;
    name = road.names.find((candidate) => streetWords(candidate) === mapped) ?? (road.ref ? null : road.names.join(' / '));
  }
  return { name, ref: road.ref, kind: road.kind, operator: null, distanceMeters: road.distanceMeters };
}

function at(point: Coordinates): Record<string, string> {
  return {
    geometry: `${point.longitude.toFixed(6)},${point.latitude.toFixed(6)}`,
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    f: 'json',
  };
}

export function buildTigerUrls(point: Coordinates): { roads: string[]; campus: string; state: string } {
  const url = (layer: string, params: Record<string, string>) => `${BASE_URL}/${layer}/query?${new URLSearchParams({ ...at(point), ...params })}`;
  const roadParams = {
    distance: String(ROAD_RADIUS_M),
    units: 'esriSRUnit_Meter',
    outFields: 'NAME,BASENAME,RTTYP,MTFCC',
    returnGeometry: 'true',
    outSR: '4326',
    geometryPrecision: '6',
  };
  return {
    roads: ROAD_LAYERS.map((layer) => url(layer, roadParams)),
    campus: url(CAMPUS_LAYER, { outFields: 'NAME,AREALAND', returnGeometry: 'false' }),
    state: url(STATE_LAYER, { outFields: 'STUSAB', returnGeometry: 'false' }),
  };
}

export class TigerClient {
  readonly #cache: TtlCache<TigerFacts>;

  constructor(
    clock: Clock,
    private readonly env: NodeJS.ProcessEnv,
  ) {
    this.#cache = new TtlCache(CACHE_TTL_MS, clock);
  }

  /** Road within 50 m and the campus containing the pin. Throws `ProviderError` if any query fails, or when aborted. */
  async lookup(point: Coordinates, signal?: AbortSignal): Promise<TigerFacts> {
    const key = pointKey(point);
    const cached = this.#cache.get(key);
    if (cached) return cached.value;
    const request = { signal: withTimeout(signal, TIMEOUT_MS), userAgent: userAgentFrom(this.env) };
    const urls = buildTigerUrls(point);
    const [state, campus, ...roads] = await Promise.all([urls.state, urls.campus, ...urls.roads].map((url) => fetchJson(url, request)));
    const facts = { road: parseRoads(roads, point, parseState(state)), campus: parseCampus(campus) };
    this.#cache.set(key, facts);
    return facts;
  }
}
