import { createHash } from 'node:crypto';
import { test as base, expect, type Page } from '@playwright/test';
import { SPOT } from './data';
import { CLIENT_HEADER } from './harness';

export { expect };

/** 1×1 transparent PNG: what every map tile loads as. */
const BLANK_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

/**
 * Every test runs offline: only the local test servers answer (127.0.0.1, and *.localhost for pilot hosts, which
 * browsers send to the same machine). Map tiles (OpenStreetMap) load as blank squares, so the map behaves as it does
 * online; any other outside request fails as on a dead network.
 */
export const test = base.extend({
  // A private-range address per test (and per repeat), so tests never use up each other's rate limits.
  extraHTTPHeaders: async ({ extraHTTPHeaders }, use, testInfo) => {
    const [a, b, c] = createHash('sha256').update(`${testInfo.testId}/${testInfo.repeatEachIndex}/${testInfo.retry}`).digest();
    await use({ ...extraHTTPHeaders, [CLIENT_HEADER]: `10.${a}.${b}.${c}` });
  },
  context: async ({ context }, use) => {
    await context.route(
      (url) => url.hostname !== '127.0.0.1' && !url.hostname.endsWith('.localhost'),
      (route) =>
        route.request().resourceType() === 'image'
          ? route.fulfill({ status: 200, contentType: 'image/png', body: BLANK_PNG })
          : route.abort('internetdisconnected'),
    );
    await use(context);
  },
});

export const NOTE = 'Deep pothole in the eastbound lane, next to the bus stop.';

/** Opens the report and skips the photo. */
export async function startWithoutPhoto(page: Page, url = '/') {
  await page.goto(url);
  await page.getByRole('button', { name: 'Report without a photo' }).click();
}

/** Types the pin's coordinates and places it; the user still has to confirm it. */
export async function placePinByCoordinates(page: Page) {
  await page.getByText('Enter coordinates instead').click();
  await page.getByLabel('Latitude').fill(String(SPOT.latitude));
  await page.getByLabel('Longitude').fill(String(SPOT.longitude));
  await page.getByRole('button', { name: 'Place the pin' }).click();
}

/** Confirms the pin once its address has loaded (the button stays disabled until then). */
export async function confirmPin(page: Page) {
  await page.getByRole('button', { name: 'Yes, it’s here' }).click();
}

export async function writeNote(page: Page, note = NOTE) {
  await page.getByRole('textbox', { name: 'What’s broken, and where exactly?' }).fill(note);
}

/** The whole no-photo flow up to the send button. */
export async function composeWithoutPhoto(page: Page, url = '/') {
  await startWithoutPhoto(page, url);
  await placePinByCoordinates(page);
  await confirmPin(page);
  await writeNote(page);
}

export const sendButton = (page: Page) => page.getByRole('button', { name: 'Find who fixes it' });

/**
 * How long the answer may take to show after sending: the real bot check (a proof of work that takes about a second
 * on a phone, and several when every test's browser runs one at once) plus the fake lookup's stages.
 */
export const RESULT_WAIT = { timeout: 30_000 };

/**
 * The investigating screen, whatever it says about progress (that copy is still changing). Its heading is where the
 * app puts focus while the lookup runs.
 */
export const investigating = (page: Page) => page.locator('#investigating-title');
