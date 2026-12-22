import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { createGeoService } from './index.js';
import {
  CENSUS_HOST,
  type FakeAnswer,
  M,
  NOMINATIM_HOST,
  OVERPASS_HOST,
  TIGERWEB_HOST,
  US1_PIN,
  deferred,
  geoEnv,
  installFetch,
  json,
  tigerLine,
  tigerweb,
  us1Roads,
  virtualClock,
} from './test-support.js';

const UMD = { latitude: 38.9897, longitude: -76.9378 };

const reverseOnCampus = {
  lat: '38.9897',
  lon: '-76.9378',
  category: 'amenity',
  type: 'university',
  name: 'University of Maryland',
  display_name: 'University of Maryland, Campus Drive, College Park, Maryland, United States',
  address: {
    amenity: 'University of Maryland',
    road: 'Campus Drive',
    town: 'College Park',
    county: "Prince George's County",
    state: 'Maryland',
    country: 'United States',
    country_code: 'us',
  },
  extratags: { website: 'https://umd.edu', operator: 'University System of Maryland' },
};

const overpassAnswer = {
  elements: [
    {
      type: 'way',
      tags: { highway: 'tertiary', name: 'Campus Drive' },
      geometry: [
        { lat: UMD.latitude - 10 * M, lon: UMD.longitude - 0.002 },
        { lat: UMD.latitude - 10 * M, lon: UMD.longitude + 0.002 },
      ],
    },
    { type: 'area', tags: { amenity: 'university', name: 'University of Maryland', website: 'https://umd.edu' } },
    { type: 'node', lat: UMD.latitude + 6 * M, lon: UMD.longitude, tags: { highway: 'street_lamp', operator: 'University of Maryland' } },
  ],
};

/** At 8600 Baltimore Ave the object at the pin is a charger, not the road or a campus. */
const reverseOnUs1 = {
  lat: '38.99503',
  lon: '-76.93197',
  category: 'amenity',
  type: 'charging_station',
  name: 'ChargePoint',
  address: {
    house_number: '8600',
    road: 'Baltimore Avenue',
    city: 'College Park',
    county: "Prince George's County",
    state: 'Maryland',
    country: 'United States',
    country_code: 'us',
  },
};

const umdCampusArea = { attributes: { NAME: 'Univ of Maryland', AREALAND: 5_000_000 } };

const collegePark = {
  municipality: 'College Park',
  municipalityKind: 'city',
  incorporation: 'incorporated',
  county: "Prince George's County",
  state: 'Maryland',
  country: 'United States',
  countryCode: 'us',
};

const censusIncorporated = {
  result: {
    geographies: {
      'Incorporated Places': [{ NAME: 'College Park city', BASENAME: 'College Park', FUNCSTAT: 'A' }],
      Counties: [{ NAME: "Prince George's County", FUNCSTAT: 'A' }],
      States: [{ NAME: 'Maryland', FUNCSTAT: 'A' }],
    },
  },
};

type Answers = Partial<Record<'nominatim' | 'overpass' | 'census' | 'tiger', (url: URL) => FakeAnswer | Promise<FakeAnswer>>>;

let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
});

function setup(answers: Answers = {}) {
  const clock = virtualClock();
  const fake = installFetch((url) => {
    if (url.hostname === NOMINATIM_HOST) return (answers.nominatim ?? (() => json(reverseOnCampus)))(url);
    if (url.hostname === OVERPASS_HOST) return (answers.overpass ?? (() => json(overpassAnswer)))(url);
    if (url.hostname === CENSUS_HOST) return (answers.census ?? (() => json(censusIncorporated)))(url);
    // By default TIGERweb has nothing at the pin, as outside the U.S.
    if (url.hostname === TIGERWEB_HOST) return (answers.tiger ?? tigerweb())(url);
    throw new Error(`unexpected request to ${url.hostname}`);
  }, clock);
  restore = fake.restore;
  return { fake, clock, geo: createGeoService({ clock, env: geoEnv }) };
}

/**
 * Lets fake answers that were already sent be read. A real (short) delay: response bodies are read asynchronously,
 * and nothing outside the service signals when a provider's answer has been taken in.
 */
const settleFakes = () => new Promise((resolve) => setTimeout(resolve, 30));

/** An Overpass answer the test sends when it chooses. */
function lateOverpass() {
  let answer!: (response: Response) => void;
  const response = new Promise<Response>((resolve) => {
    answer = resolve;
  });
  return { respond: () => response, answer: () => answer(json(overpassAnswer)) };
}

describe('getLocationContext', () => {
  test('combines road, campus, lights, and city limits when every provider answers; OSM wins over TIGERweb', async () => {
    const { geo } = setup({
      tiger: tigerweb({
        roads: { 8: [tigerLine(UMD, { NAME: 'Regents Dr', BASENAME: 'Regents', RTTYP: 'M', MTFCC: 'S1400' }, [[-50, 2], [50, 2]])] },
        campus: [umdCampusArea],
      }),
    });
    const context = await geo.getLocationContext(UMD);
    assert.deepEqual(context, {
      road: { name: 'Campus Drive', ref: null, kind: 'tertiary', operator: null, distanceMeters: 10 },
      campus: { name: 'University of Maryland', operator: null, website: 'https://umd.edu/' },
      streetLights: [{ operator: 'University of Maryland', ref: null, distanceMeters: 6 }],
      area: {
        municipality: 'College Park',
        municipalityKind: 'city',
        incorporation: 'incorporated',
        county: "Prince George's County",
        state: 'Maryland',
        country: 'United States',
        countryCode: 'us',
      },
      partial: false,
    });
  });

  test('when Overpass fails, the campus comes from Nominatim and the context is partial', async (t) => {
    t.mock.method(console, 'warn', () => undefined);
    const { geo } = setup({ overpass: () => json({ remark: 'busy' }, 504) });
    const context = await geo.getLocationContext(UMD);
    assert.equal(context.partial, true);
    assert.equal(context.road, null);
    assert.deepEqual(context.streetLights, []);
    assert.deepEqual(context.campus, { name: 'University of Maryland', operator: 'University System of Maryland', website: 'https://umd.edu/' });
    assert.equal(context.area?.incorporation, 'incorporated');
  });

  test('when Overpass fails, TIGERweb fills the road and campus, and the context stays partial for the missing lights', async (t) => {
    t.mock.method(console, 'warn', () => undefined);
    const { fake, geo } = setup({
      nominatim: () => json(reverseOnUs1),
      overpass: () => json({ remark: 'busy' }, 504),
      tiger: tigerweb({ roads: us1Roads(), campus: [umdCampusArea] }),
    });
    const context = await geo.getLocationContext(US1_PIN);
    assert.deepEqual(context, {
      // TIGER also calls this stretch "W City Ave"; the geocoder's road name picks Baltimore Ave.
      road: { name: 'Baltimore Ave', ref: 'US 1', kind: 'primary', operator: null, distanceMeters: 6 },
      campus: { name: 'University of Maryland', operator: null, website: null },
      streetLights: [],
      area: collegePark,
      partial: true,
    });
    const tigerRequests = fake.calls.filter((call) => call.url.hostname === TIGERWEB_HOST);
    assert.ok(tigerRequests.length > 0);
    for (const call of tigerRequests) assert.equal(new Headers(call.init.headers).get('User-Agent'), 'FixPlease/2.0 (+https://fixplease.work)');
  });

  test('a TIGERweb campus Nominatim also names keeps Nominatim’s website; a different one stays TIGER’s', async (t) => {
    t.mock.method(console, 'warn', () => undefined);
    let tigerCampus = 'Univ of Maryland';
    const { geo } = setup({
      overpass: () => json({}, 503),
      tiger: (url) => tigerweb({ campus: [{ attributes: { NAME: tigerCampus, AREALAND: 1 } }] })(url),
    });
    const same = await geo.getLocationContext(UMD);
    assert.deepEqual(same.campus, { name: 'University of Maryland', operator: 'University System of Maryland', website: 'https://umd.edu/' });

    tigerCampus = 'Howard Univ';
    const different = await geo.getLocationContext({ latitude: 38.92, longitude: -77.02 });
    assert.deepEqual(different.campus, { name: 'Howard University', operator: null, website: null });
  });

  test('with Overpass hanging, the lookup answers from TIGERweb within about a second; Overpass’s late answer still reaches the cache', async () => {
    const overpass = lateOverpass();
    const { fake, geo } = setup({ nominatim: () => json(reverseOnUs1), overpass: overpass.respond, tiger: tigerweb({ roads: us1Roads() }) });
    const started = performance.now();
    const early = await geo.getLocationContext(US1_PIN);
    const elapsed = performance.now() - started;
    assert.ok(elapsed < 1_500, `answered after ${Math.round(elapsed)} ms`);
    assert.equal(early.road?.name, 'Baltimore Ave');
    assert.equal(early.road?.ref, 'US 1');
    assert.equal(early.partial, true);

    overpass.answer();
    await settleFakes();
    const later = await geo.getLocationContext(US1_PIN);
    assert.equal(fake.count(OVERPASS_HOST), 1, 'the first Overpass request kept going and its answer was cached');
    assert.equal(later.partial, false);
    assert.equal(later.road?.name, 'Campus Drive');
  });

  test('a deadline abort mid-Overpass hands over the facts already in hand within 250 ms', async () => {
    const { geo } = setup({ nominatim: () => 'hang', overpass: () => 'hang', tiger: tigerweb({ roads: us1Roads() }) });
    const controller = new AbortController();
    const pending = geo.getLocationContext(US1_PIN, controller.signal);
    await settleFakes();
    const abortedAt = performance.now();
    controller.abort(new DOMException('The report stopped waiting', 'TimeoutError'));
    const context = await pending;
    const handover = performance.now() - abortedAt;
    assert.ok(handover < 250, `handed over after ${Math.round(handover)} ms`);
    assert.deepEqual(context, {
      // Without the geocoder's road name, the route number names the road rather than one of TIGER's names.
      road: { name: null, ref: 'US 1', kind: 'primary', operator: null, distanceMeters: 6 },
      campus: null,
      streetLights: [],
      area: collegePark,
      partial: true,
    });
  });

  test('the pin step and the report share one lookup, and the report leaving doesn’t stop it', async () => {
    const overpass = lateOverpass();
    const { fake, geo } = setup({ overpass: overpass.respond });
    const pinStep = geo.getLocationContext(UMD);
    const report = new AbortController();
    const reportContext = geo.getLocationContext({ ...UMD }, report.signal);
    await settleFakes();
    report.abort();
    const handedOver = await reportContext;
    assert.equal(handedOver.partial, true);
    assert.equal(handedOver.area?.municipality, 'College Park');

    overpass.answer();
    const full = await pinStep;
    assert.equal(full.partial, false);
    assert.equal(full.road?.name, 'Campus Drive');
    for (const host of [NOMINATIM_HOST, OVERPASS_HOST, CENSUS_HOST]) assert.equal(fake.count(host), 1, `${host} asked once`);
  });

  test('skips Overpass for 60 s after a failure, then tries again', async (t) => {
    t.mock.method(console, 'warn', () => undefined);
    let overpassUp = false;
    const { fake, clock, geo } = setup({ overpass: () => (overpassUp ? json(overpassAnswer) : json({}, 429)) });
    await geo.getLocationContext(UMD);
    assert.equal(fake.count(OVERPASS_HOST), 1);

    overpassUp = true;
    clock.advance(59_000);
    const during = await geo.getLocationContext({ latitude: 39.1, longitude: -76.9 });
    assert.equal(fake.count(OVERPASS_HOST), 1, 'no Overpass request during backoff');
    assert.equal(during.partial, true);

    clock.advance(2_000);
    const after = await geo.getLocationContext({ latitude: 39.2, longitude: -76.9 });
    assert.equal(fake.count(OVERPASS_HOST), 2);
    assert.equal(after.partial, false);
    assert.equal(after.road?.name, 'Campus Drive');
  });

  test('when Census fails, the area comes from Nominatim and is marked unknown', async (t) => {
    t.mock.method(console, 'warn', () => undefined);
    const { geo } = setup({ census: () => new Response('Service Unavailable', { status: 503 }) });
    const context = await geo.getLocationContext(UMD);
    assert.equal(context.partial, true);
    assert.deepEqual(context.area, {
      municipality: 'College Park',
      municipalityKind: null,
      incorporation: 'unknown',
      county: "Prince George's County",
      state: 'Maryland',
      country: 'United States',
      countryCode: 'us',
    });
  });

  test('outside the U.S. the area is unknown without counting as a failure', async () => {
    const { geo } = setup({
      nominatim: () =>
        json({ lat: '43.66', lon: '-79.39', address: { road: 'College Street', city: 'Toronto', state: 'Ontario', country: 'Canada', country_code: 'ca' } }),
      overpass: () => json({ elements: [] }),
      census: () => json({ result: { geographies: {} } }),
    });
    const context = await geo.getLocationContext({ latitude: 43.66, longitude: -79.39 });
    assert.equal(context.partial, false);
    assert.deepEqual(context.area, {
      municipality: 'Toronto',
      municipalityKind: null,
      incorporation: 'unknown',
      county: null,
      state: 'Ontario',
      country: 'Canada',
      countryCode: 'ca',
    });
  });

  test('every provider failing gives an empty partial context instead of an error', async (t) => {
    t.mock.method(console, 'warn', () => undefined);
    const { geo } = setup({
      nominatim: () => {
        throw new TypeError('fetch failed');
      },
      overpass: () => {
        throw new TypeError('fetch failed');
      },
      census: () => json({ unexpected: true }),
    });
    const context = await geo.getLocationContext(UMD);
    assert.deepEqual(context, { road: null, campus: null, streetLights: [], area: null, partial: true });
  });

  test('a second lookup in the same ~11 m cell makes no new requests', async () => {
    const { fake, geo } = setup();
    const first = await geo.getLocationContext(UMD);
    const requests = fake.calls.length;
    const second = await geo.getLocationContext({ latitude: UMD.latitude + 0.00003, longitude: UMD.longitude - 0.00003 });
    assert.equal(fake.calls.length, requests);
    assert.deepEqual(second, first);
  });

  test('when the only caller leaves, the providers stop and Overpass is not put in backoff', async () => {
    const overpassAsked = deferred();
    let hang = true;
    const { fake, geo } = setup({
      overpass: () => {
        overpassAsked.resolve();
        return hang ? 'hang' : json(overpassAnswer);
      },
    });
    const controller = new AbortController();
    const pending = geo.getLocationContext(UMD, controller.signal);
    await overpassAsked.promise;
    controller.abort();
    const handedOver = await pending;
    assert.equal(handedOver.partial, true);
    assert.equal(handedOver.road, null);
    const overpassRequest = fake.calls.find((call) => call.url.hostname === OVERPASS_HOST);
    assert.equal(overpassRequest?.init.signal?.aborted, true, 'the Overpass request was cancelled');

    hang = false;
    const context = await geo.getLocationContext(UMD);
    assert.equal(fake.count(OVERPASS_HOST), 2);
    assert.equal(context.partial, false);
  });

  test('a caller deadline (AbortSignal.timeout, like the report’s 4 s wait) does not put Overpass in backoff', async () => {
    let hang = true;
    const { fake, geo } = setup({ overpass: () => (hang ? 'hang' : json(overpassAnswer)) });
    // A real AbortSignal.timeout is the point of this test: its TimeoutError reason is what used to start the backoff.
    const handedOver = await geo.getLocationContext(UMD, AbortSignal.timeout(20));
    assert.equal(handedOver.partial, true);

    hang = false;
    const context = await geo.getLocationContext(UMD);
    assert.equal(fake.count(OVERPASS_HOST), 2, 'Overpass is asked again right away');
    assert.equal(context.partial, false);
    assert.equal(context.road?.name, 'Campus Drive');
  });

  test('a Census county without a government falls back to the geocoder’s county, else null', async () => {
    const greenwichCensus = {
      result: {
        geographies: {
          States: [{ NAME: 'Connecticut', BASENAME: 'Connecticut', FUNCSTAT: 'A' }],
          'County Subdivisions': [{ NAME: 'Greenwich town', BASENAME: 'Greenwich', FUNCSTAT: 'A', LSADC: '43' }],
          Counties: [{ NAME: 'Western Connecticut Planning Region', BASENAME: 'Western Connecticut', FUNCSTAT: 'N', LSADC: 'PL' }],
        },
      },
    };
    let county: string | undefined = 'Fairfield County';
    const { geo } = setup({
      nominatim: () =>
        json({ lat: '41.03', lon: '-73.63', address: { road: 'Greenwich Avenue', town: 'Greenwich', county, state: 'Connecticut', country: 'United States', country_code: 'us' } }),
      overpass: () => json({ elements: [] }),
      census: () => json(greenwichCensus),
    });
    const withCounty = await geo.getLocationContext({ latitude: 41.0262, longitude: -73.6282 });
    assert.equal(withCounty.area?.municipality, 'Greenwich');
    assert.equal(withCounty.area?.municipalityKind, 'town');
    assert.equal(withCounty.area?.incorporation, 'incorporated');
    assert.equal(withCounty.area?.county, 'Fairfield County');

    county = undefined;
    const without = await geo.getLocationContext({ latitude: 41.1, longitude: -73.6 });
    assert.equal(without.area?.county, null);
    assert.equal(without.area?.municipality, 'Greenwich');
  });
});
