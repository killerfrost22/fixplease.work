# fixplease.work (Fix Please) — TODO

Phone-first web app: snap a photo of broken infrastructure, pin the spot, and get who is responsible plus a ready-to-send email; the user attaches the photo and sends it from their own account. No accounts, no database.

The original plan (a public report database with tracking codes, a browse map, and statuses) was replaced by the current no-database design. Items from that plan that conflict with it are listed under [Dropped](#dropped-from-the-original-plan).

**Rebuild (2026-11-07).** GullHacks rules forbid code written before the event, and the first version of the app was a pre-event prototype. Starting after hacking opened (Saturday, Nov 7, 12:00), the whole app was rewritten from scratch on branch `feat/rebuild`: new server, new client, new visual identity, same product and API. The prototype's code was deleted, not reused.

**Result.** Fix Please won two prizes at GullHacks 2026 (Nov 7–8): **Winner, Public Systems & Infrastructure** and **Winner, [MLH] Build Your Hackathon A-Team with SpaceXSI**. Devpost: https://devpost.com/software/fixplease. Demo video: https://www.youtube.com/watch?v=sM84YLBRj4I.

**Status (as of 2026-12-22, `main`)**
- Live at https://fixplease.work on Render, behind Cloudflare. DNS stays at Porkbun (the apex A record points at Render). `/api/health` shows `researchConfigured: true`, and `http://` and `www` redirect (301) to `https://fixplease.work/`. Live reports are recorded below (Nov 20, Dec 21, Dec 22).
- Domain: `fixplease.work`, registered at Porkbun on 2026-11-07 (renews 2027-11-07).
- Only `main` is left. The merged feature branches were deleted locally and on GitHub on Nov 9.
- CI: `.github/workflows/ci.yml` runs `npm ci`, `npm test`, and `npm run build`, and an `e2e` job runs the Playwright tests against the build in Chromium and WebKit, on pushes to `main` and on pull requests (unit job since Dec 21; e2e since Dec 22, WebKit since `e162ac9`). Both pass on `1fbce09`; the e2e job runs in the Playwright image in about 1.5 min (36 passed).
- **Greenbelt Station pilot** is live at https://gbs.fixplease.work since Nov 20. Porkbun has a `CNAME` from `gbs` to `fixplease.onrender.com`, and it's a custom domain on the same Render service, with a Google Trust Services certificate valid to Feb 18, 2027 (Render renews it). Setup steps are in the README under [Deploy → Pilot subdomain](README.md#pilot-subdomain).

Live on Dec 22, after deploying `843057b` (Render served each push within about a minute):
- Rate limits now count each visitor: four requests, three of them with spoofed `X-Forwarded-For` or `X-Real-IP` headers, all got the same `pk`, equal to base64 of the first 12 hex characters of sha256 of the IP Cloudflare saw. A forged `CF-Connecting-IP` gets Cloudflare's 403 on all three hosts (fixplease.work, gbs.fixplease.work, fixplease.onrender.com).
- Map facts from Render with Overpass failing: US 1 at 8600 Baltimore Avenue → "Baltimore Ave", US 1, 6 m (0.5 s); McKeldin Library → University of Maryland campus (0.6 s); 2213 Tecumseh Street → Tecumseh St, unincorporated Prince George's County (1.0 s). All marked partial: street lights still need Overpass.
- No-photo report at 2213 Tecumseh Street: progress streamed through Cloudflare as it happened (map facts done at 0.3 s, search at 9.2 s, page checks at 11.3 s with "Tried 3 pages, 0 loaded", then the second look), and the result came at 18.1 s: "Best match", Prince George's County, Department of Public Works and Transportation, sources from msa.maryland.gov and roads.maryland.gov, the warning that princegeorgescountymd.gov turned our server away, no contacts. The same spot on Dec 21 ended "We couldn't identify the office". No console errors.
- Pilot report on gbs.fixplease.work ("Davis Point Lane" search, no photo): facts, read, and contact ran side by side and the result came at 3.4 s, To `greenhoa@ciramail.com`, no warnings, no console errors, and no failed requests (the fix in `843057b`).
- Service worker: registered on fixplease.work, its caches hold `/` and `/assets/` files only, and with the network off `/tech` still opened with both fonts.
- After deploying `bee1874`, both hosts served the new build and worker (`/sw.js` with the 3 s wait). `/privacy` reads "Five places, and why", and "McKeldin Library" on fixplease.work found the library in 0.6 s (Nominatim was up, so the Photon fallback didn't run), with no console errors.

Last measured on Dec 22, on a local production build:
- 255/255 unit tests and 36/36 end-to-end tests (12 each in Chromium at 375 and 1440 px and in WebKit as an iPhone 15, about 21 s) pass; `tsc --noEmit` (app and `e2e/`) and `vite build` are clean. First-load JS is 101.7 kB gzip.
- Lighthouse mobile on `/`, `/tech`, `/privacy` (served by the e2e test server): 100 in all four categories; LCP 0.8 s, CLS ≤ 0.035, TBT 0 ms.
- axe: no violations on `/privacy`, `/tech`, and the progress scenes (`investigating-search`, `investigating-check`, `investigating-second-look`) at 375, 768, 1440, and 1920 px, with no horizontal scroll. The e2e tests find no serious or critical issues on the hero, pin, note, result, `/tech`, and `/privacy` at both sizes.

Live on https://gbs.fixplease.work on Nov 20, right after the domain was added:
- A report inside the circle (sidewalk photo on Davis Point Lane) → "Greenbelt Station pilot", Greenbelt Station Master Association, To `greenhoa@ciramail.com` in 4.9 s. The server loaded the association's community-information page from Render and found the inbox on it. No warnings, no console errors.
- A pin outside the circle: the page shows the outside notice and disables "Yes, it’s here", and the API answers 400 `OUTSIDE_PILOT_AREA` (77 ms, before any Gemini call) even with a valid bot-check token.
- Address search on the pilot host: "Davis Point Lane" → 1 result inside the circle; "Baltimore Avenue, College Park" → 0 (3 on fixplease.work).
- Link previews get the pilot's title, description, canonical URL, and `og-gbs.png`; `http://` redirects to `https://`.
- Lighthouse mobile on `/`, `/tech`, `/privacy`: 100 in all four categories; LCP 1.3 s, CLS ≤ 0.035. axe: no violations on those pages at 375 and 1440 px, or with a pin outside the circle.

Last measured on Nov 20, on the pilot host (`gbs.localhost`) with a local production build:
- 198/198 tests pass; `tsc --noEmit` and `vite build` are clean. First-load JS is 98.9 kB gzip.
- Lighthouse mobile on `/`, `/tech`, `/privacy`: Performance 97, Accessibility 100, Best Practices 100; LCP 2.3 s, CLS ≤ 0.042.
- axe: no violations in the ten pilot states (hero, pin inside and outside the circle, note with and without a photo, investigating, result, result with the HOA page down, `/tech`, `/privacy`) at 375 and 1440 px.
- Live end-to-end on `gemini-3.6-flash`: sidewalk photo → Davis Point Lane search → note → result in 4.0 s. The server loaded the association's community-information page during the report and found `greenhoa@ciramail.com` on it; no warnings, no console errors.

Live on https://fixplease.work on Nov 20, after deploying `ea50487` (Render served it about a minute after the push):
- Two reports end to end, no console errors, and both reached "Confirmed on an official site", which no earlier test run had: a photo of a US 1 pothole by the 7-Eleven at 8600 Baltimore Avenue → Maryland Department of Transportation, phone and report form from roads.maryland.gov (21.7 s); and without a photo, an alley pothole on Davis Point Lane → City of Greenbelt Public Works (11.9 s). `/api/investigate` works behind Render and Cloudflare, so the proxy keeps the `Host` header.
- Lighthouse mobile on `/`, `/tech`, `/privacy`: Performance 100, Accessibility 100, Best Practices 100, SEO 92 (no `robots.txt`); LCP 1.2–1.3 s, CLS ≤ 0.043. axe: no violations on those pages and on a live result. No horizontal scroll at 375, 768, 1440, or 1920 px.
- Fixed after that check: source titles showed raw HTML (`<span>…<meta property="og:url"…`) for every roads.maryland.gov page, which puts markup inside `<title>`; `/robots.txt` answered with the app's HTML; geocoder and Overpass failures were never logged.

Last measured on Nov 7, on the rebuild after the no-photo and HEIC merges:
- 176/176 tests pass (`npm test`); `tsc --noEmit` and `vite build` are clean.
- First-load JS is 96.5 kB gzip (82 kB with Brotli, which the server sends). Leaflet (45 kB), exifr, DOMPurify, and the HEIC decoder (heic-to, 809 kB) load only when needed. 2 font files on first load.
- Lighthouse mobile on the production build (merged `main`, 6ce3a95): Performance 98, Accessibility 100, Best Practices 100 on `/`, `/tech`, `/privacy`; LCP 2.1–2.2 s, CLS ≤ 0.037.
- axe: no violations on every page and every flow state (dev scene harness), at 375 and 1440 px.
- Live end-to-end on a local production build, `gemini-3.6-flash` (the default since `7d92769`): photo → search → pin → note → report in 22 s, "Best match" (University of Maryland Facilities Management), report form and phone verified on facilities.umd.edu, no console errors. An earlier run on `gemini-3.5-flash-lite` took 16 s, named Maryland SHA, and downloaded an `.eml` with the photo attached and no EXIF. Same spot, two different offices, both "Best match".

**Priority legend**
- **P1**: should have; fixes honesty or polish gaps a user could notice
- **P2**: stretch

The P0 list (needed for judging and the demo) is finished or no longer needed; see [Done (hackathon)](#done-hackathon).

---

## Open — P1

- [ ] **Confirm the pilot with the association.** Every report inside the circle is addressed to `greenhoa@ciramail.com`, including the five roads its own page lists as City of Greenbelt public roads (Rock Quarry, Greenbelt Station Parkway, North and South Center Drive, Stream Bank Lane), which it says go to the city's Public Works Department. If the association wants those sent to the city instead, the pilot needs a road-by-road split, and the city's inbox would have to come from a page the server loads.
- [ ] **Spending cap on the live key.** Anyone who loads the public site can spend from the Gemini key, within the rate limits. Confirm the billed project has a budget alert or spending cap.
- [ ] **Real-device pass on iPhone Safari and Android Chrome**, on https://fixplease.work. Since Dec 22 the end-to-end tests also run in WebKit as an iPhone 15 (Safari's engine, an iPhone user agent, touch), in CI; that covers layout, the iPhone send steps, and the service worker in Safari's engine, not the camera, HEIC files, permission prompts, or other apps:
  - Take a photo (rear camera) and From your library, and the "Report without a photo" path (one "Open the email" step, nothing to attach)
  - Confirm iPhone HEIC photos open from the library and the camera (Safari decodes them natively), and that a HEIC on Android Chrome converts through heic-to
  - "I'm standing here" permission prompt and the denied path
  - Sending: "Open in Gmail" on iPhone (the undocumented `googlegmail:` scheme), with and without Gmail installed; "Open in mail app" on Android; "Save photo" lands in Files › Downloads (iPhone) or Downloads (Android) and attaches from Gmail; switching the From account before attaching keeps the draft
  - Add to Home Screen
  - Bot-check solve time on a mid-range phone (about 0.25 s on the dev desktop)
- [ ] **Street lights still need Overpass.** The public `overpass-api.de` returned 502s and timeouts on Nov 7, Nov 20, Dec 21, and Dec 22, and the mirrors were down or slower than the app's limit (Dec 21: `maps.mail.ru` took 10.7 s; `overpass.private.coffee` and `overpass.kumi.systems` answered with a database error). Since Dec 22, Census TIGERweb stands in for the road, route number, and campus, but nothing replaces mapped street lights and their operator, so every context is still marked partial while Overpass is down. A second check on Dec 22 found no public instance that answers, so trying mirrors in turn wouldn't help: `overpass-api.de` answered 502 in 0.3 s ("at capacity"), and its error page now says the public endpoint is "intended for browser-based and human-operated tools" and asks automated use to run its own instance; `private.coffee` and `kumi.systems` still answer "runtime error: open64 … osm3s_osm_base"; `maps.mail.ru` answered 504 or timed out; `z.` and `lz4.overpass-api.de` and `overpass.openstreetmap.ru` didn't answer in 10 s. Self-host an Overpass instance (US or Maryland extract) and point `OVERPASS_URL` at it.
- [ ] **Domain email.** Set up Porkbun email forwarding for something like `hello@fixplease.work`. Use it in `GEOCODER_USER_AGENT` and as the contact on the site.
- [ ] **Screen-reader pass** (VoiceOver on iPhone, NVDA on Windows) through the whole flow. Automated checks are in the Status block. Listen for what they can't check: each status read once and at the right time, especially the first search's result count (its status appears together with the results), the report's steps, and the save and copy confirmations.
- [ ] **Watch the second look.** It went 3 for 3 on benchmark case D and named the office in the one live report it ran (Dec 22), a small sample. Its "names the office" rule accepts any official page that names the office (an MDOT SHA district page counted), so the verdict stays a hedged best match. When it finds nothing usable, the report takes 4–8 s longer with the same answer, and it's skipped when research runs past about 30 s. Prince George's County reports still get no phone or email: numbers aren't taken from other sites' pages, and the county's inbox shows only if the model names it from the Maryland Manual.

## Open — P2

- [ ] Google's search-suggestion chips are 32 px tall at 768 px and up (under our 44 px target) and follow the device's dark mode on our light page. Google's terms require showing them unchanged, so this can only change if Google's markup does.
- [ ] For sustained public traffic, move off the public OSM tile server, Nominatim, Photon, and Overpass (usage policies), or self-host them. `NOMINATIM_BASE_URL`, `PHOTON_BASE_URL`, and `OVERPASS_URL` already make that a config change; tiles are hard-coded in `src/flow/PinMap.tsx`, and their host is allowed in the Content-Security-Policy (`server/app.ts`). The server logs why a geocoder failed (`[geo] address lookup failed: <host> answered HTTP <status>`); 403s or 429s would mean Render's shared outbound IPs are being refused.
- [ ] More than one photo per report (currently exactly one).
- [ ] Shared store for rate limits and captcha replay state, so more than one instance can run. Both are in memory now.
- [ ] HSTS. Neither Render nor Cloudflare sends `Strict-Transport-Security` (checked Dec 23), so a visit typed as `http://fixplease.work` makes one plain-HTTP request before the redirect. Turning it on (Cloudflare › SSL/TLS › Edge Certificates, or a header from `server/app.ts`) commits every host on the domain to HTTPS for its max-age, so it's a call for whoever runs the domain.

---

## Done (Dec 23)

- [x] **Searches and pins stay out of URLs.** Hosting and proxy logs (Render, Cloudflare) record request URLs, and address search, the pin's address, and map facts sent the search text and coordinates in the query string. They are now `POST /api/locations/search` (`{ query }`), `/reverse`, and `/context` (`{ latitude, longitude }`) with the same validation and rate limits; the GET forms are gone. A network log of a full report (photo, coordinates, search, note, result) on a local production build shows no address, coordinates, note, or email text in any URL; an e2e test checks the same on every run. Privacy (the Fix Please row) now says the hosts may log each request's time, IP address, and path, and that searches, pins, and notes travel inside the request.
- [x] **Content-Security-Policy** on every response: scripts, styles, fonts, and requests only from the site itself (inline styles allowed for Leaflet and Google's suggestions), workers also from `blob:` (the HEIC decoder starts one), images also from `data:` and OpenStreetMap's tiles, no plugins, no `<base>`, forms only to the site, no framing. HEIC photos now use heic-to's `csp` build, since the default one runs strings as code and failed with "We couldn’t open that HEIC photo" under the policy. Every e2e test fails on any violation, and a new one converts a real HEIC file.
- [x] Checks on Dec 23: 264/264 unit tests; `tsc --noEmit` (app and `e2e/`) and `vite build` are clean, first-load JS 102.4 kB gzip; 74 of 75 end-to-end tests pass locally on macOS. The one failure, the keyboard test in WebKit, fails the same way on `aa46fce` (before these changes) on macOS; CI runs it on Linux.

## Done (Dec 22)

- [x] **Place names found while Nominatim is down.** Search falls back to the Census geocoder for queries with a house number, then to Photon (komoot's OpenStreetMap search) for anything Census can't match. Photon's empty answer counts as "no matches"; only both failing keeps `GEOCODER_UNAVAILABLE`. Pilot searches send Photon the circle's box and drop matches outside the circle. Privacy ("Five places, and why"), `/tech`, README, and `.env.example` (`PHOTON_BASE_URL`) name it. With Nominatim pointed at an unreachable host, the real services answered "McKeldin Library" (Photon) in 0.5 s, "8600 Baltimore Avenue, College Park, MD" (Census) in 0.6 s, "Stamp Student Union, College Park" in 1.1 s, and "Davis Point Lane" inside the pilot circle in 1.0 s. Not tried on the live site, where Nominatim answered.
- [x] **The service worker stops waiting for the network after 3 s** on page loads and opens the kept page instead; a late answer is still kept for the next visit. An e2e test holds the server's answer for 20 s: the page opens from the worker in 3–10 s (it fails with the wait removed, at 20 s).
- [x] **End-to-end tests in WebKit as an iPhone 15**, also in CI. All 12 pass; the keyboard test skips links there, since Safari's Tab skips them by default (Playwright's WebKit can't press Option-Tab outside macOS).
- [x] **CI's e2e job runs in Microsoft's Playwright image** (`mcr.microsoft.com/playwright`, tagged with the version in `package-lock.json`), so it installs no browsers or system libraries. The second run with WebKit timed out after 15 minutes: `playwright install --with-deps` fetched WebKit's libraries from the Ubuntu mirror at about 50 kB/s (the run before took 40 s for the same 214 packages).
- [x] **Rate limits count each visitor on Render.** Every request reaches a Render service through Cloudflare, so `req.ip` was a rotating Cloudflare address. With `RENDER=true` (Render sets it), limits key on `CF-Connecting-IP`, which Cloudflare sets and refuses from clients; IPv6 shares a limit per /56. Checked live (Status block). README has the Render setup and how to check the key.
- [x] **Census fallbacks for map facts and address search.** TIGERweb runs beside Overpass on every lookup and fills the road, route number, and campus when Overpass fails or is slow; campus order is Overpass, TIGERweb, Nominatim. One lookup per spot is shared by the pin step and the report, and the report gets the facts that arrived when it stops waiting instead of nothing. Overpass's limit is 6 s, and callers wait about 1 s for it once TIGER has answered. With Nominatim down, street-address search uses the Census geocoder and the pin's label comes from Census road and boundary data. Privacy, `/tech`, and README name the new Census uses.
- [x] **Second look for Prince George's County.** When research names an office but none of its official pages load, one more Gemini call with Google Search looks for other official sites that name it, without the photo or the note. Only government and university pages Google returns are loaded; a site that refused us, its subdomains, mirrors, caches, and archives are never contacted. Live it answered Tecumseh Street with Prince George's County DPW&T as a best match (Status block). `html.ts` also reads pages that never close `<head>`, which made the Maryland Manual read as empty.
- [x] **Real progress while a report runs.** The pipeline reports each step's start and end, POST /api/investigate streams them as Server-Sent Events when asked, and the investigating screen shows each step as done, in progress, or not started, with page counts. Old pages still get plain JSON. Progress arrived in real time through Cloudflare on both hosts.
- [x] **End-to-end tests** with Playwright and axe in Chromium at phone and desktop sizes, against the production build, offline; a CI job runs them.
- [x] **Service worker** for the shell and hashed assets (network first for pages, cache first for `/assets/`, never `/api/`), registered after load and idle.
- [x] A finished report's request no longer shows as failed in the browser: the page read up to the result and cancelled the rest of the stream (`net::ERR_ABORTED` on the live site); it now reads the last bytes in the background.
- [x] Search markers: round tap targets and 2 px of slack for Leaflet's pixel rounding, so fanned neighbours are 45.3 px apart (were 43.8 px, with overlapping square corners). Checked at 375, 768, 1440, and 1920 px and after zooming; the tile-failure warning at 768 and 1920 px too.
- [x] Deploy notes: README's Deploy section covers Render (build, start, health check, Node version, environment, custom domains).

## Done (Dec 21)

- [x] **"Best match" reasons are hedged.** The format call now writes the reason twice, `reason` and `hedgedReason` ("likely", "appears to"), and the server shows the hedged one whenever no loaded official page proves the office covers the spot. Both speak to the resident: the Nov 19 benchmark had reasons addressed to the office ("You are responsible for maintaining campus infrastructure…"). A live report on Dec 21 read "Baltimore Avenue in College Park appears to be U.S. Route 1… The Maryland Department of Transportation State Highway Administration likely handles maintenance…" under "Best match". README and `/tech` say so.
- [x] **Search markers no longer overlap.** Results whose 44 px tap targets would overlap at the current zoom fan out in a ring around their middle, each with a line to its real spot, and re-fan on zoom. Choosing one still pins its real coordinates. The map is fitted with room for the zoom buttons and the attribution. New scene: `pin-results-near` (four results a few doors apart, two on the same point).
- [x] **Map tiles failing:** the notice moved from over the bottom of the map, where it hid result markers at 375 px, to a warning above the map like the other pin-step warnings.
- [x] **Wide screens:** the note step is capped at 36rem, about 72 characters per line at 768 px and up (was 92 at 1920 px).
- [x] `/tech` trust list: a rule beside a taller one keeps its text under its title (the grid used to spread the gap).
- [x] CI workflow (see Status).
- [x] README: three phone screenshots from a live report (pin, result, email).
- [x] Failure paths, checked in headless Chromium at 375 px against the dev server and a local production build: location denied shows "Location access is off for this site…"; tiles failing (blocked with a route) shows the warning above the map with every marker visible; no Gemini key shows the offline banner and disables "Find who fixes it"; with `RESEARCH_RATE_LIMIT=1`, a second report shows "That's a lot of reports in a short time…"; Cancel aborts the request, says "Cancelled. Nothing was kept…", and focuses "Find who fixes it"; on Slow 3G with 4× CPU throttling the page loads in about 6 s (DOMContentLoaded 2.1 s) and the hero settles. No console errors through two live reports (18 s and 22 s, both "Best match", MDOT SHA). Not on a real phone; see the real-device pass.
- [x] Checks on Dec 21: 203/203 tests pass; `tsc --noEmit` and `vite build` are clean, first-load JS 99.8 kB gzip (Leaflet chunk 45.7 kB, loaded on demand). Lighthouse mobile on the production build, `/`, `/tech`, `/privacy`: Performance 97, Accessibility 100, Best Practices 100, SEO 100; LCP 2.3 s, CLS ≤ 0.046. axe: no violations on `pin-results-near` (375, 1440), `pin-results` with tiles failing (375), `note` (1920), `note-limit` (375), and `/tech` (375, 1440).

## Done (email and sending, Dec 17)

- [x] Removed "Send with photo" (Web Share). On iPhone, Safari drops the share's title whenever a photo is shared, so Gmail put the whole message in the subject, and the To line was always empty. Gmail also loses a shared draft when the From account is switched after a photo is attached.
- [x] Sending is three steps: Save photo (the metadata-free copy), Open the email (Gmail app through `googlegmail:` on iPhone, Gmail on the web on computers, mailto everywhere; To, subject, and message filled in, account picked before anything is attached), then attach the photo in the mail app. Computers keep "Download email" (`.eml` with the photo attached); every device keeps Copy. Without a photo it's one "Open the email" step.
- [x] The email: the subject starts with "Repair request:"; What / Where / Exact spot / a Google Maps link to the pin come first, then the description; "I've attached a photo." without the file name; it ends with "or let me know who I should contact instead?". The Privacy page mentions the map link.
- [x] Three browser review passes at 375, 768, 1440, and 1920 px with iPhone, Android, and desktop user agents (pass 1: save feedback moved next to its button, "Download email" kept on one line, two-digit stops like the report steps; pass 2: dark placeholder while the thumbnail decodes, shorter step copy; pass 3: no further changes).
- [x] Checked on Dec 17: `src/lib/email.test.ts` passes (23 tests); `tsc --noEmit` and `vite build` are clean, first-load JS 99.8 kB gzip. Lighthouse mobile on the production build, `/`, `/tech`, `/privacy` on both hosts: Performance 97, Accessibility 100, Best Practices 100, LCP 2.3 s, CLS ≤ 0.046. axe: no violations on the result scenes (pilot with a photo, after saving it, no photo, pilot page down) at 375 and 1440 px. Not yet checked on a real phone; see the real-device pass above.

## Done (Greenbelt Station pilot, Nov 20)

- [x] `shared/pilots.ts`: the `gbs` pilot, a 400 m circle around Greenbelt Station, addressed to the Greenbelt Station Master Association.
- [x] Server: the host picks the pilot; pins outside the circle are refused (`OUTSIDE_PILOT_AREA`); address search is bounded to the circle; one Gemini call without Google Search describes the problem; the inbox shows only if the association's page, loaded during the report, lists it.
- [x] The pilot host gets its own app shell (title, description, canonical, share image `og-gbs.png`), footer host, and a `/tech` note on what it skips.
- [x] Client: the map opens on the dashed circle; copy throughout names the HOA; spot clues replace owner guesses; the result shows a "Greenbelt Station pilot" stamp.
- [x] Two browser review passes at 375, 768, 1440, and 1920 px; tests for the host routing, the circle, bounded search, the pilot pipeline, and the shell.
- [x] Pointed `gbs.fixplease.work` at Render (custom domain, Porkbun `CNAME`) and smoke-tested it live on Nov 20; results are in the Status block.

## Done (hackathon)

- [x] Merged `feat/rebuild` (PR #1), `feat/heic-photos` (PR #3), and `feat/report-without-photo` into `main`.
- [x] Deployed on Render with a Gemini key set; Porkbun DNS points `fixplease.work` at it, with HTTPS, and `http://` and `www` redirect to `https://fixplease.work`.
- [x] README points at the live site; the tunnel is now only for testing local changes on a phone.
- [x] Recorded the demo video: https://www.youtube.com/watch?v=sM84YLBRj4I
- [x] Submitted to Devpost: https://devpost.com/software/fixplease
- [x] Team members in the README.
- [x] Won Public Systems & Infrastructure and [MLH] Build Your Hackathon A-Team with SpaceXSI.

No longer needed after the event: a backup recording for the stage, and raising `RESEARCH_RATE_LIMIT` for venue Wi-Fi.

## Done (rebuild)

### Stack & project
- [x] React 19 + Vite 8 + TypeScript (strict) client; Express 5 API in the same package. Shared request/response types in `shared/types.ts`; errors are always `{ error, code }` with a fixed code list.
- [x] Scripts: `dev` (API + Vite, `/api` proxied with the Host header kept), `build` (`tsc --noEmit` + `vite build`), `start` (serves `dist/` + API with SPA fallback and Brotli/gzip), `test`.
- [x] Credits for every framework, font, and data source in the README (GullHacks rule).

### Server
- [x] Map facts (`server/geo/`): Overpass nearest road and route number, campus, street lamps (60 s backoff after failures); U.S. Census incorporated place or active town/township, with its type ("Town of University Park"); Nominatim search and reverse (one request per second, cached) and fallback. 9 s cap; failures mark the context partial instead of erroring.
- [x] Research (`server/research/`): Gemini Interactions API with Google Search grounding and URL context, then a Zod-structured format call; `store: false`; 45 s budget; recitation retry capped at "Best match".
- [x] Evidence rules: pages load through an SSRF-safe fetcher (public addresses only, pinned DNS, size and time limits); "Confirmed" needs the quote word for word on a loaded official page; "Best match" needs at least one loaded official source, otherwise the office is "unidentified" and nothing is invented; contacts only from official pages, repair/service inboxes on the office's own domain, never personal, press, HR, or webmaster addresses; free text stripped of unverified contacts and links.
- [x] HTTP (`server/app.ts`): same-origin check, single-use ALTCHA proof of work, per-IP rate limits (research 5 per 15 min, locations 30/min each, captcha 20/min), 6 MB limit on reports and 16 kB elsewhere, security headers, `no-store` on the API, Brotli/gzip for `dist/`, clear port-in-use message.

### Client
- [x] New identity: "the street and the paperwork" (asphalt column, paper sheet, survey-paint orange), Big Shoulders + Public Sans (self-hosted variable fonts), a stamp for the verdict, and survey-paint rings: the wordmark circles FIX the way the headline circles "broken", and a hand-sprayed loop around a spot is the favicon, app icon, and map pin.
- [x] Report flow on one page: photo (camera, library, drag-and-drop; HEIC converted on the device, natively in Safari and via heic-to elsewhere; on-device resize and metadata strip; GPS suggestion), pin (Leaflet loaded on demand; photo GPS, device location, address search, tap/drag, manual coordinates; "Yes, it's here" required; map-fact chips), note (1,500 chars, quick clues), report, result.
- [x] Report without a photo: a "Report without a photo" choice in step 1 (with a "saw it while driving? report it once you've parked" line), so nobody has to take a photo from behind the wheel. The note is then required (at least 5 characters, enforced in the app and by the server's `DETAILS_REQUIRED`); the research, result, and email never mention a photo, and the email is text-only.
- [x] Result: "Confirmed on an official site" / "Best match. Worth a quick check." / "We couldn't identify the office" (map facts only); evidence quote, contacts with source links, reporting page, "Before you send" warnings, "How we know" sources, Google search suggestions in a shadow root; editable email with Send with photo (Web Share), Download email (`.eml` with the photo), Open mail app, Copy.
- [x] `/tech` and `/privacy` pages; "not for emergencies" notice in the footer and near the submit button; OSM attribution; no AI-active claims when the key is missing.
- [x] Canonical URL, Open Graph/Twitter tags with a 1200×630 share image, manifest and icons.
- [x] Fixed from the prototype's TODO: phone header overflow, invented fallback office names, overclaiming copy ("Dispatch", HOA registries, universal 311, "AI Grounding Active"), missing emergency notice, Leaflet in the first-load bundle, missing share previews.

---

## Dropped from the original plan

These conflict with the no-accounts / no-database design or were superseded by what was built.

- Report storage, tracking codes, success page, `/track`, "My reports", upvotes, comments, status timeline, admin dashboard.
- Public map of reports: markers, filters, clustering, heatmap, detail pages, duplicate detection, live stats, recent-reports strip.
- Category / subcategory / severity pickers and the 4-step wizard (React Hook Form + per-step Zod). Gemini classifies from the photo, and the page is a single progressive flow.
- TanStack Query, MSW mocks, Tailwind, ESLint/Prettier. The app uses plain `fetch` and plain CSS against the real API.
- Reporter contact fields, anonymous toggle, and the public-photo consent checkbox. Nothing is published, and the user sends from their own account.
- Turnstile / hCaptcha: replaced by self-hosted ALTCHA.
- Offline queue and draft persistence: state lives only in the page, by design ("close the tab and it's gone").

---

## Definition of Done (demo)

- [x] A user can photograph an issue, set the location (photo GPS, device, search, or pin), add a note, and get the responsible office plus an editable email with the photo attached.
- [x] The app never makes up an office name; an unidentified office shows only map facts.
- [x] Flow is usable keyboard-only.
- [x] Live at https://fixplease.work over HTTPS (with `www` and `http://` redirecting).
- [ ] Verified on iOS Safari and Android Chrome.
- [x] No console errors in the demo flow on the live site (two live reports on Dec 22, one on each host; Status block).
