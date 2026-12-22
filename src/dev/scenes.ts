// Dev-only: `?scene=<name>` freezes the home page in one state for review, with no live calls.
// Loaded by dynamic import behind `import.meta.env.DEV`, so production bundles never include it.
import { LocateError } from '../lib/geolocate';
import { errorMessages } from '../lib/messages';
import { PhotoError, type PreparedPhoto } from '../lib/photo';
import { EMPTY_PIN, type PinState, type Scene } from '../flow/state';
import {
  CONTEXT,
  CONTEXT_PILOT,
  CONTEXT_TOWN,
  PLACE,
  PLACE_PILOT,
  PROGRESS_CHECK,
  PROGRESS_PILOT,
  PROGRESS_SEARCH,
  PROGRESS_SECOND_LOOK,
  REPORT_BEST_MATCH,
  REPORT_BEST_MATCH_NO_PHOTO,
  REPORT_CONFIRMED,
  REPORT_PILOT,
  REPORT_PILOT_PAGE_DOWN,
  REPORT_UNIDENTIFIED,
  SEARCH_RESULTS,
  SEARCH_RESULTS_NEAR,
  fixturePhoto,
} from './fixtures';

const ONLINE = { researchConfigured: true };

const pinAt: PinState = {
  ...EMPTY_PIN,
  point: { latitude: PLACE.latitude, longitude: PLACE.longitude },
  source: 'search',
  place: PLACE,
  placeResolved: true,
};

const confirmed: PinState = { ...pinAt, confirmed: true, context: CONTEXT };

// Pilot scenes: open them on gbs.localhost. Plain `pin` there shows a pin outside the pilot's circle.
const pinAtPilot: PinState = {
  ...EMPTY_PIN,
  point: { latitude: PLACE_PILOT.latitude, longitude: PLACE_PILOT.longitude },
  source: 'search',
  place: PLACE_PILOT,
  placeResolved: true,
};
const confirmedPilot: PinState = { ...pinAtPilot, confirmed: true, context: CONTEXT_PILOT };
const NOTE_PILOT = 'Alley behind the townhouses, by the storm drain. It has been getting bigger for two weeks.';

const NOTE = 'Eastbound lane, right next to the bus stop. It has been getting bigger for two weeks.';
const NOTE_NO_PHOTO = 'Deep pothole in the eastbound lane, right next to the bus stop. Cars swerve around it.';

type SceneBuilder = (photo: PreparedPhoto) => Scene;

const SCENES: Record<string, { gps?: boolean; build: SceneBuilder }> = {
  empty: { build: () => ({ health: ONLINE }) },
  photo: { build: (photo) => ({ health: ONLINE, flow: { photo } }) },
  'photo-gps': { gps: true, build: (photo) => ({ health: ONLINE, flow: { photo } }) },
  pin: { build: (photo) => ({ health: ONLINE, flow: { photo, pin: pinAt } }) },
  'pin-pilot': { build: (photo) => ({ health: ONLINE, flow: { photo, pin: pinAtPilot } }) },
  'note-pilot': { build: (photo) => ({ health: ONLINE, flow: { photo, pin: confirmedPilot, details: NOTE_PILOT } }) },
  'note-pilot-no-photo': { build: () => ({ health: ONLINE, flow: { withoutPhoto: true, pin: confirmedPilot, details: '' } }) },
  'investigating-pilot': {
    build: (photo) => ({ health: ONLINE, flow: { photo, pin: confirmedPilot, details: NOTE_PILOT, phase: 'investigating' } }),
  },
  'investigating-pilot-progress': {
    build: (photo) => ({
      health: ONLINE,
      flow: { photo, pin: confirmedPilot, details: NOTE_PILOT, phase: 'investigating' },
      progress: PROGRESS_PILOT,
    }),
  },
  'result-pilot': {
    build: (photo) => ({
      health: ONLINE,
      flow: { photo, pin: confirmedPilot, details: NOTE_PILOT, phase: 'result', report: REPORT_PILOT },
    }),
  },
  'result-pilot-page-down': {
    build: (photo) => ({
      health: ONLINE,
      flow: { photo, pin: confirmedPilot, details: NOTE_PILOT, phase: 'result', report: REPORT_PILOT_PAGE_DOWN },
    }),
  },
  'pin-results': {
    build: (photo) => ({ health: ONLINE, flow: { photo }, pinUi: { query: 'Campus Drive', results: SEARCH_RESULTS } }),
  },
  'pin-results-near': {
    build: (photo) => ({ health: ONLINE, flow: { photo }, pinUi: { query: '4300 Campus Drive', results: SEARCH_RESULTS_NEAR } }),
  },
  'pin-manual': { build: (photo) => ({ health: ONLINE, flow: { photo }, pinUi: { manualOpen: true } }) },
  'no-photo': { build: () => ({ health: ONLINE, flow: { withoutPhoto: true } }) },
  'note-no-photo': { build: () => ({ health: ONLINE, flow: { withoutPhoto: true, pin: confirmed, details: '' } }) },
  'investigating-no-photo': {
    build: () => ({
      health: ONLINE,
      flow: { withoutPhoto: true, pin: confirmed, details: NOTE_NO_PHOTO, phase: 'investigating' },
    }),
  },
  'result-no-photo': {
    build: () => ({
      health: ONLINE,
      flow: { withoutPhoto: true, pin: confirmed, details: NOTE_NO_PHOTO, phase: 'result', report: REPORT_BEST_MATCH_NO_PHOTO },
    }),
  },
  note: { build: (photo) => ({ health: ONLINE, flow: { photo, pin: confirmed, details: NOTE } }) },
  'note-town': {
    build: (photo) => ({ health: ONLINE, flow: { photo, pin: { ...confirmed, context: CONTEXT_TOWN }, details: NOTE } }),
  },
  'result-unidentified-town': {
    build: (photo) => ({
      health: ONLINE,
      flow: {
        photo,
        pin: { ...confirmed, context: CONTEXT_TOWN },
        details: '',
        phase: 'result',
        report: { ...REPORT_UNIDENTIFIED, context: CONTEXT_TOWN },
      },
    }),
  },
  'note-limit': {
    build: (photo) => ({ health: ONLINE, flow: { photo, pin: confirmed, details: NOTE.repeat(17).slice(0, 1420) } }),
  },
  investigating: {
    build: (photo) => ({ health: ONLINE, flow: { photo, pin: confirmed, details: NOTE, phase: 'investigating' } }),
  },
  'investigating-search': {
    build: (photo) => ({
      health: ONLINE,
      flow: { photo, pin: confirmed, details: NOTE, phase: 'investigating' },
      progress: PROGRESS_SEARCH,
    }),
  },
  'investigating-check': {
    build: (photo) => ({
      health: ONLINE,
      flow: { photo, pin: confirmed, details: NOTE, phase: 'investigating' },
      progress: PROGRESS_CHECK,
    }),
  },
  'investigating-second-look': {
    build: () => ({
      health: ONLINE,
      flow: { withoutPhoto: true, pin: confirmed, details: NOTE_NO_PHOTO, phase: 'investigating' },
      progress: PROGRESS_SECOND_LOOK,
    }),
  },
  'result-confirmed': {
    build: (photo) => ({
      health: ONLINE,
      flow: { photo, pin: confirmed, details: NOTE, phase: 'result', report: REPORT_CONFIRMED },
    }),
  },
  'result-best-match': {
    build: (photo) => ({
      health: ONLINE,
      flow: { photo, pin: confirmed, details: NOTE, phase: 'result', report: REPORT_BEST_MATCH },
    }),
  },
  'result-unidentified': {
    build: (photo) => ({
      health: ONLINE,
      flow: { photo, pin: confirmed, details: '', phase: 'result', report: REPORT_UNIDENTIFIED },
    }),
  },
  offline: {
    build: (photo) => ({ health: { researchConfigured: false }, flow: { photo, pin: confirmed, details: NOTE } }),
  },
  'error-heic': { build: () => ({ health: ONLINE, photoError: new PhotoError('HEIC').message }) },
  'error-too-large': { build: () => ({ health: ONLINE, photoError: new PhotoError('TOO_LARGE').message }) },
  'error-unsupported': { build: () => ({ health: ONLINE, photoError: new PhotoError('UNSUPPORTED').message }) },
  'error-locate-denied': {
    build: (photo) => ({ health: ONLINE, flow: { photo }, pinUi: { locateError: new LocateError('DENIED').message } }),
  },
  'error-locate-insecure': {
    build: (photo) => ({ health: ONLINE, flow: { photo }, pinUi: { locateError: new LocateError('INSECURE').message } }),
  },
  'error-search-empty': {
    build: (photo) => ({ health: ONLINE, flow: { photo }, pinUi: { query: 'zzzz qqq', results: [] } }),
  },
  'error-geocoder': {
    build: (photo) => ({
      health: ONLINE,
      flow: { photo },
      pinUi: { query: 'Campus Drive', searchError: errorMessages.GEOCODER_UNAVAILABLE },
    }),
  },
  'error-rate-limit': {
    build: (photo) => ({
      health: ONLINE,
      flow: { photo, pin: confirmed, details: NOTE, error: errorMessages.RESEARCH_RATE_LIMITED },
    }),
  },
  'error-research-failed': {
    build: (photo) => ({ health: ONLINE, flow: { photo, pin: confirmed, details: NOTE, error: errorMessages.RESEARCH_FAILED } }),
  },
  'error-quota': {
    build: (photo) => ({ health: ONLINE, flow: { photo, pin: confirmed, details: NOTE, error: errorMessages.RESEARCH_QUOTA } }),
  },
  'error-network': {
    build: (photo) => ({ health: ONLINE, flow: { photo, pin: confirmed, details: NOTE, error: errorMessages.NETWORK_ERROR } }),
  },
};

export const SCENE_NAMES = Object.keys(SCENES);

export async function loadScene(name: string): Promise<Scene | null> {
  const entry = SCENES[name];
  if (!entry) {
    console.warn(`Unknown scene "${name}". Try one of: ${SCENE_NAMES.join(', ')}`);
    return null;
  }
  return entry.build(await fixturePhoto(entry.gps ?? false));
}
