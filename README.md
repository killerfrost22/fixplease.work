# Fix Please [![Live site](https://img.shields.io/badge/live-fixplease.work-ff5b1a)](https://fixplease.work) [![Devpost](https://img.shields.io/badge/Devpost-GullHacks%202026%20winner-003e54?logo=devpost&logoColor=white)](https://devpost.com/software/fixplease) [![Demo video](https://img.shields.io/badge/demo-YouTube-ff0000?logo=youtube&logoColor=white)](https://www.youtube.com/watch?v=sM84YLBRj4I) [![Node.js 24](https://img.shields.io/badge/node-%3E%3D24-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org)

Fix Please is a phone-first web app (it works on desktop too) for reporting broken public infrastructure. Spot a pothole, a dead streetlight, or something broken on campus? Take a photo, drop a pin, and Fix Please works out who is responsible for that exact spot and writes the email for you. You review it, attach the photo, and send it from your own account. It was built at [GullHacks 2026](https://gullhacks2026.devpost.com/) (Salisbury University, Nov 7–8, 2026), where it won two prizes. This repo (`fixplease.work`) is where the team keeps building it.

> [!NOTE]
> Try it at **[fixplease.work](https://fixplease.work)**, read the [Devpost write-up](https://devpost.com/software/fixplease), or watch the [demo video](https://www.youtube.com/watch?v=sM84YLBRj4I).

![Fix Please at 1440 px wide: the headline "Something broken? Find who fixes it." beside step 1 of the report, the photo](docs/images/home.png)

<p>
  <img src="docs/images/phone-pin.webp" width="250" alt="Step 2 on a phone: the survey-paint pin on Baltimore Avenue in College Park, moved onto the road from the 7-Eleven that address search found">
  <img src="docs/images/phone-result.webp" width="250" alt="The result on a phone: a 'Best match. Worth a quick check.' stamp over Maryland Department of Transportation State Highway Administration, with a reason worded as likely rather than certain">
  <img src="docs/images/phone-email.webp" width="250" alt="The editable email on a phone: an empty To line with a note that no published email was found, the 'Repair request:' subject, and a message listing what, where, the exact spot, and a map link">
</p>

A live report on a phone (Dec 21, 2026): pin the spot, see who fixes it and how sure the app is, then edit the email and send it yourself.

## Awards

- **Winner, Public Systems & Infrastructure**, GullHacks 2026
- **Winner, [MLH] Build Your Hackathon A-Team with SpaceXSI**, GullHacks 2026

## Why we built it

Public infrastructure is a huge cause of frustration and distrust between the members of a community and its governing bodies. Residents live with these problems daily and watch them go unresolved for months. Some of these issues are small, some are large, but all build upon one another and cause people to feel as though the local government does not care about their needs or the community. To this end we created Fix Please, a phone-first web app that helps residents figure out who is responsible for a problem and gives them the words to say something about it.

For GullHacks we focused on obvious physical problems: excessive litter, potholes, broken light fixtures, and the like. The system could be expanded, but we kept the scope to what we could build in the time we had. The demo area was the Salisbury University campus and Princess Anne / University of Maryland Eastern Shore (TBC).

Fix Please does not store reports or send anything on the user's behalf. There are no accounts and no database: the user reviews the drafted email and sends it from their own account. Embedding the tool in local government websites is a goal for future work (see [What's next](submission/submission.md#whats-next-for-fix-please)).

## Features

1. **Three inputs.** Users provide the information for a report:
    - One photo (take one on a phone or upload from the library), or none: "Report without a photo" lets someone who saw it while driving report it later, and then the description is required.
    - Location, set by photo GPS, "I'm standing here" device location, address search, tapping or dragging a pin on the map, or manual coordinates. The user must confirm the pin before continuing.
    - An optional text description or clue (for example an HOA, property manager, pole number, or landmark).
2. **Finds who is responsible.** AI and API connections use that information to work out who is responsible:
    - Gemini parses the image to determine the kind of fault and gain additional clues to location.
    - Photo metadata and the pin give an estimate of where the issue is. Map facts for the pin (road and route number, campus, mapped streetlights and operator, municipality or county) come from OpenStreetMap, Overpass, and the Census.
    - The description gives additional context about what and where the issue is.
    - Gemini uses Google Search grounding and URL context to find the responsible body and its published contact information.
    - If none of that office's official pages load (some county sites turn our server away), one more search looks for another official site that names the office.
3. **Shows how sure it is.** The app returns a result that names the responsible office, explains why, and shows how confident it is ("Confirmed on an official site", "Best match. Worth a quick check.", or "We couldn't identify the office", which shows only the map facts). Contacts link to their sources, and "Before you send" warnings flag anything the user should know.
4. **Drafts the email.** The app drafts an editable email (To, Subject, Message). The subject starts with "Repair request:". The message leads with what's broken, where, the exact spot, and a Google Maps link to the pin, then the description. Gemini reads the note for what's broken, where exactly it is, and who may own it, so the email describes the problem and the exact spot in its words and greets the office the research found (if it found one), instead of pasting the note in. Only when a report has no photo and Gemini's description had to be removed does the note itself stand in. The user opens it in Gmail (the app on iPhone, the website on a computer) or their default mail app, with To, subject, and message filled in, and attaches the photo there. On a computer they can also download it as an `.eml` file with the photo attached, or copy it.
5. **Resists bots.** As many requests as possible should come from real people, so there is a self-hosted ALTCHA proof-of-work check, rate limits, and a same-origin check.
6. **Private by design.** There are no accounts and no database, nothing is stored, and the user sends the email themselves. The Privacy page (`/privacy`) explains what is sent to Gemini.

## How it works

```mermaid
%%{init: {"flowchart": {"rankSpacing": 40, "nodeSpacing": 14}}}%%
flowchart LR
  P["Photo<br/>optional"] --> BOT
  L["Pin<br/>you confirm it"] --> BOT
  N["Note<br/>needed if no photo"] --> BOT

  subgraph API["Express API"]
    BOT["Bot check<br/>ALTCHA,<br/>rate limits"] --> MAP["Map facts<br/>OpenStreetMap,<br/>Census"] --> GEM["Gemini<br/>searches<br/>official sites"] --> VER["Evidence checks<br/>pages load,<br/>quotes match"]
  end

  VER --> R["Who fixes it<br/>+ how sure"]
  VER --> C["Contacts<br/>+ sources"]
  VER --> E["Email draft<br/>+ map link"]
  E --> S(["You send it"])

  classDef you fill:#ffe5d9,stroke:#b03a0b,color:#16181a
  classDef send fill:#ff5b1a,stroke:#b03a0b,color:#16181a
  class P,L,N you
  class S send
```

Orange boxes are your steps. Everything between them happens on the server, which never sends anything for you.

1. **Snap, or skip it.** The photo is shrunk on the device and its hidden metadata is stripped. If it has GPS, we use it to suggest the spot. Saw it while driving? Choose "Report without a photo" once you've parked; then the note in step 3 is required, because it's the only description of the problem.
2. **Pin.** Photo location, "I'm standing here", address search, or tap the map. You confirm the pin.
3. **Tell us more.** One free-text box: where exactly it is and what you noticed. This is often what separates "the city" from "the state highway department" or "the power company". Gemini treats it as clues (what's broken, where exactly, who may own it), and the email uses that reading rather than your words pasted in.
4. **Find who fixes it.** The server pulls map facts for the pin: the nearest road and its route number, whether you're inside a city, town, or township (U.S. Census), the campus you're on and its website, and mapped streetlights and who runs them (OpenStreetMap via Overpass). When Overpass is slow or down, the road, route number, and campus come from U.S. Census TIGER data instead, and Nominatim is the last resort for the campus. Gemini then reads the photo and searches official city, county, state, campus, and utility sites. A second Gemini call turns that research into a structured report while the server loads the pages it cites, and a third runs only when none of the office's official pages load (see below). The page shows each step as the server works on it. With the default model (`gemini-3.6-flash`), a full test report took 22 seconds from tap to result; the server gives up after 45.
5. **Send.** Save the photo, open the email in Gmail or your mail app (To, subject, and message are filled in), pick the account you send from, then attach the photo. Mail links can't carry a file, and Gmail drops a draft that switches accounts after a photo is attached, so the photo goes in last. On a computer you can instead download the email as an `.eml` file with the photo attached. We never send anything for you.

### Why you can trust the result

- A link only counts if the server can open it. Pages Google's search returned count (their redirect links are resolved to the real page first). The model can also name an office's page that search didn't return, but it counts only if it's on a government or university domain, on a site search already returned, or on the campus's own website, and it loads right now. A made-up link never loads, so it's dropped.
- "Confirmed on an official site" means the sentence that proves who covers this road or asset was found word for word on an official page we loaded. "Best match. Worth a quick check." needs at least one official page we loaded, and its reason is hedged ("appears to", "likely") instead of stated as fact: Gemini writes both versions, and the server picks the hedged one when no loaded page proves it. With neither, the result says we couldn't identify the office and shows only the map facts. We never make up an office name.
- An email address or phone number only shows up if it's published on an official page we read, and an email must be a repair or service inbox on the office's own domain (e.g. `streetmaintenance@city.gov`). Personal, press, HR, and webmaster addresses are never picked. Contact details and links the model writes into its own text are removed unless they're the checked ones. Many cities only take reports through a web form, so the result often links to that form and leaves the email's To line for you.
- If Gemini refuses an answer for repeating web text too closely, the server retries once without quotes. That result can be at most "best match".
- If research names an office but none of its official pages load (Prince George's County's website answers our server with HTTP 403), one more Gemini call with Google Search looks for other official government sites that name the office, such as a state manual or a state agency. It gets the office's name, the problem type, and where the pin is, never the photo or the note. The server loads only the pages Google returns on government or university sites, never retries a site that turned it away (nor its subdomains, copies on other hosts, caches, or archives), and counts a page only if it names the office. The result says the office's own site didn't load and to check it before sending. Emails from those pages pass the usual checks and can't be that other site's own inbox; phone numbers aren't taken from them.

## Pilot: Greenbelt Station

[gbs.fixplease.work](https://gbs.fixplease.work) is a pilot of the same app for Greenbelt Station, a neighborhood in Greenbelt, Maryland. It's the same server and the same build: the server picks the pilot from the request's `Host` header (`pilotForHost` in `shared/pilots.ts`), so the pilot needs no separate deploy and no environment variable.

| | fixplease.work | gbs.fixplease.work |
|---|---|---|
| Where you can pin | Anywhere | Inside a 400 m circle around Greenbelt Station (39.00144, −76.91652). A pin outside it can't be confirmed, and the server refuses it (`OUTSIDE_PILOT_AREA`). Address search returns only places inside the circle. |
| Who the email goes to | The office the research finds | The Greenbelt Station Master Association, for every report |
| Gemini | Two calls with Google Search, three when none of the office's official pages load | One call, without Google Search, that reads the problem from the photo and note. The pin and map facts aren't sent to Gemini. |
| Contact | Published on an official page the server loaded | `greenhoa@ciramail.com`, shown only if the association's [community information page](https://www.greenbeltstation.net/community-information/) lists it when the server loads that page during the report. Otherwise the To line stays empty and a warning says why. |
| Result | "Confirmed", "Best match", or "We couldn't identify the office" | A "Greenbelt Station pilot" stamp, and the reason says we didn't look up which office maintains the exact spot. |
| Link previews | The main title and share image | Its own title, description, canonical URL, and `public/og-gbs.png` (`server/pilot-shell.ts`) |

The same page lists five roads in the area as public roads designated by the City of Greenbelt (Rock Quarry, Greenbelt Station Parkway, North Center Drive, South Center Drive, and Stream Bank Lane) and says to report road conditions there to the city's Public Works Department. Reports on those roads still go to the association during the pilot; the email asks it to say if a report should go to a different office.

To try it locally, run `npm run dev` and open <http://gbs.localhost:5180> (Chrome, Edge, and Firefox send `*.localhost` to your own machine). The pilot's scenes are `pin-pilot`, `note-pilot`, `note-pilot-no-photo`, `investigating-pilot`, `result-pilot`, and `result-pilot-page-down`; on `gbs.localhost`, the plain `pin` scene shows a pin outside the circle.

To add a pilot, add an entry to `PILOTS` in `shared/pilots.ts` (the subdomain label, the area's circle, the partner, its inbox, and the page that publishes it), add `public/og-<id>.png`, and point the subdomain at the service as in [Deploy](#pilot-subdomain).

## Run it locally

You need [Node.js 24](https://nodejs.org) (check with `node --version`) and [Git](https://git-scm.com/downloads), plus a Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey). Search grounding needs a billed Google AI project. Without a key the site still runs; see step 4.

1. Clone the source code and install packages:

   ```sh
   git clone https://github.com/killerfrost22/fixplease.work.git
   cd fixplease.work
   npm install
   ```

   Using SSH? Clone `git@github.com:killerfrost22/fixplease.work.git` instead.

2. Add your key:

   ```powershell
   Copy-Item .env.example .env   # macOS/Linux: cp .env.example .env
   ```

   Open `.env` and paste the key after `GEMINI_API_KEY=`. Leave the other lines as they are.

3. Start the API and the web app together:

   ```sh
   npm run dev
   ```

   It's ready when the terminal shows `[api] fixplease.work ready at http://127.0.0.1:8787`.

> [!IMPORTANT]
> Fix Please is now running at <http://127.0.0.1:5180>, and code changes reload on their own. The dev server uses port 5180, not Vite's usual 5173, so it doesn't collide with other projects.

4. Check the key: <http://127.0.0.1:5180/api/health> should show `"researchConfigured":true`. If it shows `false`, photo, map, and address search still work, but generating a report shows "Report lookup is offline right now." until the key is set.

5. Stop it with `Ctrl+C`. Restart `npm run dev` after any `.env` change.

The API runs on `PORT` from `.env` (default 8787) and Vite proxies `/api` to whatever port that is. If something else already uses it, the server says so and doesn't start; change `PORT` in `.env` and restart.

> [!TIP]
> **Windows + WSL:** run npm where Node is installed. If Node is only installed on Windows, use PowerShell or Git Bash, not a WSL shell. Git over SSH from WSL works fine either way.

## Try it on your phone

Open <https://fixplease.work>. In Safari or Chrome, "Add to Home Screen" installs it like an app.

To try your own changes on a phone: location access and the bot check need HTTPS, so run a production build behind a tunnel:

```sh
npm run build
npm start                                            # app + API on PORT
npx cloudflared tunnel --url http://127.0.0.1:8787   # use your PORT if you changed it
```

Open the `https://….trycloudflare.com` address it prints.

> [!WARNING]
> Anyone with the tunnel link can use your Gemini key while it runs. Stop the tunnel when you're done.

Demoing on shared venue Wi-Fi? Everyone shows up as one address, so raise `RESEARCH_RATE_LIMIT` in `.env` (default 5 reports per 15 minutes).

## Project layout

```
server/                    Express API (run with tsx)
  index.ts                 Entry: loads .env, wires the real services, listens on HOST:PORT
  app.ts                   Routes, rate limits, same-origin check, captcha check, report progress as Server-Sent
                           Events, security headers (Content-Security-Policy), serves dist/ in production
  pilot-shell.ts           A pilot host's app shell: its own title, description, and share image
  config.ts                Reads PORT, HOST, TRUST_PROXY, RENDER, RESEARCH_RATE_LIMIT
  captcha.ts               Self-hosted ALTCHA proof-of-work challenges, single-use
  validation.ts, errors.ts Request parsing and the { error, code } error type
  geo/                     Map facts and address lookup
    nominatim.ts           Search and reverse lookup, one request per second, cached
    overpass.ts            Nearest road and route number, campus, street lamps; 60 s backoff after a failure
    census.ts              U.S. Census: incorporated city or unincorporated county
    tigerweb.ts            U.S. Census TIGERweb: nearest road, route number, and campus, when Overpass can't answer
    census-search.ts       Census geocoder address search, used when Nominatim is down
    photon.ts              Photon (komoot) search for place names Census can't match, when Nominatim is down
    context.ts             Runs them all in parallel, one lookup per spot shared by the pin step and the report;
                           hands over the facts it has when the report stops waiting
  research/                Who fixes it
    pipeline.ts            Map facts → Gemini research → structured report → page checks → second look if
                           needed → result
    gemini.ts              Gemini Interactions API calls; provider errors mapped to safe messages
    prompt.ts, schema.ts   Research and format prompts; Zod schema for the report
    fetch-page.ts          Loads cited pages safely (public addresses only, size and time limits)
    verify.ts              Checks quotes, emails, and phones on the loaded pages
    provenance.ts          Which domains are official and which inboxes count
  **/*.test.ts             Server tests
src/                       React app
  main.tsx, App.tsx        Entry, fonts, and routes: / (report), /tech, /privacy
  router.tsx               Tiny History API router
  flow/                    The report: PhotoStep, PinStep, PinMap (Leaflet, loaded on demand), NoteStep,
                           Investigating, ResultView, EmailComposer, ContextChips, SearchSuggestions; state.ts
  pages/                   TechPage (/tech), PrivacyPage (/privacy)
  components/              Mark (wordmark with FIX circled, map-pin ring, headline paint ring), SiteChrome (header and footer)
  lib/                     API client, captcha worker, photo prep, email draft, mail links, and .eml builder, place labels (+ tests)
  styles/                  tokens.css (colors, type, spacing), then base, layout, flow, result, pages
  dev/                     Scene harness for design review: ?scene=<name> in dev only, absent from builds
shared/types.ts            Types shared by the server and the app
shared/pilots.ts           Pilot sites: subdomain, area circle, partner and the page that publishes its inbox
public/                    Favicon, app icons, web app manifest, share image, service worker (sw.js)
e2e/                       Playwright end-to-end tests and their offline test server (fixtures, no key needed)
playwright.config.ts       Chromium at phone (375 px) and desktop (1440 px) sizes, and WebKit as an iPhone 15
docs/                      Model benchmark write-up, README screenshots, and other docs
benchmarks/gemini-models/  Model benchmark script, test photos, and raw results
submission/                Devpost write-up, demo video script, thumbnail; video/ is the Remotion photo video
TODO.md                    Feature roadmap
.github/workflows/ci.yml   CI: unit tests and build, then end-to-end tests, on pushes to main and pull requests
```

## Tests

Run these before pushing:

```sh
npm test          # server, shared, and client unit tests (node:test via tsx)
npx tsc --noEmit  # type check
npm run build     # type check + production build into dist/
```

Tests sit next to the code they test as `*.test.ts`: server tests under `server/`, shared ones under `shared/`, client tests in `src/lib/`.

End-to-end tests (`e2e/`) drive the production build in Chromium at phone and desktop sizes, and in WebKit (Safari's engine) as an iPhone: the report with and without a photo (checking the uploaded photo has no metadata left, even from an encoder that adds its own as Safari's does), a removed or replaced photo taking its suggested spot with it, a photo that finishes decoding late, the whole flow by keyboard, Cancel, a failed lookup (focus, and the error in view at 320 px), the offline banner, axe on every page and step, the service worker, including opening the kept page when the network is too slow, a HEIC photo converted on the device, and that no search, pin, note, or email text ever appears in a URL. Every test runs under the server's Content-Security-Policy and fails on any violation. Their server uses the real bot check and rate limits with fixed answers for map facts and research, so they need no key and make no outside requests. They use ports 8811 and 8812 and write their report to `playwright-report/`.

```sh
npx playwright install chromium webkit   # once
npm run build && npm run e2e
# or leave dist/ alone:
npx vite build --outDir /tmp/fp && E2E_DIST_DIR=/tmp/fp npm run e2e
```

GitHub Actions (`.github/workflows/ci.yml`) runs `npm ci`, `npm test`, and `npm run build` on every push to `main` and every pull request, and an `e2e` job runs the end-to-end tests against the build, in Microsoft's Playwright image for the version in `package-lock.json` (browsers and their libraries come with it). When they fail, it uploads the Playwright report and traces.

### Design review

For design changes, also follow the review loop in [`AGENTS.md`](AGENTS.md). In `npm run dev`, add `?scene=<name>` to the URL to open any state without live calls, e.g. <http://127.0.0.1:5180/?scene=result-best-match>. The scene list is in `src/dev/scenes.ts`. Scenes exist only in dev builds.

## Working on it as a team

- Branch from `main` as `feat/<what>`, keep PRs small, and get one teammate to review before merging.
- Add a setting to `.env.example` (with a comment) whenever you add a new environment variable.
- [`TODO.md`](TODO.md) is the feature roadmap, with open items by priority. Tick them off as you go.
- [`submission/submission.md`](submission/submission.md) is the Devpost write-up and [`submission/video-script.md`](submission/video-script.md) the demo video script. Update them when features change.

> [!CAUTION]
> Never commit `.env`; it holds the Gemini key. `.env`, `node_modules/`, and `dist/` are already gitignored. Don't paste keys into chats or issues.

## Deploy

Any host that runs one long-lived Node process works (Render, Railway, Fly.io, a small VM):

- Build: `npm ci && npm run build`
- Start: `npm start`
- Run a single instance. The bot check and rate limits live in memory.

| Variable | What it does |
|---|---|
| `GEMINI_API_KEY` | Required. Server-side only. Search grounding needs a billed Google AI project. |
| `GEMINI_MODEL` | Defaults to `gemini-3.6-flash`. See the [model benchmark](docs/gemini-model-benchmark.md) for why, and how other models compare. |
| `PORT`, `HOST` | Where the server listens (defaults `8787`, `127.0.0.1`). Use `HOST=0.0.0.0` on most hosts. |
| `TRUST_PROXY` | Set to the number of proxies in front of the app (usually `1`) so rate limits see real visitor IPs instead of the proxy's. On Render, rate limits use Cloudflare's visitor address instead (see [Render](#render)). |
| `RESEARCH_RATE_LIMIT` | Reports per visitor IP per 15 minutes (default 5). Raise it for a demo on shared Wi-Fi. |
| `GEOCODER_USER_AGENT` | Contact info sent to OpenStreetMap services, which their usage policy requires. Defaults to `FixPlease/2.0 (+https://fixplease.work)`; a fork should set its own. |
| `NOMINATIM_BASE_URL` | Point at your own geocoder for real traffic. Also the last-resort campus lookup. When it's down, street-address search and pin labels fall back to the U.S. Census, and place-name search to Photon. |
| `PHOTON_BASE_URL` | Photon instance for place-name search while Nominatim is down (default `https://photon.komoot.io`, komoot's public one). |
| `OVERPASS_URL` | Overpass instance for road, campus, and streetlight facts. The public one is often overloaded; the server backs off for 60 s after a failure, and U.S. Census TIGER data stands in for the road, route number, and campus (not streetlights). |
| `CAPTCHA_SECRET` | Optional stable signing secret for the bot check. |

### Render

fixplease.work is one Render web service (Node runtime) that deploys automatically on every push to `main`. To set one up:

| Setting | Value |
|---|---|
| Build command | `npm ci && npm run build` |
| Start command | `npm start` |
| Health check path | `/api/health` |
| Instances | 1. The bot check's single-use state and the rate limits live in memory. |
| Node | Render reads `engines.node` in `package.json` (`>=24`, so it picks the newest release). Set `NODE_VERSION` to pin one. |
| Environment | `GEMINI_API_KEY`, `HOST=0.0.0.0`, and a `GEOCODER_USER_AGENT` with your contact. Don't set `PORT`: Render sets it. |

Every request reaches a Render service through Cloudflare, which puts the visitor's address in `CF-Connecting-IP` and refuses requests that already carry that header, so visitors can't forge it. Render sets `RENDER=true` on every service, and when it's set the rate limits key on that header. `TRUST_PROXY` only matters if the header is missing.

To check the limits after a deploy, send `curl -si https://fixplease.work/api/locations/search -H 'Content-Type: application/json' -d '{"query":"ab"}'` a few times and compare the `pk` in the `RateLimit-Policy` response header. It should stay the same on every request and equal `base64(first 12 hex characters of sha256(your IP))`; a spoofed `X-Forwarded-For` header must not change it.

### Pilot subdomain

`gbs.fixplease.work` runs on the same Render service as `fixplease.work`. To point it there ([Render's custom domain guide](https://render.com/docs/custom-domains)):

1. In the Render Dashboard, open the service's **Settings**, then **Custom Domains** → **Add Custom Domain**, and enter `gbs.fixplease.work`.
2. At Porkbun, in the DNS records for `fixplease.work`, add a `CNAME` record with host `gbs` pointing at the service's `onrender.com` address (shown in the Render Dashboard). Don't add an `AAAA` record.
3. Back in Render, click **Verify**. Render then issues the HTTPS certificate.
4. Check <https://gbs.fixplease.work/api/health>, then run one report inside the circle and confirm the To line shows the association's inbox. That proves the server can load greenbeltstation.net from Render.

Render's Hobby plan includes 2 custom domains; each one past that costs $0.25 a month.

## Privacy

- No accounts, no database, no analytics. Reports live in the page and are gone when you close it.
- The resized photo (if you add one), pin, and note go to Google Gemini. Requests use `store: false`, but Google keeps search-grounded requests for up to 30 days under its API terms.
- Map tiles and address lookups come from OpenStreetMap. The pin's coordinates also go to the U.S. Census Bureau (city limits, county, nearest road, campus). Only while OpenStreetMap's search is down, a typed street address goes to the Census geocoder, and a search it can't match (a place name) to Photon, komoot's OpenStreetMap search.
- Your browser keeps a copy of the site's page, code, and fonts (a service worker) so it opens faster and offline. Nothing from a report is stored.
- The bot check is a self-hosted proof of work (ALTCHA) that runs quietly in the browser.
- Searches, pins, and notes travel in request bodies, never in URLs. Render and Cloudflare may log each request's time, IP address, method, and path (`POST /api/locations/search`); searches and pins are never part of that. The Privacy page says so.
- The server sends a Content-Security-Policy (`CONTENT_SECURITY_POLICY` in `server/app.ts`): scripts, fonts, and requests come only from the site itself, and nothing runs strings as code (so HEIC photos use heic-to's `csp` build). Styles may also be inline (Leaflet, Google's search suggestions), images `data:` or OpenStreetMap's tiles, and workers `blob:` (the HEIC decoder's). Adding anything from another origin means adding it there; the end-to-end tests fail on any violation. `npm run dev` serves pages from Vite without the policy, so violations show only on a production build (`npm run build && npm start`) or in the end-to-end tests.

**Not for emergencies.** If someone is hurt, or wires are down, call your local emergency number.

## API

| Endpoint | Purpose |
|---|---|
| `GET /api/health` | Whether the Gemini key is configured. |
| `GET /api/captcha/challenge` | Single-use proof-of-work challenge. |
| `POST /api/locations/search` | `{ query }`: address search, up to 5 places. On a pilot host, only places inside the pilot's circle. When Nominatim is down, street addresses fall back to the U.S. Census geocoder, and place names to Photon. |
| `POST /api/locations/reverse` | `{ latitude, longitude }`: address for a pin, or `null`. |
| `POST /api/locations/context` | `{ latitude, longitude }`: map facts for a pin (road, route number, campus, city limits, streetlights). |
| `POST /api/investigate` | `{ photoDataUrl, location, details }` plus the `X-Captcha-Token` header returns who fixes it, the evidence, and contacts. `photoDataUrl` may be `null` (no photo); then `details` must be at least 5 characters, or the error is `DETAILS_REQUIRED`. On a pilot host, a pin outside the pilot's circle is `OUTSIDE_PILOT_AREA`. With `Accept: text/event-stream`, it streams a `progress` event as each step starts and ends, then one `result` (the report) or `error` (`{ error, code }`); failures before the research starts are still plain JSON errors. `ReportProgress` in `shared/types.ts`. |

Errors are always `{ error, code }`. Shared types live in `shared/types.ts`. Lookups are POSTs with JSON bodies so that searches and pins stay out of URLs, which hosting and proxy logs record. They need `Content-Type: application/json` and answer anything else with 415 `INVALID_REQUEST` before the rate limit counts it, so another site can't use up a visitor's lookups with form or text posts.

## Glossary

These terms mean the same thing in the code, the UI, and this README.

| Term | Definition |
|---|---|
| _verdict_ | How sure a result is: `confirmed` ("Confirmed on an official site"), `best_match` ("Best match. Worth a quick check."), or `unidentified` ("We couldn't identify the office"). On a pilot host it is `pilot` (the pilot's stamp): the report goes to the pilot's partner, and no office research runs. `Verdict` in `shared/types.ts`. |
| _pilot_ | A subdomain of fixplease.work for one area, such as `gbs.fixplease.work` for Greenbelt Station. Inside its circle every report is addressed to its partner; a pin outside the circle can't be confirmed. `PILOTS` in `shared/pilots.ts`. |
| _evidence_ | The coverage quote and the page it was found on. It exists only for `confirmed` results, and the quote appears word for word on that page. Shown as "The proof". |
| _map facts_ | What OpenStreetMap and the Census say about the pin: nearest road and route number, campus and its website, mapped streetlights and their operator, and the city, town, township, or county. `LocationContext` in `shared/types.ts`, built by `server/geo/context.ts`. |
| _official page_ | A loaded page on a public-sector host (`.gov`, `.mil`, `.edu`, U.S. state and locality domains such as `state.md.us`, and national equivalents such as `gov.uk`) or on the campus's own website. `isOfficialPageHost` in `server/research/provenance.ts`. |
| _model-named page_ | A page Gemini names that Google Search didn't return. It counts only if it is on a government or university domain, on a site search already returned, or on the campus's own website, and it loads during the report. |
| _repair inbox_ | The fallback when the email Gemini found can't be verified: a repair or service address on the office's own domain, published on an official page the server loaded. |
| _recitation retry_ | When Gemini blocks an answer for repeating web text too closely, the server asks once more without quotes. The result is at most `best_match`. |
| _second look_ | When research names an office but none of its official pages load, one more Gemini call with Google Search for another official site that names the office. Only government or university pages Google returns count, and only if they name the office. `secondLook` in `server/research/pipeline.ts`. |
| _search suggestions_ | Google's search suggestion chips (`searchSuggestionsHtml`). The Gemini API terms require showing them as Google sends them, so the app never restyles their HTML or CSS. |
| _scene_ | A frozen UI state for design review, opened with `?scene=<name>` in dev builds only. Listed in `src/dev/scenes.ts`. |

## Documentation

| Document | What's in it |
|---|---|
| [How it's built](https://fixplease.work/tech) | The pipeline and trust rules, on the live site. |
| [Privacy](https://fixplease.work/privacy) | What is sent to Gemini. |
| [`docs/gemini-model-benchmark.md`](docs/gemini-model-benchmark.md) | Why `gemini-3.6-flash` is the default, and how other models compare. |
| [`AGENTS.md`](AGENTS.md) | Design benchmark, self-review loop, product rules, speed and accessibility limits. |
| [`TODO.md`](TODO.md) | Feature roadmap, open items by priority. |
| [`submission/submission.md`](submission/submission.md) | Devpost write-up. |
| [`submission/video-script.md`](submission/video-script.md) | Demo video script. |

## Credits

GullHacks rules allow public frameworks if we credit them. Fix Please is built on:

| Project | Use | License |
|---|---|---|
| [React](https://react.dev) 19 | User interface | MIT |
| [Vite](https://vite.dev) 8, [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react) | Dev server and production build | MIT |
| [TypeScript](https://www.typescriptlang.org) 7 | Types across the app and server | Apache-2.0 |
| [Express](https://expressjs.com) 5, [express-rate-limit](https://github.com/express-rate-limit/express-rate-limit) | API server and request limits | MIT |
| [Zod](https://zod.dev) 4 | Request and model-output schemas | MIT |
| [tsx](https://tsx.is), [concurrently](https://github.com/open-cli-tools/concurrently), [dotenv](https://github.com/motdotla/dotenv) | Running the server, dev scripts, `.env` loading | MIT, MIT, BSD-2-Clause |
| [Leaflet](https://leafletjs.com) | Map | BSD-2-Clause |
| [exifr](https://github.com/MikeKovarik/exifr) | Reading photo GPS on the device | MIT |
| [heic-to](https://github.com/hoppergee/heic-to) ([libheif](https://github.com/strukturag/libheif)) | Converting iPhone HEIC photos on the device in browsers that can't read HEIC; loaded only when a HEIC photo is picked | LGPL-3.0 |
| [DOMPurify](https://github.com/cure53/DOMPurify) | Sanitizing Google search suggestions | MPL-2.0 or Apache-2.0 |
| [ALTCHA](https://altcha.org) (`altcha-lib`) | Self-hosted proof-of-work bot check | MIT |
| [Lucide](https://lucide.dev) (`lucide-react`) | Icons | ISC |
| [Public Sans](https://public-sans.digital.gov) and [Big Shoulders](https://github.com/xotypeco/big_shoulders) via [Fontsource](https://fontsource.org) | Body and display type, self-hosted | OFL-1.1 |
| [Playwright](https://playwright.dev), [axe-core](https://github.com/dequelabs/axe-core) (`@axe-core/playwright`) | End-to-end and accessibility tests (development only) | Apache-2.0, MPL-2.0 |

Data and services:

- Map tiles, addresses, roads, campuses, and streetlights: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors (ODbL), via the OpenStreetMap tile server, [Nominatim](https://nominatim.org), and the [Overpass API](https://overpass-api.de).
- City limits, counties, and backup address search: [U.S. Census Bureau Geocoder](https://geocoding.geo.census.gov).
- Backup place-name search: [Photon](https://photon.komoot.io) by komoot, over OpenStreetMap data (ODbL).
- Roads, route numbers, and campuses when Overpass is down: [U.S. Census Bureau TIGERweb](https://tigerweb.geo.census.gov) (TIGER/Line data, public domain).
- Photo reading and research: [Google Gemini API](https://ai.google.dev) with Google Search grounding and URL context.
