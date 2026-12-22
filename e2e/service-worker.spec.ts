import type { Page, Response } from '@playwright/test';
import { OFFICE } from './data';
import { PORT } from './harness';
import { composeWithoutPhoto, expect, RESULT_WAIT, sendButton, test } from './test';

test.use({ serviceWorkers: 'allow' });

/** Waits for the worker the page registers once it's loaded and idle; returns its script URL. */
const workerReady = (page: Page) => page.evaluate(async () => (await navigator.serviceWorker.ready).active?.scriptURL);

/** Every URL in the page's Cache Storage. */
const cachedUrls = (page: Page) =>
  page.evaluate(async () => {
    const urls: string[] = [];
    for (const name of await caches.keys()) {
      for (const request of await (await caches.open(name)).keys()) urls.push(request.url);
    }
    return urls.sort();
  });

/** Fails unless the cache holds the shell and hashed files of this origin, and nothing else. */
function expectShellAndAssetsOnly(urls: string[], origin: string) {
  expect(urls).toContain(`${origin}/`);
  expect(urls.filter((url) => url !== `${origin}/` && !url.startsWith(`${origin}/assets/`))).toEqual([]);
}

const heroTitle = (page: Page) => page.getByRole('heading', { level: 1 });

test('the worker keeps the shell and hashed files, and the page opens offline', async ({ page, context, baseURL }) => {
  await page.goto('/');
  expect(await workerReady(page)).toBe(`${baseURL}/sw.js`);

  // The entry script and styles come with the shell; the fonts the first page already loaded are handed over.
  await expect.poll(() => cachedUrls(page)).toContainEqual(expect.stringMatching(/\/assets\/.+\.woff2$/));
  const urls = await cachedUrls(page);
  expectShellAndAssetsOnly(urls, baseURL!);
  expect(urls).toContainEqual(expect.stringMatching(/\/assets\/index-.+\.js$/));
  expect(urls).toContainEqual(expect.stringMatching(/\/assets\/index-.+\.css$/));

  await context.setOffline(true);
  const reloaded = await page.reload();
  expect(reloaded?.fromServiceWorker()).toBe(true);
  await expect(heroTitle(page)).toHaveText('Something broken? Find who fixes it.');
  // Offline reaches the worker too: a hashed file it never kept fails, so the page above came from the cache.
  expect(await page.evaluate(() => fetch('/assets/never-built.js').then(() => 'loaded', () => 'failed'))).toBe('failed');
  // The API is never answered from a cache: offline, it fails like any network request.
  expect(await page.evaluate(() => fetch('/api/health').then(() => 'loaded', () => 'failed'))).toBe('failed');
});

test('on a connection too weak to wait on, the kept shell opens after 3 s', async ({ page }) => {
  await page.goto('/');
  await workerReady(page);
  // The server holds this answer for 20 s.
  const started = Date.now();
  const response = await page.goto('/?e2e-hold=20000');
  expect(response?.fromServiceWorker()).toBe(true);
  await expect(heroTitle(page)).toHaveText('Something broken? Find who fixes it.');
  const waited = Date.now() - started;
  // Network first: it gave the network its 3 s before opening the kept shell.
  expect(waited).toBeGreaterThanOrEqual(3_000);
  expect(waited).toBeLessThan(10_000);
});

test('a page the worker controls still sends every API request to the server', async ({ page }) => {
  await page.goto('/');
  await workerReady(page);
  await page.reload();
  expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toMatch(/\/sw\.js$/);

  const responses: Response[] = [];
  page.on('response', (response) => responses.push(response));
  await composeWithoutPhoto(page);
  await sendButton(page).click();
  await expect(page.getByRole('heading', { name: OFFICE })).toBeVisible(RESULT_WAIT);

  const api = responses.filter((response) => new URL(response.url()).pathname.startsWith('/api/'));
  expect(api.map((response) => `${response.request().method()} ${new URL(response.url()).pathname}`)).toEqual(
    expect.arrayContaining(['GET /api/captcha/challenge', 'POST /api/investigate']),
  );
  expect(api.filter((response) => response.fromServiceWorker())).toEqual([]);
  // The map's code, loaded on demand, came through the worker.
  const assets = responses.filter((response) => new URL(response.url()).pathname.startsWith('/assets/'));
  expect(assets.some((response) => response.fromServiceWorker())).toBe(true);
  expectShellAndAssetsOnly(await cachedUrls(page), new URL(page.url()).origin);
});

test('each host keeps its own shell: a pilot subdomain opens offline as the pilot', async ({ page, context, baseURL }) => {
  const pilotOrigin = `http://gbs.localhost:${PORT}`;
  await page.goto('/');
  await workerReady(page);
  await page.goto(`${pilotOrigin}/`);
  await workerReady(page);
  await expect(heroTitle(page)).toHaveText('Something broken? Tell the HOA.');

  await context.setOffline(true);
  await page.reload();
  await expect(heroTitle(page)).toHaveText('Something broken? Tell the HOA.');
  await page.goto(`${baseURL}/`);
  await expect(heroTitle(page)).toHaveText('Something broken? Find who fixes it.');
});
