// What the end-to-end server answers instead of the geocoder, the map-data providers, and Gemini. Offices,
// addresses, and URLs are made up (example.org hosts), except the Google search-suggestions markup: the real capture
// from a live report that the dev scenes use, so the result renders Google's own chips as production does.
import { readFileSync } from 'node:fs';
import type { Coordinates, Investigation, LocationContext, Place } from '../shared/types.js';

/** Where the test pins go. EXIF in the photo test carries these coordinates too. */
export const SPOT: Coordinates = { latitude: 38.98582, longitude: -76.94446 };

export const SPOT_LABEL = '4300 Campus Drive, College Park, Maryland';

/** The reverse geocoder's answer for any point: the label, at the point the user pinned. */
export function placeAt(point: Coordinates): Place {
  return {
    latitude: point.latitude,
    longitude: point.longitude,
    label: SPOT_LABEL,
    address: {
      houseNumber: '4300',
      road: 'Campus Drive',
      locality: 'College Park',
      county: 'Prince George’s County',
      state: 'Maryland',
      postcode: '20742',
      country: 'United States',
      countryCode: 'us',
    },
  };
}

export const SEARCH_RESULTS: Place[] = [
  placeAt(SPOT),
  { ...placeAt({ latitude: 38.99, longitude: -76.93 }), label: 'Campus Drive, Hyattsville, Maryland' },
];

export const CONTEXT: LocationContext = {
  road: { name: 'Campus Drive', ref: 'MD 193', kind: 'secondary', operator: null, distanceMeters: 6 },
  campus: null,
  streetLights: [],
  area: {
    municipality: 'College Park',
    municipalityKind: 'city',
    incorporation: 'incorporated',
    county: 'Prince George’s County',
    state: 'Maryland',
    country: 'United States',
    countryCode: 'us',
  },
  partial: false,
};

export const OFFICE = 'Example State Highway Administration';
export const OFFICE_EMAIL = 'district3-maintenance@roads.example.org';

const SUGGESTIONS_HTML = readFileSync(new URL('../src/dev/search-suggestions-live.html', import.meta.url), 'utf8');

/** A confirmed answer. Nothing in it mentions a photo, so it is valid for reports with and without one. */
export const REPORT: Investigation = {
  issue: {
    kind: 'pothole',
    title: 'Pothole in the eastbound lane',
    summary: 'A wide pothole in the eastbound travel lane, next to the bus stop.',
    spot: 'Eastbound lane, next to the bus stop',
    observations: ['Broken edges', 'Standing water nearby'],
  },
  responsibility: {
    verdict: 'confirmed',
    organization: OFFICE,
    department: 'District 3 Maintenance',
    reason: 'Campus Drive here is MD 193, a numbered state route, and the district maintains numbered state routes in this county.',
    evidence: {
      url: 'https://roads.example.org/maintenance/district-3',
      quote: 'District 3 maintains all numbered state routes in Prince George’s and Montgomery counties.',
    },
    reportingUrl: 'https://roads.example.org/report',
    email: { value: OFFICE_EMAIL, sourceUrl: 'https://roads.example.org/contact' },
    phone: { value: '(555) 010-0193', sourceUrl: 'https://roads.example.org/contact' },
  },
  sources: [
    {
      title: 'District 3 maintenance',
      url: 'https://roads.example.org/maintenance/district-3',
      note: 'Says which roads the district covers.',
      official: true,
    },
    { title: 'Contact the district office', url: 'https://roads.example.org/contact', note: null, official: true },
  ],
  warnings: ['If the pothole is deep enough to damage a car, say so, so they can prioritise it.'],
  searchSuggestionsHtml: SUGGESTIONS_HTML,
  context: CONTEXT,
  generatedAt: '2026-12-01T12:00:00.000Z',
};
