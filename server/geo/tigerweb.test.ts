import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ProviderError } from './support.js';
import { US1_PIN, tigerLine, us1Roads } from './test-support.js';
import { type TigerRoad, parseCampus, parseRoads, roadFact } from './tigerweb.js';

const PIN = { latitude: 39.001391, longitude: -76.969901 };

function layers(roads = us1Roads()): unknown[] {
  return [2, 6, 8].map((layer) => ({ features: roads?.[layer as 2 | 6 | 8] ?? [] }));
}

function street(name: string, roadClass: string, points: Array<[number, number]>, routeType = 'M', baseName = name) {
  return tigerLine(PIN, { NAME: name, BASENAME: baseName, RTTYP: routeType, MTFCC: roadClass }, points);
}

describe('parseRoads', () => {
  test('one stretch drawn once per name becomes one road: route numbers as ref, every street name kept', () => {
    const road = parseRoads(layers(), US1_PIN, 'MD');
    assert.deepEqual(road, { names: ['W City Ave', 'Baltimore Ave'], ref: 'US 1', kind: 'primary', distanceMeters: 6 });
  });

  test('a street meeting the nearest road at the same corner is not mixed into its names', () => {
    const roads = us1Roads() ?? {};
    // Ends on the vertex nearest the pin, so it is exactly as close as US 1.
    const corner = tigerLine(US1_PIN, { NAME: 'College Ave', BASENAME: 'College', RTTYP: 'M', MTFCC: 'S1400' }, [[0, 6], [0, 200]]);
    const road = parseRoads(layers({ ...roads, 8: [corner, ...(roads[8] ?? [])] }), US1_PIN, 'MD');
    assert.equal(road?.ref, 'US 1');
    assert.ok(!road?.names.includes('College Ave'), `names: ${road?.names.join(', ')}`);
  });

  test('walkways, stairways, bike paths, and bridle paths never hide the street', () => {
    const road = parseRoads(
      [
        {
          features: [
            street('Campus Walk', 'S1710', [[-30, -2], [30, -2]]),
            street('Library Steps', 'S1720', [[-5, 1], [5, 1]]),
            street('Paint Branch Trail', 'S1820', [[-50, 3], [50, 3]]),
            street('Bridle Path', 'S1830', [[-50, -4], [50, -4]]),
            street('Tecumseh St', 'S1400', [[-200, 9], [200, 9]]),
          ],
        },
      ],
      PIN,
      'MD',
    );
    assert.deepEqual(road, { names: ['Tecumseh St'], ref: null, kind: 'residential', distanceMeters: 9 });
  });

  test('picks the road nearest by its segments, not by its vertices', () => {
    const road = parseRoads(
      [
        {
          features: [
            // Vertices 20 m away, but the segment between them passes 12 m from the pin.
            street('Near Rd', 'S1400', [[-16, 12], [16, 12]]),
            street('Vertex Ln', 'S1400', [[0, -14], [0, -40]]),
          ],
        },
      ],
      PIN,
      'MD',
    );
    assert.equal(road?.names[0], 'Near Rd');
    assert.equal(road?.distanceMeters, 12);
  });

  test('refs list Interstate, then U.S., then state routes with the state’s postal code', () => {
    const shared: Array<[number, number]> = [[-200, 4], [200, 4]];
    const answer = (state: string | null) =>
      parseRoads(
        [
          { features: [street('I- 495', 'S1100', shared, 'I', '495'), street('I- 95 Hov', 'S1100', shared, 'I', '95 Hov')] },
          { features: [street('State Hwy 193', 'S1100', shared, 'S', '193'), street('US Hwy 1', 'S1100', shared, 'U', '1')] },
        ],
        PIN,
        state,
      );
    assert.deepEqual(answer('MD'), { names: [], ref: 'I 495;I 95;US 1;MD 193', kind: 'motorway', distanceMeters: 4 });
    // Without the state, TIGER's own name still says it's a state route.
    assert.equal(answer(null)?.ref, 'I 495;I 95;US 1;State Hwy 193');
  });

  test('no road layer answering anything means no road', () => {
    assert.equal(parseRoads(layers({}), PIN, 'MD'), null);
  });

  test('an ArcGIS error answer is a provider failure, not "no road"', () => {
    assert.throws(() => parseRoads([{ error: { code: 400, message: 'Invalid query', details: [] } }], PIN, 'MD'), ProviderError);
    assert.throws(() => parseRoads([{ unexpected: true }], PIN, 'MD'), ProviderError);
  });
});

describe('roadFact', () => {
  const us1: TigerRoad = { names: ['W City Ave', 'Baltimore Ave'], ref: 'US 1', kind: 'primary', distanceMeters: 6 };

  test('the geocoder’s road name picks among TIGER’s names, however it abbreviates', () => {
    assert.deepEqual(roadFact(us1, 'Baltimore Avenue'), { name: 'Baltimore Ave', ref: 'US 1', kind: 'primary', operator: null, distanceMeters: 6 });
  });

  test('without a match, a numbered road is named by its route number alone, never by a guess', () => {
    assert.equal(roadFact(us1, null).name, null);
    assert.equal(roadFact(us1, 'Paint Branch Parkway').name, null);
    assert.equal(roadFact(us1, null).ref, 'US 1');
  });

  test('an unnumbered road with several names keeps them all; a single name is kept as is', () => {
    assert.equal(roadFact({ names: ['Old Post Rd', 'Main St'], ref: null, kind: 'residential', distanceMeters: 3 }, null).name, 'Old Post Rd / Main St');
    assert.equal(roadFact({ names: ['Tecumseh St'], ref: null, kind: 'residential', distanceMeters: 0 }, 'Other Road').name, 'Tecumseh St');
  });
});

describe('parseCampus', () => {
  test('the smallest campus containing the pin wins, with TIGER’s abbreviations spelled out', () => {
    const campus = parseCampus({
      features: [
        { attributes: { NAME: 'Johns Hopkins Univ', AREALAND: 2_000_000 } },
        { attributes: { NAME: 'Johns Hopkins University Medical Cmps', AREALAND: 300_000 } },
      ],
    });
    assert.deepEqual(campus, { name: 'Johns Hopkins University Medical Campus', operator: null, website: null });
    assert.equal(parseCampus({ features: [{ attributes: { NAME: 'Univ of Maryland', AREALAND: 5_000_000 } }] })?.name, 'University of Maryland');
  });

  test('no campus area at the pin means no campus', () => {
    assert.equal(parseCampus({ features: [] }), null);
  });
});
