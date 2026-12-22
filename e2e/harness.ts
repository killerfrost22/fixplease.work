// What the tests and the test server (server.ts) agree on.

// From the range the repo keeps free for test servers (the dev servers use 5180 and 8787).
export const PORT = 8811;
/** A second server with no research configured, as a deploy without a Gemini key. */
export const PORT_NO_RESEARCH = 8812;

export const NO_RESEARCH_URL = `http://127.0.0.1:${PORT_NO_RESEARCH}`;

/**
 * Each test sends its own made-up visitor address in this header, and the test server keys rate limits on it, so the
 * real limits apply per test instead of to the whole suite at once.
 */
export const CLIENT_HEADER = 'x-e2e-client';
