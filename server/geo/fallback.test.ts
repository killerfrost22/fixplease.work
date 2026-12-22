import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { titleCase } from './census-search.js';
import { createGeoService } from './index.js';
import {
  CENSUS_HOST,
  type FakeAnswer,
  NOMINATIM_HOST,
  TIGERWEB_HOST,
  US1_PIN,
  geoEnv,
  installFetch,
  json,
  tigerLine,
  tigerweb,
  us1Roads,
  virtualClock,
} from './test-support.js';

// Shapes copied from live Census Geocoder answers on Dec 22, 2026.
const baltimoreAve = {
  tigerLine: { side: 'L', tigerLineId: '76304804' },
  coordinates: { x: -76.932029289517, y: 38.995618167625 },
  addressComponents: {
    zip: '20740',
    streetName: 'BALTIMORE',
    preType: '',
    city: 'COLLEGE PARK',
    preDirection: '',
    suffixDirection: '',
    fromAddress: '8500',
    state: 'MD',
    suffixType: 'AVE',
    toAddress: '8600',
    suffixQualifier: '',
    preQualifier: '',
  },
  matchedAddress: '8600 BALTIMORE AVE, COLLEGE PARK, MD, 20740',
};
const pennsylvaniaAve = {
  tigerLine: { side: 'L', tigerLineId: '76225813' },
  coordinates: { x: -77.035189204737, y: 38.898702605245 },
  addressComponents: {
    zip: '20500',
    streetName: 'PENNSYLVANIA',
    preType: '',
    city: 'WASHINGTON',
    preDirection: '',
    suffixDirection: 'NW',
    fromAddress: '1600',
    state: 'DC',
    suffixType: 'AVE',
    toAddress: '1648',
    suffixQualifier: '',
    preQualifier: '',
  },
  matchedAddress: '1600 PENNSYLVANIA AVE NW, WASHINGTON, DC, 20500',
};
const found = (...addressMatches: unknown[]) => ({ result: { input: {}, addressMatches } });

const TECUMSEH = { latitude: 39.001391, longitude: -76.969901 };
const unincorporatedPg = {
  result: {
    geographies: {
      Counties: [{ NAME: "Prince George's County", FUNCSTAT: 'A' }],
      States: [{ NAME: 'Maryland', FUNCSTAT: 'A' }],
    },
  },
};
const collegeParkCity = {
  result: {
    geographies: {
      'Incorporated Places': [{ NAME: 'College Park city', BASENAME: 'College Park', FUNCSTAT: 'A' }],
      Counties: [{ NAME: "Prince George's County", FUNCSTAT: 'A' }],
      States: [{ NAME: 'Maryland', FUNCSTAT: 'A' }],
    },
  },
};

type Handler = (url: URL) => FakeAnswer;

let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
});

/** Nominatim is down unless a test says otherwise. */
function setup({ nominatim = () => json({}, 503), census, tiger = tigerweb() }: { nominatim?: Handler; census: Handler; tiger?: Handler }) {
  const clock = virtualClock();
  const fake = installFetch((url) => {
    if (url.hostname === NOMINATIM_HOST) return nominatim(url);
    if (url.hostname === CENSUS_HOST) return census(url);
    if (url.hostname === TIGERWEB_HOST) return tiger(url);
    throw new Error(`unexpected request to ${url.hostname}`);
  }, clock);
  restore = fake.restore;
  return { fake, geo: createGeoService({ clock, env: geoEnv }) };
}

describe('address search when Nominatim fails', () => {
  test('a street address is found with the Census Geocoder and labeled like the rest of the app', async (t) => {
    t.mock.method(console, 'warn', () => undefined);
    const { fake, geo } = setup({
      census: (url) => json(found(url.searchParams.get('address')?.includes('Baltimore') ? baltimoreAve : pennsylvaniaAve)),
    });
    assert.deepEqual(await geo.searchPlaces('8600 Baltimore Avenue, College Park, MD'), [
      {
        latitude: 38.995618167625,
        longitude: -76.932029289517,
        label: '8600 Baltimore Ave, College Park, MD',
        address: {
          houseNumber: '8600',
          road: 'Baltimore Ave',
          locality: 'College Park',
          county: null,
          state: 'MD',
          postcode: '20740',
          country: 'United States',
          countryCode: 'us',
        },
      },
    ]);
    const [whiteHouse] = await geo.searchPlaces('1600 pennsylvania ave nw washington dc');
    assert.equal(whiteHouse.label, '1600 Pennsylvania Ave NW, Washington, DC');

    const request = fake.calls.find((call) => call.url.hostname === CENSUS_HOST);
    assert.equal(request?.url.pathname, '/geocoder/locations/onelineaddress');
    assert.equal(request?.url.searchParams.get('benchmark'), 'Public_AR_Current');
    assert.equal(request?.url.searchParams.get('address'), '8600 Baltimore Avenue, College Park, MD');
    assert.equal(new Headers(request?.init.headers).get('User-Agent'), 'FixPlease/2.0 (+https://fixplease.work)');
  });

  test('Nominatim finding nothing is an answer, so Census is not asked', async () => {
    const { fake, geo } = setup({ nominatim: () => json([]), census: () => json(found(baltimoreAve)) });
    assert.deepEqual(await geo.searchPlaces('8600 Baltimore Avenue, College Park, MD'), []);
    assert.equal(fake.count(CENSUS_HOST), 0);
  });

  test('inside a pilot circle, Census matches outside it are dropped, and none left keeps the geocoder error', async (t) => {
    t.mock.method(console, 'warn', () => undefined);
    const circle = { center: { latitude: 38.9952, longitude: -76.9322 }, radiusMeters: 400 };
    const { geo } = setup({
      census: (url) => json(url.searchParams.get('address')?.startsWith('8600') ? found(pennsylvaniaAve, baltimoreAve) : found(pennsylvaniaAve)),
    });
    const inside = await geo.searchPlaces('8600 Baltimore Ave', undefined, circle);
    assert.deepEqual(inside.map((place) => place.label), ['8600 Baltimore Ave, College Park, MD']);
    await assert.rejects(geo.searchPlaces('1600 Pennsylvania Ave NW', undefined, circle), { code: 'GEOCODER_UNAVAILABLE' });
  });

  test('when Census fails too or finds nothing, the error says the lookup is down, not "no matches"', async (t) => {
    const warn = t.mock.method(console, 'warn', () => undefined);
    let census: FakeAnswer = new Response('Service Unavailable', { status: 503 });
    const { geo } = setup({ census: () => census });
    await assert.rejects(geo.searchPlaces('8600 Baltimore Avenue'), { code: 'GEOCODER_UNAVAILABLE' });
    census = json(found());
    await assert.rejects(geo.searchPlaces('4306 Campus Drive'), { code: 'GEOCODER_UNAVAILABLE' });

    const logged = warn.mock.calls.map((call) => String(call.arguments[0]));
    assert.ok(logged.some((line) => line === '[geo] address fallback failed: geocoding.geo.census.gov answered HTTP 503'), logged.join('\n'));
    for (const line of logged) assert.doesNotMatch(line, /Baltimore|Campus/);
  });

  test('Census capitals become readable street names', () => {
    const cases: Array<[string, string]> = [
      ['16TH ST NW', '16th St NW'],
      ['E ST SE', 'E St SE'],
      ["O'DONNELL ST", "O'Donnell St"],
      ["PRINCE GEORGE'S BLVD", "Prince George's Blvd"],
      ['US HWY 1', 'US Hwy 1'],
      ['WILKES-BARRE', 'Wilkes-Barre'],
    ];
    for (const [raw, readable] of cases) assert.equal(titleCase(raw), readable);
  });
});

describe('pin address when Nominatim fails', () => {
  test('the pin is labeled from the TIGER road and the Census area, never with a house number', async (t) => {
    t.mock.method(console, 'warn', () => undefined);
    let roads = { 8: [tigerLine(TECUMSEH, { NAME: 'Tecumseh St', BASENAME: 'Tecumseh', RTTYP: 'M', MTFCC: 'S1400' }, [[-100, 0], [100, 0]])] };
    let area = unincorporatedPg;
    const { geo } = setup({ census: () => json(area), tiger: (url) => tigerweb({ roads })(url) });
    assert.deepEqual(await geo.reversePlace(TECUMSEH), {
      latitude: TECUMSEH.latitude,
      longitude: TECUMSEH.longitude,
      label: "Tecumseh St, Prince George's County, Maryland",
      address: {
        houseNumber: null,
        road: 'Tecumseh St',
        locality: null,
        county: "Prince George's County",
        state: 'Maryland',
        postcode: null,
        country: 'United States',
        countryCode: 'us',
      },
    });

    // TIGER gives US 1 two street names here and there is no geocoder to pick one, so the route number names it.
    roads = us1Roads() as typeof roads;
    area = collegeParkCity;
    const us1 = await geo.reversePlace(US1_PIN);
    assert.equal(us1?.label, 'US 1, College Park, Maryland');
    assert.equal(us1?.address?.houseNumber, null);
  });

  test('when neither TIGERweb nor Census knows the spot, the geocoder error stands', async (t) => {
    t.mock.method(console, 'warn', () => undefined);
    let down = false;
    const { geo } = setup({
      census: () => (down ? json({}, 500) : json({ result: { geographies: {} } })),
      tiger: (url) => (down ? json({}, 500) : tigerweb()(url)),
    });
    await assert.rejects(geo.reversePlace({ latitude: 51.5007, longitude: -0.1246 }), { code: 'GEOCODER_UNAVAILABLE' });
    down = true;
    await assert.rejects(geo.reversePlace(TECUMSEH), { code: 'GEOCODER_UNAVAILABLE' });
  });
});
