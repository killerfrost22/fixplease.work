import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import exifr from 'exifr';
import type { Coordinates, InvestigationRequest, PlaceSearchRequest } from '../shared/types.js';
import { OFFICE, OFFICE_EMAIL, SPOT, SPOT_LABEL } from './data';
import { CAMERA_MAKE, jpegMarkers, withExif } from './exif';
import { NO_RESEARCH_URL } from './harness';
import {
  composeWithoutPhoto,
  confirmPin,
  expect,
  investigating,
  NOTE,
  placePinByCoordinates,
  RESULT_WAIT,
  sendButton,
  startWithoutPhoto,
  test,
  writeNote,
} from './test';

/** A JPEG the browser draws, without metadata of its own. `ground` sets the road's color, to tell photos apart. */
async function drawPhoto(page: Page, ground = '#4a4d50'): Promise<Buffer> {
  const drawn = await page.evaluate((fill) => {
    const canvas = document.createElement('canvas');
    canvas.width = 800;
    canvas.height = 600;
    const context = canvas.getContext('2d')!;
    context.fillStyle = fill;
    context.fillRect(0, 0, 800, 600);
    context.fillStyle = '#1d1e1f';
    context.beginPath();
    context.ellipse(420, 320, 200, 110, -0.2, 0, Math.PI * 2);
    context.fill();
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  }, ground);
  return Buffer.from(drawn, 'base64');
}

test('a report without a photo ends with the office, its sources, and the email filled in', async ({ page }) => {
  await startWithoutPhoto(page);
  await expect(page.getByText('No photo.')).toBeVisible();
  await placePinByCoordinates(page);
  await expect(page.getByText('From the coordinates you entered')).toBeVisible();
  await confirmPin(page);
  await writeNote(page);
  await sendButton(page).click();

  await expect(investigating(page)).toBeVisible();
  const result = page.getByRole('region', { name: OFFICE });
  await expect(result.getByRole('heading', { name: OFFICE })).toBeFocused(RESULT_WAIT);
  await expect(result.getByText('Confirmed on an official site')).toBeVisible();

  const sources = result.getByRole('region', { name: 'How we know' });
  await expect(sources.getByRole('link', { name: 'District 3 maintenance' })).toHaveAttribute(
    'href',
    'https://roads.example.org/maintenance/district-3',
  );
  await expect(sources.getByRole('link', { name: 'Contact the district office' })).toBeVisible();

  await expect(result.getByRole('textbox', { name: 'To', exact: true })).toHaveValue(OFFICE_EMAIL);
  await expect(result.getByRole('textbox', { name: 'Subject' })).toHaveValue(/^Repair request: Pothole in the eastbound lane near /);
  const message = result.getByRole('textbox', { name: 'Message' });
  await expect(message).toHaveValue(/^Hello District 3 Maintenance,/);
  await expect(message).toHaveValue(new RegExp(`Map: .*${SPOT.latitude}`));
  // Without a photo, nothing in the answer or the email may mention one.
  await expect(message).not.toHaveValue(/photo/i);
  await expect(result).not.toContainText(/photo/i);
});

test('photo GPS suggests a pin the user confirms, and the photo is sent without its metadata', async ({ page }) => {
  // Safari's JPEG encoder (Apple's ImageIO) writes an EXIF block and a Photoshop block into every canvas JPEG. Every
  // engine here encodes like that for this test, so the upload is checked against the encoder that adds the most.
  await page.addInitScript(() => {
    const encode = HTMLCanvasElement.prototype.toBlob;
    const segment = (marker: number, text: string) => {
      const length = text.length + 2;
      return [0xff, marker, length >> 8, length & 0xff, ...Array.from(text, (char) => char.charCodeAt(0))];
    };
    const added = new Uint8Array([
      ...segment(0xe1, 'Exif\0\0MM\0*\0\0\0\x08\0\0'),
      ...segment(0xed, 'Photoshop 3.0\x008BIM'),
    ]);
    HTMLCanvasElement.prototype.toBlob = function (callback, ...rest) {
      encode.call(
        this,
        (blob) => {
          if (blob?.type !== 'image/jpeg') return callback(blob);
          void blob.arrayBuffer().then((bytes) => {
            const jpeg = new Uint8Array(bytes);
            callback(new Blob([jpeg.subarray(0, 2), added, jpeg.subarray(2)], { type: blob.type }));
          });
        },
        ...rest,
      );
    };
  });
  await page.goto('/');
  // The browser draws the photo; the test adds a phone's EXIF (camera, time, GPS at the spot).
  const photo = withExif(await drawPhoto(page), SPOT);
  expect(await exifr.gps(photo)).toEqual({ latitude: expect.closeTo(SPOT.latitude, 6), longitude: expect.closeTo(SPOT.longitude, 6) });

  const reverse = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/locations/reverse');
  const chooser = page.waitForEvent('filechooser');
  // Phones offer the camera or the library; a desktop offers a file picker.
  await page.getByRole('button', { name: /^(From your library|Choose a photo)$/ }).click();
  await (await chooser).setFiles({ name: 'pothole.jpg', mimeType: 'image/jpeg', buffer: photo });

  await expect(page.getByText('This photo has a location. We’ll suggest that spot; you confirm it.')).toBeVisible();
  // The suggestion is a pin at the photo's GPS, waiting for the user: not confirmed, and the note still locked.
  const point = (await reverse).postDataJSON() as Coordinates;
  expect(point.latitude).toBeCloseTo(SPOT.latitude, 6);
  expect(point.longitude).toBeCloseTo(SPOT.longitude, 6);
  await expect(page.getByText('From your photo’s location')).toBeVisible();
  await expect(page.getByText('Check it’s right before you confirm.')).toBeVisible();
  await expect(page.getByText(SPOT_LABEL)).toBeVisible();
  await expect(page.getByText('Then, add a clue if you have one.')).toBeVisible();
  await expect(page.getByRole('textbox', { name: /Where exactly/ })).toHaveCount(0);

  await confirmPin(page);
  await page.getByRole('textbox', { name: /Where exactly/ }).fill('Eastbound lane.');
  const posted = page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/api/investigate'));
  await sendButton(page).click();

  const body = (await posted).postDataJSON() as InvestigationRequest;
  expect(body.location.latitude).toBeCloseTo(SPOT.latitude, 6);
  expect(body.location.longitude).toBeCloseTo(SPOT.longitude, 6);
  expect(body.photoDataUrl).toMatch(/^data:image\/jpeg;base64,/);
  const sent = Buffer.from(body.photoDataUrl!.split(',')[1], 'base64');
  expect(jpegMarkers(sent)).not.toContain(0xe1);
  expect(jpegMarkers(sent)).not.toContain(0xed);
  expect(await exifr.parse(sent)).toBeUndefined();
  expect(await exifr.gps(sent)).toBeUndefined();
  expect(sent.includes(CAMERA_MAKE)).toBe(false);

  const result = page.getByRole('region', { name: OFFICE });
  await expect(result.getByRole('heading', { name: OFFICE })).toBeVisible(RESULT_WAIT);
  await expect(result.getByRole('textbox', { name: 'Message' })).toHaveValue(/I've attached a photo\./);
  await expect(result.getByRole('button', { name: 'Save photo' })).toBeVisible();
});

const FIRST_PHOTO = /^(From your library|Choose a photo)$/;

/** Picks `buffer` as the photo through the button named `button` (the first pick, or Replace). */
async function pickPhoto(page: Page, button: RegExp, buffer: Buffer, file = { name: 'pothole.jpg', mimeType: 'image/jpeg' }) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: button }).click();
  await (await chooser).setFiles({ ...file, buffer });
}

test('what the user searches for, pins, and writes never goes into a URL', async ({ page, context }) => {
  // Hosting and proxy logs record every request's URL, so searches, spots, and notes travel only in request bodies.
  const urls: string[] = [];
  context.on('request', (request) => urls.push(request.url()));
  const search = '4300 Campus Drive, College Park';

  await page.goto('/');
  // A photo with GPS: its spot is looked up as an address.
  const reverse = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/locations/reverse');
  await pickPhoto(page, FIRST_PHOTO, withExif(await drawPhoto(page), SPOT));
  expect((await reverse).method()).toBe('POST');
  await expect(page.getByText('From your photo’s location')).toBeVisible();

  const searched = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/locations/search');
  const searchBox = page.getByRole('searchbox', { name: 'Search for an address or place' });
  await searchBox.fill(search);
  await searchBox.press('Enter');
  expect((await searched).postDataJSON() as PlaceSearchRequest).toEqual({ query: search });
  await page.getByRole('region', { name: 'Search results' }).getByRole('button', { name: SPOT_LABEL }).click();
  const facts = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/locations/context');
  await confirmPin(page);
  const point = (await facts).postDataJSON() as Coordinates;
  expect(point.latitude).toBeCloseTo(SPOT.latitude, 6);
  await page.getByRole('textbox', { name: /Where exactly/ }).fill(NOTE);
  await sendButton(page).click();
  const result = page.getByRole('region', { name: OFFICE });
  await expect(result.getByRole('textbox', { name: 'Message' })).toHaveValue(/I've attached a photo\./, RESULT_WAIT);

  const sensitive = [search, SPOT_LABEL, NOTE, OFFICE_EMAIL, String(SPOT.latitude), String(SPOT.longitude)].map((text) =>
    text.slice(0, 12).toLowerCase(),
  );
  const apiCalls = urls.filter((url) => new URL(url).pathname.startsWith('/api/'));
  expect(apiCalls.map((url) => new URL(url).pathname)).toEqual(
    expect.arrayContaining(['/api/locations/reverse', '/api/locations/search', '/api/locations/context', '/api/investigate']),
  );
  const decode = (text: string) => {
    try {
      return decodeURIComponent(text);
    } catch {
      return text;
    }
  };
  for (const url of urls) {
    const readable = decode(url.replace(/\+/g, ' ')).toLowerCase();
    for (const text of sensitive) expect(readable, `${url} contains "${text}"`).not.toContain(text);
  }
  for (const url of apiCalls) expect(new URL(url).search, url).toBe('');
});

test('a HEIC photo opens even where the browser can’t read HEIC, under the site’s Content-Security-Policy', async ({ page }) => {
  // Safari reads HEIC itself, so every browser's own decoder is made to refuse it here: the page then converts the
  // photo with heic-to on the device, in a worker started from a blob: URL, as Chrome and Android always do.
  await page.addInitScript(() => {
    const decode = window.createImageBitmap.bind(window);
    // The wrapper passes its arguments through unchanged; TypeScript can't express that over the overloads.
    window.createImageBitmap = ((...args: Parameters<typeof decode>) =>
      args[0] instanceof Blob && args[0].type === 'image/heic'
        ? Promise.reject(new DOMException('The source image could not be decoded.', 'InvalidStateError'))
        : decode(...args)) as typeof window.createImageBitmap;
  });
  await page.goto('/');
  const heic = readFileSync(new URL('./pothole.heic', import.meta.url));
  await pickPhoto(page, FIRST_PHOTO, heic, { name: 'IMG_0001.HEIC', mimeType: 'image/heic' });
  await expect(page.getByText('No location in this photo. You’ll pick the spot next.')).toBeVisible({ timeout: 45_000 });
  const preview = page.getByRole('img', { name: 'Your photo of the problem' });
  await expect(preview).toHaveAttribute('src', /^data:image\/jpeg;base64,/);
  expect(await preview.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
});

/**
 * Makes the next photo decode wait until the returned function is called, like a large HEIC that takes seconds.
 * Call before `page.goto`.
 */
async function holdNextDecode(page: Page): Promise<{ hold: () => Promise<void>; release: () => Promise<void> }> {
  await page.addInitScript(() => {
    const decode = window.createImageBitmap.bind(window);
    // The wrapper passes its arguments through unchanged; TypeScript can't express that over the overloads.
    const held = (async (...args: Parameters<typeof decode>) => {
      if (window.decodeHold) await window.decodeHold;
      return decode(...args);
    }) as typeof window.createImageBitmap;
    window.createImageBitmap = held;
  });
  return {
    hold: () =>
      page.evaluate(() => {
        window.decodeHold = new Promise((resolve) => (window.releaseDecode = resolve));
      }),
    release: () =>
      page.evaluate(() => {
        window.decodeHold = undefined;
        window.releaseDecode?.();
      }),
  };
}

declare global {
  interface Window {
    /** Set by `holdNextDecode`: photo decoding waits for it. */
    decodeHold?: Promise<void>;
    releaseDecode?: () => void;
  }
}

test('a photo that finishes decoding while the user types never takes the focus away', async ({ page }) => {
  const decoding = await holdNextDecode(page);
  await page.goto('/');
  const drawn = await drawPhoto(page);
  await pickPhoto(page, FIRST_PHOTO, drawn);
  await placePinByCoordinates(page);

  // A replacement starts decoding; meanwhile the user confirms the pin and starts on the note.
  await decoding.hold();
  await pickPhoto(page, /^Replace$/, drawn);
  await confirmPin(page);
  const note = page.getByRole('textbox', { name: /Where exactly/ });
  await note.click();
  await page.keyboard.type('Eastbound lane, ');
  await decoding.release();
  await expect(page.getByRole('button', { name: 'Replace' })).toBeEnabled();
  await page.keyboard.type('by the bus stop.');
  await expect(note).toHaveValue('Eastbound lane, by the bus stop.');
  await expect(note).toBeFocused();
});

test('a replacement that finishes decoding after sending never stands in for the photo that was sent', async ({ page }) => {
  const decoding = await holdNextDecode(page);
  await page.goto('/');
  const first = await drawPhoto(page);
  await pickPhoto(page, FIRST_PHOTO, first);
  await placePinByCoordinates(page);
  await confirmPin(page);
  await page.getByRole('textbox', { name: /Where exactly/ }).fill('Eastbound lane.');

  await decoding.hold();
  await pickPhoto(page, /^Replace$/, await drawPhoto(page, '#8a6d3b'));
  const posted = page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/api/investigate'));
  await sendButton(page).click();
  const sent = ((await posted).postDataJSON() as InvestigationRequest).photoDataUrl;
  await decoding.release();

  const result = page.getByRole('region', { name: OFFICE });
  await expect(result.getByRole('heading', { name: OFFICE })).toBeVisible(RESULT_WAIT);
  // The photo beside the report, and the one to attach, are the one Gemini read.
  await expect(page.getByRole('img', { name: 'Your photo of the problem' })).toHaveAttribute('src', sent!);
  await expect(result.locator('img.send-thumb')).toHaveAttribute('src', sent!);
});

test('Remove keeps the focus in the photo step', async ({ page }) => {
  await page.goto('/');
  await pickPhoto(page, FIRST_PHOTO, await drawPhoto(page));
  await page.getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByRole('heading', { name: 'Step 1: The photo' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Report without a photo' })).toBeVisible();
});

test('a spot the photo only suggested goes away with the photo', async ({ page }) => {
  await page.goto('/');
  const drawn = await drawPhoto(page);
  const pick = (button: RegExp, buffer: Buffer) => pickPhoto(page, button, buffer);
  const suggestion = page.getByText('From your photo’s location');

  await pick(FIRST_PHOTO, withExif(drawn, SPOT));
  await expect(suggestion).toBeVisible();
  await expect(page.getByText(SPOT_LABEL)).toBeVisible();
  // Replaced with a photo that has no location: nothing is suggested, the old photo's spot included.
  await pick(/^Replace$/, drawn);
  await expect(page.getByText('No location in this photo. You’ll pick the spot next.')).toBeVisible();
  await expect(suggestion).toHaveCount(0);
  await expect(page.getByText(SPOT_LABEL)).toHaveCount(0);

  // Removed, then reported without a photo: no spot from it, and no word about a photo where the pin goes.
  await pick(/^Replace$/, withExif(drawn, SPOT));
  await expect(suggestion).toBeVisible();
  await page.getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('button', { name: 'Report without a photo' }).click();
  await expect(page.getByText('No photo.')).toBeVisible();
  await expect(page.getByText(SPOT_LABEL)).toHaveCount(0);
  await expect(page.getByText(/your photo/i)).toHaveCount(0);
});

test('a confirmed spot outlives its photo, but no longer says it came from one', async ({ page }) => {
  await page.goto('/');
  const drawn = await drawPhoto(page);
  const changeSpot = async () => {
    await page.getByRole('button', { name: 'Change the spot' }).click();
    await expect(page.getByText(SPOT_LABEL)).toBeVisible();
    await expect(page.getByText('Your pin', { exact: true })).toBeVisible();
    await expect(page.getByText(/your photo’s location|Check it’s right before you confirm/)).toHaveCount(0);
  };

  // Removed, then reported without a photo: the confirmed spot stays, and changing it says nothing about a photo.
  await pickPhoto(page, FIRST_PHOTO, withExif(drawn, SPOT));
  await confirmPin(page);
  await page.getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('button', { name: 'Report without a photo' }).click();
  await expect(page.getByText('No photo.')).toBeVisible();
  await changeSpot();

  // Replaced with a photo without a location: the spot isn't credited to the new photo.
  await page.goto('/');
  await pickPhoto(page, FIRST_PHOTO, withExif(drawn, SPOT));
  await confirmPin(page);
  await pickPhoto(page, /^Replace$/, drawn);
  await expect(page.getByText('No location in this photo. You’ll pick the spot next.')).toBeVisible();
  await changeSpot();
});

test('a photo with a location added after the pin says it left the pin alone, and does', async ({ page }) => {
  await startWithoutPhoto(page);
  const photo = withExif(await drawPhoto(page), SPOT);
  const leftAlone = page.getByText('This photo has a location, but you’ve already placed the pin, so we left it where it is.');

  // Placed but not confirmed.
  await placePinByCoordinates(page);
  await expect(page.getByText(SPOT_LABEL)).toBeVisible();
  await page.getByRole('button', { name: 'Add a photo after all' }).click();
  await pickPhoto(page, FIRST_PHOTO, photo);
  await expect(leftAlone).toBeVisible();
  await expect(page.getByText(/We’ll suggest that spot/)).toHaveCount(0);
  await expect(page.getByText('From the coordinates you entered')).toBeVisible();

  // Confirmed.
  await confirmPin(page);
  await page.getByRole('button', { name: 'Remove' }).click();
  await pickPhoto(page, FIRST_PHOTO, photo);
  await expect(leftAlone).toBeVisible();
  await expect(page.getByText(/We’ll suggest that spot/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Change the spot' })).toBeVisible();
});

test('Cancel while the lookup runs goes back to the form and keeps the pin and note', async ({ page }) => {
  await composeWithoutPhoto(page);
  // Hold the report request, so Cancel always lands while the lookup is still running.
  const held = page.waitForRequest('**/api/investigate');
  await page.route('**/api/investigate', () => {});
  await sendButton(page).click();
  await expect(investigating(page)).toBeVisible();
  await held;

  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('status').filter({ hasText: /^Cancelled\. Nothing was kept\./ })).toHaveText(
    'Cancelled. Nothing was kept. Your pin and note are still here.',
  );
  await expect(investigating(page)).toHaveCount(0);
  await expect(sendButton(page)).toBeFocused();
  await expect(page.getByText(SPOT_LABEL)).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'What’s broken, and where exactly?' })).toHaveValue(NOTE);
});

test('a failed lookup says so, keeps the pin and note, and puts focus back on the send button', async ({ page }) => {
  await composeWithoutPhoto(page);
  await page.route('**/api/investigate', (route) =>
    route.fulfill({
      status: 502,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Lookup failed.', code: 'RESEARCH_FAILED' }),
    }),
  );
  await sendButton(page).click();

  await expect(page.getByRole('alert')).toHaveText(/We couldn't finish finding who fixes this\. Try again\./, RESULT_WAIT);
  await expect(sendButton(page)).toBeFocused();
  await expect(page.getByText(SPOT_LABEL)).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'What’s broken, and where exactly?' })).toHaveValue(NOTE);
});

test('when the lookup turns out to be offline, focus goes to the notice, since the send button turns off', async ({ page }) => {
  await composeWithoutPhoto(page);
  await page.route('**/api/investigate', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Report lookup is offline right now.', code: 'RESEARCH_UNAVAILABLE' }),
    }),
  );
  await sendButton(page).click();

  const notice = page.getByRole('alert').filter({ hasText: 'That didn’t work.' });
  await expect(notice).toHaveText(/Report lookup is offline right now\./, RESULT_WAIT);
  await expect(sendButton(page)).toBeDisabled();
  await expect(notice).toBeFocused();
});

for (const width of [320, 375]) {
  test(`after a failed lookup the notice and the send button are both in view at ${width} px`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height: 640 });
    await composeWithoutPhoto(page);
    await page.route('**/api/investigate', (route) =>
      route.fulfill({
        status: 429,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Too many.', code: 'RESEARCH_RATE_LIMITED' }),
      }),
    );
    await sendButton(page).click();

    const notice = page.getByRole('alert').filter({ hasText: 'That didn’t work.' });
    await expect(notice).toBeVisible(RESULT_WAIT);
    await expect(sendButton(page)).toBeFocused();
    for (const element of [notice, sendButton(page)]) {
      const box = (await element.boundingBox())!;
      expect(box.y, 'top edge in view').toBeGreaterThanOrEqual(0);
      expect(box.y + box.height, 'bottom edge in view').toBeLessThanOrEqual(640);
    }
  });
}

test('with research not configured, the page says so and the send button stays off', async ({ page }) => {
  await startWithoutPhoto(page, `${NO_RESEARCH_URL}/`);
  const banner = page.getByRole('status').filter({ hasText: 'Report lookup is offline right now.' });
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('You can still pin the spot and write your note');

  await placePinByCoordinates(page);
  await confirmPin(page);
  await writeNote(page);
  await expect(sendButton(page)).toBeDisabled();
  await expect(page.getByText('Report lookup is offline right now. Try again later.')).toBeVisible();
});
