import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DETAILS_MAX_LENGTH, DETAILS_MIN_LENGTH_WITHOUT_PHOTO } from '../shared/types.js';
import { ApiError } from './errors.js';
import { parseCoordinates, parseInvestigationRequest, parseSearch } from './validation.js';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x24, 0, 0, 0]), Buffer.from('WEBPVP8 ')]);

const dataUrl = (type: string, bytes: Buffer) => `data:image/${type};base64,${bytes.toString('base64')}`;

function validBody(overrides: Record<string, unknown> = {}) {
  return {
    photoDataUrl: dataUrl('jpeg', JPEG),
    location: {
      latitude: 38.9869,
      longitude: -76.9426,
      label: '4306 Campus Drive, College Park',
      address: {
        houseNumber: '4306',
        road: 'Campus Drive',
        locality: 'College Park',
        county: "Prince George's County",
        state: 'Maryland',
        postcode: '20742',
        country: 'United States',
        countryCode: 'us',
      },
    },
    details: 'Deep pothole in the right lane',
    ...overrides,
  };
}

function rejectsWith(fn: () => unknown, code: string) {
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof ApiError);
    assert.equal(error.code, code);
    assert.equal(error.status, 400);
    return true;
  });
}

test('a well-formed request passes through unchanged', () => {
  const body = validBody();
  assert.deepEqual(parseInvestigationRequest(body), body);
});

test('JPEG, PNG, and WebP photos are accepted when the bytes match the declared type', () => {
  for (const [type, bytes] of [['jpeg', JPEG], ['png', PNG], ['webp', WEBP]] as const) {
    const photoDataUrl = dataUrl(type, bytes);
    assert.equal(parseInvestigationRequest(validBody({ photoDataUrl })).photoDataUrl, photoDataUrl);
  }
});

test('a photo whose bytes do not match its declared type is INVALID_PHOTO', () => {
  rejectsWith(() => parseInvestigationRequest(validBody({ photoDataUrl: dataUrl('jpeg', PNG) })), 'INVALID_PHOTO');
  rejectsWith(() => parseInvestigationRequest(validBody({ photoDataUrl: dataUrl('png', JPEG) })), 'INVALID_PHOTO');
  rejectsWith(() => parseInvestigationRequest(validBody({ photoDataUrl: dataUrl('webp', PNG) })), 'INVALID_PHOTO');
});

test('other formats and broken base64 are INVALID_PHOTO', () => {
  for (const photoDataUrl of [
    dataUrl('gif', Buffer.from('GIF89a......')),
    dataUrl('heic', JPEG),
    `data:image/jpeg;base64,${JPEG.toString('base64')}!!`,
    `data:image/jpeg;base64,${JPEG.toString('base64').slice(0, -1)}`,
    'https://example.invalid/photo.jpg',
    '',
    42,
  ]) {
    rejectsWith(() => parseInvestigationRequest(validBody({ photoDataUrl })), 'INVALID_PHOTO');
  }
});

test('a report without a photo (null or missing) passes when the note describes the problem', () => {
  assert.equal(parseInvestigationRequest(validBody({ photoDataUrl: null })).photoDataUrl, null);
  const { photoDataUrl: _omitted, ...withoutPhoto } = validBody();
  assert.equal(parseInvestigationRequest(withoutPhoto).photoDataUrl, null);
});

test(`without a photo, a note under ${DETAILS_MIN_LENGTH_WITHOUT_PHOTO} characters (trimmed) is DETAILS_REQUIRED`, () => {
  const justEnough = 'x'.repeat(DETAILS_MIN_LENGTH_WITHOUT_PHOTO);
  assert.equal(parseInvestigationRequest(validBody({ photoDataUrl: null, details: `  ${justEnough}  ` })).details, `  ${justEnough}  `);
  for (const details of ['', '   ', 'x'.repeat(DETAILS_MIN_LENGTH_WITHOUT_PHOTO - 1), `  ${'x'.repeat(DETAILS_MIN_LENGTH_WITHOUT_PHOTO - 1)}  `, undefined]) {
    rejectsWith(() => parseInvestigationRequest(validBody({ photoDataUrl: null, details })), 'DETAILS_REQUIRED');
  }
});

test('with a photo, the note stays optional', () => {
  assert.equal(parseInvestigationRequest(validBody({ details: '' })).details, '');
});

test(`details: ${DETAILS_MAX_LENGTH} characters pass, ${DETAILS_MAX_LENGTH + 1} are INVALID_REQUEST`, () => {
  const atLimit = 'x'.repeat(DETAILS_MAX_LENGTH);
  assert.equal(parseInvestigationRequest(validBody({ details: atLimit })).details, atLimit);
  rejectsWith(() => parseInvestigationRequest(validBody({ details: 'x'.repeat(DETAILS_MAX_LENGTH + 1) })), 'INVALID_REQUEST');
  rejectsWith(() => parseInvestigationRequest(validBody({ details: 12 })), 'INVALID_REQUEST');
  assert.equal(parseInvestigationRequest(validBody({ details: undefined })).details, '');
});

test('coordinates out of range, non-numbers, or a bad label are INVALID_LOCATION', () => {
  const base = validBody().location;
  for (const location of [
    { ...base, latitude: 90.0001 },
    { ...base, latitude: -91 },
    { ...base, longitude: 180.5 },
    { ...base, latitude: '38.98' },
    { ...base, label: '' },
    { ...base, label: '   ' },
    { ...base, label: 'x'.repeat(301) },
    { ...base, address: { ...base.address, road: 7 } },
    null,
    undefined,
  ]) {
    rejectsWith(() => parseInvestigationRequest(validBody({ location })), 'INVALID_LOCATION');
  }
});

test('edge coordinates, a 300-character label, and a missing address are accepted', () => {
  const base = validBody().location;
  const location = { latitude: 90, longitude: -180, label: 'x'.repeat(300), address: null };
  assert.deepEqual(parseInvestigationRequest(validBody({ location })).location, location);
  const partial = { ...base, address: { road: 'Campus Drive' } };
  assert.equal(parseInvestigationRequest(validBody({ location: partial })).location.address?.locality, null);
});

test('a body that is not an object is INVALID_REQUEST', () => {
  for (const body of [null, undefined, 'text', [], 5]) {
    rejectsWith(() => parseInvestigationRequest(body), 'INVALID_REQUEST');
  }
});

test('a point is a latitude and longitude, numbers in range', () => {
  assert.deepEqual(parseCoordinates({ latitude: 38.98, longitude: -76.94 }), { latitude: 38.98, longitude: -76.94 });
  assert.deepEqual(parseCoordinates({ latitude: -90, longitude: 180 }), { latitude: -90, longitude: 180 });
  // Nothing but the point is kept.
  assert.deepEqual(parseCoordinates({ latitude: 1, longitude: 2, label: 'Campus Drive' }), { latitude: 1, longitude: 2 });
  for (const body of [
    { latitude: 90.01, longitude: 0 },
    { latitude: 0, longitude: -180.01 },
    // JSON.parse('1e999') is Infinity.
    { latitude: JSON.parse('1e999'), longitude: 0 },
    { latitude: '38.98', longitude: '-76.94' },
    { latitude: 0 },
    { lat: 38.98, lon: -76.94 },
    null,
    undefined,
    [38.98, -76.94],
  ]) {
    rejectsWith(() => parseCoordinates(body), 'INVALID_LOCATION');
  }
});

test('a search query is 2–200 characters after trimming', () => {
  assert.equal(parseSearch({ query: '  College Park  ' }), 'College Park');
  assert.equal(parseSearch({ query: 'ab' }), 'ab');
  assert.equal(parseSearch({ query: 'x'.repeat(200) }).length, 200);
  for (const query of [' a ', '', 'x'.repeat(201), undefined, ['ab', 'cd'], 42]) {
    rejectsWith(() => parseSearch({ query }), 'INVALID_REQUEST');
  }
  rejectsWith(() => parseSearch(undefined), 'INVALID_REQUEST');
  rejectsWith(() => parseSearch({ q: 'College Park' }), 'INVALID_REQUEST');
});
