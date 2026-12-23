import type { ApiErrorCode } from '../../shared/types';
import { ApiRequestError } from './api';
import { LocateError } from './geolocate';
import { PhotoError } from './photo';

/** What the app says for each API failure. Written to the user; never includes provider text. */
export const errorMessages: Record<ApiErrorCode | 'NETWORK_ERROR', string> = {
  // Any request can get this (a proxy's own 4xx page lands here), address search and the pin's address included, so
  // it names nothing the user may not have yet. A report gets its own wording from `messageForReport`.
  INVALID_REQUEST: "Something about that request didn't look right. Reload the page and try again.",
  INVALID_PHOTO: "We couldn't read that photo. Try another one, or take a new photo.",
  INVALID_LOCATION: "That pin isn't a spot we can look up. Move it and try again.",
  OUTSIDE_PILOT_AREA: 'That pin is outside the pilot area. Move it inside the dashed circle and try again.',
  PAYLOAD_TOO_LARGE: 'That photo is too large to send. Try a smaller one.',
  FORBIDDEN_ORIGIN: "That request didn't come from the Fix Please page. Reload the page and try again.",
  CAPTCHA_REQUIRED: "The bot check didn't run. Reload the page and try again.",
  CAPTCHA_INVALID: "The bot check didn't go through. Try again.",
  RATE_LIMITED: "You're going a bit fast. Wait a minute and try again.",
  RESEARCH_RATE_LIMITED: "That's a lot of reports in a short time. Give it a few minutes and try again.",
  RESEARCH_UNAVAILABLE: 'Report lookup is offline right now.',
  RESEARCH_QUOTA: "We've hit our lookup limit for now. Try again later.",
  RESEARCH_FAILED: "We couldn't finish finding who fixes this. Try again.",
  GEOCODER_UNAVAILABLE: "Address lookup isn't responding right now. Tap the map to drop the pin instead.",
  NOT_FOUND: "We couldn't find that. Reload the page and try again.",
  INTERNAL_ERROR: 'Something went wrong. Try again.',
  DETAILS_REQUIRED: "Without a photo, tell us what's broken in your note.",
  NETWORK_ERROR: "We couldn't reach Fix Please. Check your connection and try again.",
};

/**
 * `messageFor`, for a failed report: the general error names what the report has, the photo only when there is one
 * (photo problems have their own codes, but a proxy refusing the request lands here).
 */
export function messageForReport(error: unknown, hasPhoto: boolean): string | null {
  if (error instanceof ApiRequestError && error.code === 'INVALID_REQUEST') {
    return hasPhoto
      ? "Something in the report didn't look right. Check the photo, pin, and note, then try again."
      : "Something in the report didn't look right. Check the pin and your note, then try again.";
  }
  return messageFor(error);
}

/** The message to show for any error the lib throws, or `null` when the user cancelled. */
export function messageFor(error: unknown): string | null {
  if (error instanceof ApiRequestError) {
    return error.code === 'ABORTED' ? null : errorMessages[error.code];
  }
  if (error instanceof DOMException && error.name === 'AbortError') return null;
  // Photo and location errors are written for the user where they are thrown.
  if (error instanceof PhotoError || error instanceof LocateError) return error.message;
  return errorMessages.INTERNAL_ERROR;
}
