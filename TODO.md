# gullhacks26-Infra (Fix Please) — TODO

Phone-first web app: snap a photo of broken infrastructure, pin the spot, and get who is responsible plus a ready-to-send email; the user attaches the photo and sends it from their own account. No accounts, no database.

The original plan (a public report database with tracking codes, a browse map, and statuses) was replaced by the current no-database design. Items from that plan that conflict with it are listed under [Dropped](#dropped-from-the-original-plan).

**Rebuild (2026-11-07).** GullHacks rules forbid code written before the event, and the first version of the app was a pre-event prototype. Starting after hacking opened (Saturday, Nov 7, 12:00), the whole app was rewritten from scratch on branch `feat/rebuild`: new server, new client, new visual identity, same product and API. The prototype's code was deleted, not reused.

**Result.** Fix Please won two prizes at GullHacks 2026 (Nov 7–8): **Winner, Public Systems & Infrastructure** and **Winner, [MLH] Build Your Hackathon A-Team with SpaceXSI**. Devpost: https://devpost.com/software/fixplease. Demo video: https://www.youtube.com/watch?v=sM84YLBRj4I.

**Status (as of 2026-11-09, `main`)**
- Live at https://fixplease.work on Render, behind Cloudflare. DNS stays at Porkbun (the apex A record points at Render). `/api/health` shows `researchConfigured: true`, and `http://` and `www` redirect (301) to `https://fixplease.work/`. Checked on Nov 9 with `curl`; no full report was run on the live site.
- Domain: `fixplease.work`, registered at Porkbun on 2026-11-07 (renews 2027-11-07).
- Only `main` is left. The merged feature branches were deleted locally and on GitHub on Nov 9.
- CI: `.github/workflows/ci.yml` runs `npm ci`, `npm test`, and `npm run build` on pushes to `main` and on pull requests (added Dec 21; it runs for the first time on the next push).
- **Greenbelt Station pilot** is live at https://gbs.fixplease.work since Nov 20. Porkbun has a `CNAME` from `gbs` to `fixplease.onrender.com`, and it's a custom domain on the same Render service, with a Google Trust Services certificate valid to Feb 18, 2027 (Render renews it). Setup steps are in the README under [Deploy → Pilot subdomain](README.md#pilot-subdomain).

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
- [ ] **Rate limits aren't per visitor on Render.** On Nov 20, five requests in a row from one client got five different rate-limit keys, and none was the client's IP (the `pk` in `RateLimit-Policy` is the first 12 hex characters of sha256(key), base64-encoded). So `RESEARCH_RATE_LIMIT`, the cost guard on the Gemini key, is spread over a rotating pool of proxy addresses instead of one bucket per visitor. A spoofed `X-Forwarded-For` didn't change the key. Behind Render's proxy and Cloudflare, `TRUST_PROXY` stops one hop short: if it's `1`, set `2`; if it's empty, set `1`. Then check from outside that the key is stable, equals the hash of the client's IP, and ignores a spoofed header.
- [ ] **Nominatim failed from Render for a few minutes on Nov 20.** From about 14:03 to 14:05 UTC every search and reverse lookup on the live site got `GEOCODER_UNAVAILABLE` within 2 s, while the same request from another network answered in 0.5 s. It recovered on its own. The server now logs why (`[geo] address lookup failed: <host> answered HTTP <status>`), so read Render's logs the next time it happens. If it's 403 or 429 on Render's shared outbound IPs, move search to a geocoder with its own quota, or add a fallback such as Photon (komoot), which would be a new recipient on the Privacy page.
- [ ] **Spending cap on the live key.** Anyone who loads the public site can spend from the Gemini key, within the rate limits. Confirm the billed project has a budget alert or spending cap.
- [ ] **Deploy notes.** Add the Render setup (build and start commands, environment variables, custom domain) to the README's Deploy section.
- [ ] **Real-device pass on iPhone Safari and Android Chrome**, on https://fixplease.work:
  - Take a photo (rear camera) and From your library, and the "Report without a photo" path (one "Open the email" step, nothing to attach)
  - Confirm iPhone HEIC photos open from the library and the camera (Safari decodes them natively), and that a HEIC on Android Chrome converts through heic-to
  - "I'm standing here" permission prompt and the denied path
  - Sending: "Open in Gmail" on iPhone (the undocumented `googlegmail:` scheme), with and without Gmail installed; "Open in mail app" on Android; "Save photo" lands in Files › Downloads (iPhone) or Downloads (Android) and attaches from Gmail; switching the From account before attaching keeps the draft
  - Add to Home Screen
  - Bot-check solve time on a mid-range phone (about 0.25 s on the dev desktop)
- [ ] **Overpass is unreliable.** The public `overpass-api.de` returned 502s and timeouts all afternoon on Nov 7, and two mirrors timed out too, so road, route-number, campus, and streetlight facts were missing (context marked partial; Census and Nominatim still answered). On Nov 20, every live lookup came back without a road, and from another network the app's query timed out after 15 s on `overpass-api.de`, `overpass.private.coffee`, `maps.mail.ru`, and `overpass.kumi.systems` alike. Failures are now logged (`[geo] Overpass failed, skipping it for 60 s: …`). Point `OVERPASS_URL` at an instance that answers, or self-host.
  - Dec 21, the app's query for a Baltimore Avenue pin, from a home network: `overpass-api.de` answered 502 or nothing within 20 s; `overpass.private.coffee` and `overpass.kumi.systems` answered within a second with an HTML "runtime error: open64 … osm3s_osm_base" page (their database was down); `maps.mail.ru` answered the full query in 10.7 s, past the app's 8 s limit. The `is_in` part (campus) was the slowest everywhere: alone it timed out at 20 s on `overpass-api.de` and `maps.mail.ru`. Both live reports that day were missing map facts.
- [ ] **Domain email.** Set up Porkbun email forwarding for something like `hello@fixplease.work`. Use it in `GEOCODER_USER_AGENT` and as the contact on the site.
- [ ] **Screen-reader pass** (VoiceOver on iPhone, NVDA on Windows) through the whole flow. Automated checks are in the Status block.
- [ ] **Campus fallback is weak.** When Overpass fails, the campus comes from Nominatim's reverse lookup, which finds it only if the mapped object at the pin is the university itself (at the UMD pin it returned a ChargePoint charger).
- [ ] **Prince George's County's site blocks the page checks.** `princegeorgescountymd.gov` answers the server's page loader with HTTP 403 (it answered `curl` the same way on Nov 19), so no county page loads and every report the model correctly routes to PG County DPW&T ends "We couldn't identify the office". All three models in the Nov 19 benchmark (case D) named the county correctly and were withheld every time. College Park sits in this county. Find out what the site's bot protection accepts, or confirm through another official source the county publishes.
  - Dec 21: the block is Akamai's (`Server-Timing: ak_p`, a cached 403 from the CDN edge). The home page, the DPW&T page, and even `/robots.txt` answer 403 to a desktop Chrome user agent with browser `Accept` headers too, so changing the page loader's headers won't get through.

## Open — P2

- [ ] **Real progress while a report runs.** The request is a single call with no progress events, so the screen lists what happens without claiming which step is running. Stream stage events from the server (e.g. SSE) to show real progress.
- [ ] Google's search-suggestion chips are 32 px tall at 768 px and up (under our 44 px target) and follow the device's dark mode on our light page. Google's terms require showing them unchanged, so this can only change if Google's markup does.
- [ ] For sustained public traffic, move off the public OSM tile server, Nominatim, and Overpass (usage policies), or self-host them. `NOMINATIM_BASE_URL` and `OVERPASS_URL` already make that a config change; tiles are hard-coded in `src/flow/PinMap.tsx`.
- [ ] More than one photo per report (currently exactly one).
- [ ] Service worker for the app shell (the manifest and icons already exist).
- [ ] Component / end-to-end tests. Current tests cover `server/`, `shared/`, and `src/lib/` only.
- [ ] Shared store for rate limits and captcha replay state, so more than one instance can run. Both are in memory now.

---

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
- [ ] No console errors in the demo flow on the live site.
