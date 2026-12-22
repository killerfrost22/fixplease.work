// The server Playwright starts for the end-to-end tests: the real app (routes, rate limits, same-origin check, bot
// check, static file serving) over a production build, with the geocoder, map data, and Gemini replaced by fixtures so
// nothing leaves the machine. `E2E_RESEARCH=off` runs it with no research configured, as a deploy without a key.
import { existsSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type { Coordinates, Investigation, InvestigationRequest, ReportProgress } from '../shared/types.js';
import { createApp } from '../server/app.js';
import { createCaptcha } from '../server/captcha.js';
import { loadConfig } from '../server/config.js';
import { ApiError } from '../server/errors.js';
import type { InvestigateOptions } from '../server/research/index.js';
import { CONTEXT, placeAt, REPORT, SEARCH_RESULTS } from './data.js';
import { CLIENT_HEADER } from './harness.js';

const port = Number(process.env.E2E_PORT);
if (!Number.isInteger(port) || port <= 0) throw new Error('Set E2E_PORT to the port to listen on.');

// A temp build keeps a local run off dist/, which `npm start` or another checkout may be serving.
const distDir = resolve(process.env.E2E_DIST_DIR || fileURLToPath(new URL('../dist', import.meta.url)));
if (!existsSync(join(distDir, 'index.html'))) {
  console.error(`No production build in ${distDir}. Run \`npm run build\`, or set E2E_DIST_DIR to a \`vite build --outDir\`.`);
  process.exit(1);
}

const researchOn = process.env.E2E_RESEARCH !== 'off';

/** Long enough for the investigating screen to show each stage, short enough to keep the suite quick. */
const STAGE_MS = 250;

/** Walks the stages office research reports, then answers with the fixture and the map facts for the pin. */
async function investigate(request: InvestigationRequest, options: InvestigateOptions = {}): Promise<Investigation> {
  if (!researchOn) throw new ApiError(503, 'Report lookup is offline right now.', 'RESEARCH_UNAVAILABLE');
  const { signal, onProgress } = options;
  const stages: Array<[ReportProgress['step'], ReportProgress['pages']?]> = [['facts'], ['search'], ['check', { opened: 2, loaded: 2 }]];
  for (const [step, pages] of stages) {
    onProgress?.({ step, state: 'start' });
    // Rejects when the visitor cancels or leaves, as the real pipeline stops.
    await sleep(STAGE_MS, undefined, { signal });
    onProgress?.(pages ? { step, state: 'done', pages } : { step, state: 'done' });
  }
  const context = options.getContext ? await options.getContext(request.location, signal) : null;
  return { ...REPORT, context, generatedAt: new Date().toISOString() };
}

const app = createApp({
  // The default settings (rate limits included), with limits keyed on each test's own address instead of the one
  // address every test connects from.
  config: { ...loadConfig({}), clientIpHeader: CLIENT_HEADER, distDir },
  captcha: createCaptcha(),
  geo: {
    searchPlaces: async () => SEARCH_RESULTS,
    reversePlace: async (point: Coordinates) => placeAt(point),
    getLocationContext: async () => CONTEXT,
  },
  research: { researchConfigured: () => researchOn, investigate },
});

/** `?e2e-hold=<ms>` holds a request's answer, like a connection too weak to wait on. */
function holdIfAsked(request: IncomingMessage, response: ServerResponse) {
  const hold = Number(new URL(request.url ?? '/', 'http://e2e.invalid').searchParams.get('e2e-hold'));
  if (!(hold > 0)) return app(request, response);
  setTimeout(() => {
    if (!request.socket.destroyed) app(request, response);
  }, hold);
}

createServer(holdIfAsked).listen(port, '127.0.0.1', () => {
  console.log(`e2e server (research ${researchOn ? 'on' : 'off'}) serving ${distDir} at http://127.0.0.1:${port}`);
});
