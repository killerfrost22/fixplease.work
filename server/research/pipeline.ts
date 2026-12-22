import type {
  Coordinates,
  Investigation,
  InvestigationRequest,
  IssueKind,
  LocationContext,
  PublishedContact,
  ReportProgress,
  SourceLink,
} from '../../shared/types.js';
import type { Pilot } from '../../shared/pilots.js';
import { ApiError } from '../errors.js';
import type { PageTransport, Resolver } from './fetch-page.js';
import {
  createInteraction,
  DEFAULT_GEMINI_MODEL,
  readInteraction,
  RecitationBlockedError,
  researchFailed,
  researchUnavailable,
  lowestThinkingLevel,
  type CallOptions,
  type GroundedOutput,
} from './gemini.js';
import {
  formatInput,
  formatInstruction,
  pilotInput,
  pilotInstruction,
  researchInput,
  researchInstruction,
  secondLookInput,
  secondLookInstruction,
} from './prompt.js';
import {
  emailDomain,
  hostOf,
  isOfficialHost,
  isOfficialPageHost,
  isSearchRedirect,
  modelNamedHostAllowed,
  sameOfficeDomain,
  SEARCH_REDIRECT_HOST,
  trustedCampusHost,
  type UrlRuleContext,
} from './provenance.js';
import { draftJsonSchema, parseDraftValue, parsePilotDraftValue, pilotDraftJsonSchema, type Draft, type PilotDraft } from './schema.js';
import { scrubFreeText, type VerifiedValues } from './scrub.js';
import {
  cleanQuote,
  findPage,
  findRepairInbox,
  loadPages,
  namesOffice,
  quoteOnPage,
  urlKey,
  verifyEmail,
  verifyPhone,
  type LoadedPage,
  type LoadOptions,
  type PageRequest,
} from './verify.js';

export interface InvestigateOptions {
  signal?: AbortSignal;
  /**
   * Map facts for the pin. The pipeline waits ~4 s, then aborts `signal`; a lookup that answers right away with the
   * facts it has (marked partial) is used, otherwise the report continues without (context: null).
   */
  getContext?: (point: Coordinates, signal?: AbortSignal) => Promise<LocationContext>;
  /** The pilot the report came from. Its partner gets the report, and no office research runs. */
  pilot?: Pilot | null;
  /** Called when a stage starts or ends, so the page can show real progress. Never throws back into the pipeline. */
  onProgress?: (event: ReportProgress) => void;
}

/** Everything the pipeline touches outside itself, so tests can run it offline. */
export interface ResearchDeps {
  env: NodeJS.ProcessEnv;
  /** Used for Gemini calls. */
  fetch: typeof fetch;
  /** DNS for the page loader's public-address checks. */
  resolve: Resolver;
  /** HTTP for loading cited pages. */
  pageTransport: PageTransport;
  now: () => Date;
  contextWaitMs: number;
  budgetMs: number;
  pageTimeoutMs: number;
  /** Optional phase timings (ms), e.g. for a smoke run. */
  onPhase?: (phase: string, ms: number) => void;
}

export const CONTEXT_WAIT_MS = 4_000;
/** After the wait ends, how long a lookup may take to hand over the facts it already has. */
const CONTEXT_GRACE_MS = 250;
export const BUDGET_MS = 45_000;
const MAX_SEARCH_PAGES = 10;
const MAX_NAMED_PAGES = 6;
const MAX_SOURCES = 8;
/**
 * The second look starts only with this much of the budget left: one grounded call and its page loads (up to 6 s).
 * Live on Dec 22, case D reports reached it after 15–19 s, and it took 4–8 s.
 */
const SECOND_LOOK_MIN_MS = 15_000;
/** The second look stops this long before the budget ends, so a slow one still leaves time to answer with what we have. */
const SECOND_LOOK_RESERVE_MS = 1_000;

const WARN_BEST_MATCH =
  "Best match. Worth a quick check: we couldn't find a sentence on an official page that proves this office covers this exact spot.";
const WARN_DAYTIME =
  "This photo looks like it was taken in daylight, and your note doesn't say the light is out. Add when you saw it out (for example, \"dark every night this week\") so the office knows what to check.";
const WARN_NO_CONTEXT_PHOTO =
  "Map facts for this spot didn't load in time, so this answer is based on the photo, the address, and your note.";
const WARN_NO_CONTEXT_NOTE = "Map facts for this spot didn't load in time, so this answer is based on the address and your note.";
const WARN_PARTIAL_CONTEXT =
  "Some map facts didn't load, so this answer may be missing details such as the road, campus, street lights, or city limits.";
/** The office's own site, named as plain text (never a link) only when it answered our server with a refusal. */
const warnOtherSite = (host: string | null) =>
  host
    ? `The office's own website, ${host}, turned our server away, so this answer comes from another official site that names the office. Check ${host} yourself before you send.`
    : "The official pages we first found for this office didn't load, so this answer comes from another official site that names the office. Check the office's own website before you send.";
const NOTE_OTHER_SITE = 'Another official site that names this office.';
const REASON_UNIDENTIFIED =
  "We couldn't identify the office that maintains this exact spot, so we're not naming one. The map facts show the municipality, county, and road we found.";
// Used when the model's own wording had to be removed because it carried unverified contacts or links.
const REASON_CONFIRMED_NEUTRAL = 'An official page we loaded says this office covers this spot. See the sources below.';
const REASON_BEST_MATCH_NEUTRAL = 'This is our best match for the office that covers this spot. Check the sources below.';
const TITLE_NEUTRAL = 'Problem to report';

async function waitForContext(
  getContext: InvestigateOptions['getContext'],
  point: Coordinates,
  signal: AbortSignal,
  waitMs: number,
): Promise<LocationContext | null> {
  if (!getContext) return null;
  const wait = AbortSignal.any([signal, AbortSignal.timeout(waitMs)]);
  if (wait.aborted) return null;
  // tsconfig targets ES2023, so no Promise.withResolvers.
  const gaveUp = new Promise<null>((resolve) =>
    wait.addEventListener('abort', () => setTimeout(resolve, CONTEXT_GRACE_MS, null), { once: true }),
  );
  return Promise.race([getContext(point, wait).catch(() => null), gaveUp]);
}

const UNKNOWN = /^(?:unknown|none|n\/?a|not (?:known|found|sure)|unclear|null)\.?$/i;
const known = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim();
  return trimmed && !UNKNOWN.test(trimmed) ? trimmed : null;
};

function urlsInText(text: string): string[] {
  return [...new Set([...text.matchAll(/https?:\/\/[^\s<>"'`)\]|]+/g)].map((match) => match[0].replace(/[.,;:!?]+$/, '')))];
}

/**
 * Google's suggestion snippets from both grounded calls, each kept whole and unchanged, one after the other: the same
 * way `readInteraction` joins the snippets of several searches in one call.
 */
function joinSuggestions(...snippets: Array<string | null | undefined>): string | null {
  const kept = [...new Set(snippets.filter((snippet): snippet is string => !!snippet))];
  return kept.length ? kept.join('\n') : null;
}

function parseJson<T>(text: string, parse: (value: unknown) => T | null): T {
  const json = text.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw researchFailed();
  }
  const draft = parse(value);
  if (!draft) throw researchFailed();
  return draft;
}

/** The issue as the user sees it: model-written text with unverified contacts and links removed. */
function scrubbedIssue(issue: Draft['issue'], scrub: (text: string | null) => string | null): Investigation['issue'] {
  return {
    kind: issue.kind,
    title: scrub(issue.title) ?? TITLE_NEUTRAL,
    summary: scrub(issue.summary),
    spot: scrub(known(issue.spot)),
    observations: issue.observations.flatMap((item) => scrub(item) ?? []).slice(0, 4),
  };
}

/** A streetlight photo that looks like daytime, with a note that doesn't say the light is out. */
function lightLooksOn(draft: Pick<PilotDraft, 'issue' | 'photoLooksDaytime' | 'noteSaysLightIsOut'>, hasPhoto: boolean): boolean {
  return draft.issue.kind === 'streetlight' && hasPhoto && draft.photoLooksDaytime === true && draft.noteSaysLightIsOut !== true;
}

export async function runInvestigation(
  request: InvestigationRequest,
  options: InvestigateOptions,
  deps: ResearchDeps,
): Promise<Investigation> {
  const apiKey = deps.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw researchUnavailable();
  const model = deps.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const budget = AbortSignal.timeout(deps.budgetMs);
  const signal = options.signal ? AbortSignal.any([options.signal, budget]) : budget;
  // Every step honours `signal`, but a stuck one (a socket that never closes) must not outlive the budget either.
  const stopped = new Promise<never>((_resolve, reject) => {
    if (signal.aborted) reject(signal.reason);
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  try {
    const call = { apiKey, fetch: deps.fetch, signal };
    const work = options.pilot
      ? investigatePilot(request, options.pilot, options, deps, call, model)
      : investigateWithin(request, options, deps, call, model);
    return await Promise.race([work, stopped]);
  } catch (error) {
    if (options.signal?.aborted) throw options.signal.reason;
    if (error instanceof ApiError) throw error;
    console.warn(
      budget.aborted
        ? `[research] gave up after ${deps.budgetMs} ms`
        : `[research] failed: ${error instanceof Error ? error.name : 'unknown error'}`,
    );
    throw researchFailed();
  }
}

async function investigateWithin(
  request: InvestigationRequest,
  options: InvestigateOptions,
  deps: ResearchDeps,
  call: CallOptions,
  model: string,
): Promise<Investigation> {
  const { signal } = call;
  const started = performance.now();
  let mark = Date.now();
  const phase = (name: string) => {
    const now = Date.now();
    deps.onPhase?.(name, now - mark);
    mark = now;
  };

  const progress = options.onProgress ?? (() => undefined);
  const point = { latitude: request.location.latitude, longitude: request.location.longitude };
  // Without a photo the note is the only description, and nothing the model or the server writes may mention a photo.
  const hasPhoto = request.photoDataUrl !== null;
  progress({ step: 'facts', state: 'start' });
  const context = await waitForContext(options.getContext, point, signal, deps.contextWaitMs);
  signal.throwIfAborted();
  progress({ step: 'facts', state: 'done' });
  phase('context');

  // ---- research (search grounding + URL context); one no-quote retry if blocked for recitation
  let noQuote = false;
  const research = async (): Promise<GroundedOutput> =>
    readInteraction(
      await createInteraction(
        {
          model,
          system_instruction: researchInstruction(hasPhoto),
          input: researchInput(request, context, noQuote),
          tools: [{ type: 'google_search' }, { type: 'url_context' }],
          // Measured live on Nov 7: `low` answered in ~5 s; `medium` plus mandatory URL-context reads took ~44 s,
          // nearly the whole 45 s budget.
          generation_config: { thinking_level: 'low' },
        },
        call,
      ),
    );
  let grounded: GroundedOutput;
  progress({ step: 'search', state: 'start' });
  try {
    grounded = await research();
  } catch (error) {
    if (!(error instanceof RecitationBlockedError)) throw error;
    noQuote = true;
    grounded = await research();
  }
  if (!grounded.text) throw researchFailed();
  progress({ step: 'search', state: 'done' });
  phase('research');
  progress({ step: 'check', state: 'start' });

  // ---- load cited pages while the format call runs
  const campusHost = trustedCampusHost(context?.campus?.website);
  const searchSources = grounded.searchSources.slice(0, MAX_SEARCH_PAGES);
  const searchKeys = new Set(searchSources.map((source) => urlKey(source.url)));
  const rules: UrlRuleContext = {
    searchHosts: new Set(
      searchSources.filter((s) => !isSearchRedirect(s.url)).flatMap((s) => hostOf(s.url) ?? []),
    ),
    campusHost,
  };
  const refused = new Map<string, string>();
  const loadOptions: LoadOptions = {
    resolve: deps.resolve,
    transport: deps.pageTransport,
    signal,
    campusHost,
    timeoutMs: deps.pageTimeoutMs,
    refused,
  };
  const attempted = new Set<string>();
  const namedRequests = (urls: string[]): PageRequest[] => {
    const requests: PageRequest[] = [];
    for (const url of urls) {
      const key = urlKey(url);
      const host = hostOf(url);
      if (!key || !host || attempted.has(key) || searchKeys.has(key)) continue;
      if (!modelNamedHostAllowed(host, rules)) continue;
      attempted.add(key);
      requests.push({ url, searchReturned: false });
      if (requests.length >= MAX_NAMED_PAGES) break;
    }
    return requests;
  };
  for (const source of searchSources) attempted.add(urlKey(source.url) ?? source.url);
  const firstRequests: PageRequest[] = [
    ...searchSources.map((s) => ({ url: s.url, searchReturned: true, searchTitle: s.title })),
    ...namedRequests([...urlsInText(grounded.text), ...grounded.modelNamedUrls]),
  ];
  let opened = firstRequests.length;
  const firstRound = loadPages(firstRequests, loadOptions);

  const sourceIds = searchSources.map((source, index) => ({ id: `S${index + 1}`, ...source }));
  const format = async (): Promise<Draft> => {
    const interaction = await createInteraction(
      {
        model,
        system_instruction: formatInstruction(hasPhoto),
        input: formatInput(grounded.text, sourceIds, request.details, noQuote),
        response_format: { type: 'text', mime_type: 'application/json', schema: draftJsonSchema(hasPhoto) },
        generation_config: { thinking_level: lowestThinkingLevel(model) },
      },
      call,
    );
    return parseJson(readInteraction(interaction).text, (value) => parseDraftValue(value, hasPhoto));
  };
  const formatted = (async () => {
    try {
      return await format();
    } catch (error) {
      if (!(error instanceof RecitationBlockedError)) throw error;
      noQuote = true;
      return format();
    }
  })();
  // Settle both before deciding, so a format failure doesn't leave page loads running unobserved.
  const [pagesResult, draftResult] = await Promise.allSettled([firstRound, formatted]);
  if (draftResult.status === 'rejected') throw draftResult.reason;
  if (pagesResult.status === 'rejected') throw pagesResult.reason;
  const draft = draftResult.value;
  let pages = pagesResult.value;
  phase('format+pages');

  // Hosts behind Google's redirect links are known only now.
  for (const page of pages) if (page.searchReturned) rules.searchHosts.add(page.host);

  // ---- pages the draft names that weren't loaded yet
  const refUrl = (ref: string | null): string | null => {
    const value = known(ref);
    if (!value) return null;
    const id = value.match(/^S(\d+)$/i);
    if (id) return sourceIds[Number(id[1]) - 1]?.url ?? null;
    const url = urlsInText(value)[0];
    return url ?? null;
  };
  const refs = {
    coverage: refUrl(draft.coverageSource),
    reporting: refUrl(draft.reportingPage),
    website: refUrl(draft.officialWebsite),
    email: refUrl(draft.emailSource),
    phone: refUrl(draft.phoneSource),
  };
  const draftSourceUrls = draft.sources.map(refUrl).filter((url): url is string => url !== null);
  const secondRound = namedRequests(
    [...Object.values(refs), ...draftSourceUrls].filter((url): url is string => url !== null),
  );
  if (secondRound.length) {
    opened += secondRound.length;
    pages = [...pages, ...(await loadPages(secondRound, loadOptions))];
    phase('more pages');
  }
  progress({ step: 'check', state: 'done', pages: { opened, loaded: pages.length } });

  // Search pages always count; a model-named page counts only if where it actually landed passes the URL rules.
  const checked = pages.filter((page) => page.searchReturned || modelNamedHostAllowed(page.host, rules));

  // ---- second look: the draft names an office, but none of the official pages behind it loaded (its site turned the
  // server away, timed out, or the URLs were made up). If enough budget is left, one more grounded call looks for the
  // office on other official sites; only pages there that load and name it can stand behind it.
  const draftOrganization = known(draft.organization);
  const timeLeft = deps.budgetMs - (performance.now() - started);
  let look: SecondLook | null = null;
  if (draftOrganization && !checked.some((page) => page.official) && timeLeft >= SECOND_LOOK_MIN_MS) {
    progress({ step: 'second-look', state: 'start' });
    look = await secondLook(
      { organization: draftOrganization, department: known(draft.department), problem: draft.issue.kind },
      request,
      context,
      { refusedHosts: [...new Set(refused.values())], attempted },
      loadOptions,
      call,
      model,
      // AbortSignal.timeout takes whole milliseconds only.
      Math.floor(timeLeft - SECOND_LOOK_RESERVE_MS),
    );
    progress({ step: 'second-look', state: 'done', pages: { opened: look?.opened ?? 0, loaded: look?.loaded ?? 0 } });
    phase('second look');
  }
  const otherSites = look?.pages ?? [];
  const kept = [...checked, ...otherSites];
  const official = kept.filter((page) => page.official);

  // ---- responsibility. Naming an office needs at least one loaded official page behind it; otherwise say we don't know.
  const organization = official.length > 0 ? draftOrganization : null;
  // The second look isn't asked for a quote: its job is finding the office named, and a sentence that merely names it
  // (a press release, a directory line) must not read as proof. Research's own quote still counts when it is word
  // for word on a page the second look loaded.
  const quote = known(draft.coverageQuote);
  let evidence: Investigation['responsibility']['evidence'] = null;
  let evidencePage: LoadedPage | undefined;
  if (organization && quote && !noQuote) {
    const cited = findPage(kept, refs.coverage);
    const candidates = cited?.official ? [cited, ...official.filter((page) => page !== cited)] : official;
    evidencePage = candidates.find((page) => quoteOnPage(quote, page));
    if (evidencePage) evidence = { url: evidencePage.url, quote: cleanQuote(quote) };
  }

  // The reporting link must be an official page that loaded; a news or SEO page is not "the office's form".
  const reportingPage = organization ? findPage(official, refs.reporting) : undefined;
  const websitePage = organization ? findPage(kept, refs.website) : undefined;
  let email: PublishedContact | null = null;
  let phone: PublishedContact | null = null;
  if (organization) {
    // The second look was asked for this office's address on the pages it found, so its answer goes first.
    email =
      verifyEmail(look?.email ?? null, undefined, official) ?? verifyEmail(known(draft.email), findPage(kept, refs.email), official);
    // Another site's own address is that site's, not this office's: a town's page that names the county's roads
    // office still prints the town's own public works inbox.
    const listed = email;
    if (listed && otherSites.some((page) => page.url === listed.sourceUrl && sameOfficeDomain(emailDomain(listed.value), page.host))) {
      email = null;
    }
    // A phone number carries no domain, so on another site's page nothing ties it to this office (a second look on
    // Dec 22 showed a neighboring town's public works line). Phones come only from the pages research found.
    phone = verifyPhone(known(draft.phone), findPage(checked, refs.phone), checked.filter((page) => page.official));
    if (!email) {
      // A fallback inbox must be on the office's own domain, which another site's page is not.
      const officeHosts = [evidencePage, reportingPage, websitePage]
        .filter((page): page is LoadedPage => page?.official === true && !otherSites.includes(page))
        .map((page) => page.host);
      const preferred = [evidencePage, reportingPage, websitePage].filter((page): page is LoadedPage => !!page);
      email = findRepairInbox([...new Set([...preferred, ...official])], officeHosts);
    }
  }

  // ---- sources: pages that loaded, most relevant first. Notes are written here, never taken from the model,
  // because a model's description of a page is a claim nobody checked.
  const notes = new Map<LoadedPage, string>();
  const note = (page: LoadedPage | undefined, text: string) => {
    if (page && !notes.has(page)) notes.set(page, text);
  };
  note(evidencePage, 'Has the sentence that shows who covers this spot.');
  note(reportingPage, reportingPage?.official ? 'Official page for reporting this.' : 'Page for reporting this.');
  const emailPage = email ? findPage(kept, email.sourceUrl) : undefined;
  const phonePage = phone ? findPage(kept, phone.sourceUrl) : undefined;
  note(emailPage, 'Lists the email address.');
  note(phonePage, 'Lists the phone number.');
  if (websitePage?.official) note(websitePage, "The office's own website.");
  for (const page of otherSites) note(page, NOTE_OTHER_SITE);
  const listed = draftSourceUrls.flatMap((url) => findPage(kept, url) ?? []);
  const contactPages = [emailPage, phonePage].filter((page): page is LoadedPage => !!page);
  const ordered = [
    ...new Set([
      ...[evidencePage, reportingPage, websitePage].filter((page): page is LoadedPage => !!page),
      ...contactPages,
      ...listed,
      ...kept.filter((page) => page.official),
      ...kept,
    ]),
  ];
  const seenUrls = new Set<string>();
  const sources: SourceLink[] = [];
  for (const page of ordered) {
    const key = urlKey(page.url) ?? page.url;
    if (seenUrls.has(key)) continue;
    seenUrls.add(key);
    sources.push({
      title: (page.title ?? page.searchTitle ?? page.host).slice(0, 160),
      url: page.url,
      note: notes.get(page) ?? null,
      official: page.official,
    });
    if (sources.length >= MAX_SOURCES) break;
  }

  // ---- warnings
  const warnings: string[] = [];
  if (organization && !evidence) warnings.push(WARN_BEST_MATCH);
  if (organization && otherSites.length > 0) {
    // Named only when a page the draft cites for this office was refused by an official host: then it is the office's
    // site, as far as research could tell, and it really did turn us away.
    const refusedHost = [refs.website, refs.coverage, refs.reporting, refs.email, refs.phone, ...draftSourceUrls]
      .map((url) => (url ? refused.get(urlKey(url) ?? url) : undefined))
      .find((host): host is string => host !== undefined && isOfficialHost(host));
    warnings.push(warnOtherSite(refusedHost?.replace(/^www\./, '') ?? null));
  }
  if (lightLooksOn(draft, hasPhoto)) warnings.push(WARN_DAYTIME);
  if (!context) warnings.push(hasPhoto ? WARN_NO_CONTEXT_PHOTO : WARN_NO_CONTEXT_NOTE);
  else if (context.partial) warnings.push(WARN_PARTIAL_CONTEXT);

  // ---- model-written text may not carry contacts or links the server didn't verify
  const verified: VerifiedValues = {
    email: email?.value ?? null,
    phone: phone?.value ?? null,
    urls: [...sources.map((source) => source.url), ...(evidence ? [evidence.url] : []), ...(reportingPage ? [reportingPage.url] : [])],
  };
  const scrub = (text: string | null) => (text ? scrubFreeText(text, verified, { allowPhotoMentions: hasPhoto }) : null);
  // Without proof on a loaded page, the reason must not sound certain, so a best match gets the hedged wording.
  const reason = evidence
    ? (scrub(draft.reason) ?? REASON_CONFIRMED_NEUTRAL)
    : (scrub(draft.hedgedReason) ?? REASON_BEST_MATCH_NEUTRAL);
  return {
    issue: scrubbedIssue(draft.issue, scrub),
    responsibility: organization
      ? {
          verdict: evidence ? 'confirmed' : 'best_match',
          organization,
          department: scrub(known(draft.department)),
          reason,
          evidence,
          reportingUrl: reportingPage?.url ?? null,
          email,
          phone,
        }
      : {
          verdict: 'unidentified',
          organization: null,
          department: null,
          reason: REASON_UNIDENTIFIED,
          evidence: null,
          reportingUrl: null,
          email: null,
          phone: null,
        },
    sources,
    warnings,
    searchSuggestionsHtml: joinSuggestions(grounded.searchSuggestionsHtml, look?.searchSuggestionsHtml),
    context,
    generatedAt: deps.now().toISOString(),
  };
}

/** What the second look found. Only `pages` were checked by the server; the cited values are claims still to verify. */
interface SecondLook {
  /** Official pages on other sites that loaded during this report and name the office. */
  pages: LoadedPage[];
  /** Pages the server tried to open in this step, and how many loaded (naming the office or not). */
  opened: number;
  loaded: number;
  /** The address the model gave. Unchecked. */
  email: string | null;
  searchSuggestionsHtml: string | null;
}

/**
 * One grounded call for pages on other official sites (a state directory or manual, a state agency, a regional
 * council) that name the office, after none of the office's own pages loaded. The server contacts only official hosts
 * and Google's redirector, redirects included, since a page anywhere else can't count. Pages already tried and every
 * site that turned the server away (with its subdomains) are never asked again, so a refusal is respected, never
 * worked around through a redirect, a copy on another host, a cache, or an archive. Null when the call fails or runs
 * out of time; the report then stands as it was.
 */
async function secondLook(
  office: { organization: string; department: string | null; problem: IssueKind },
  request: InvestigationRequest,
  context: LocationContext | null,
  skip: { refusedHosts: string[]; attempted: Set<string> },
  loadOptions: LoadOptions,
  call: CallOptions,
  model: string,
  timeoutMs: number,
): Promise<SecondLook | null> {
  const signal = AbortSignal.any([call.signal, AbortSignal.timeout(timeoutMs)]);
  let grounded: GroundedOutput;
  try {
    grounded = readInteraction(
      await createInteraction(
        {
          model,
          system_instruction: secondLookInstruction(),
          input: secondLookInput(office, request, context, skip.refusedHosts),
          tools: [{ type: 'google_search' }],
          generation_config: { thinking_level: 'low' },
        },
        { ...call, signal },
      ),
    );
  } catch (error) {
    call.signal.throwIfAborted();
    // A recitation block, quota, or the time running out: the report already has an honest answer without it.
    console.warn(`[research] second look failed: ${error instanceof ApiError ? error.code : error instanceof Error ? error.name : 'unknown error'}`);
    return null;
  }

  const welcome = (host: string) =>
    isOfficialPageHost(host, loadOptions.campusHost) && !skip.refusedHosts.some((refused) => sameOfficeDomain(host, refused));
  const requests: PageRequest[] = [];
  let named = 0;
  // Pages come from Google's citations; a URL the model writes anyway is opened only on a welcome official host.
  const add = (url: string, search: { title: string | null } | null) => {
    const key = urlKey(url);
    const host = hostOf(url);
    if (!key || !host || skip.attempted.has(key) || !(isSearchRedirect(url) || welcome(host))) return;
    if (!search && named >= MAX_NAMED_PAGES) return;
    if (!search) named += 1;
    skip.attempted.add(key);
    requests.push({ url, searchReturned: search !== null, searchTitle: search?.title ?? null });
  };
  for (const source of grounded.searchSources.slice(0, MAX_SEARCH_PAGES)) add(source.url, { title: source.title });
  for (const url of [...urlsInText(grounded.text), ...grounded.modelNamedUrls]) add(url, null);
  const loaded = await loadPages(requests, {
    ...loadOptions,
    signal,
    allowHost: (host) => host === SEARCH_REDIRECT_HOST || welcome(host),
  });

  return {
    pages: loaded.filter((page) => page.official && namesOffice(office, page)),
    opened: requests.length,
    loaded: loaded.length,
    // "EMAIL: address", Markdown bold around the label ignored. Which page prints it is checked, not asked.
    email: known(grounded.text.match(/^[*_ \t]*EMAIL[*_ \t]*:[*_ \t]*(.*)$/im)?.[1]),
    searchSuggestionsHtml: grounded.searchSuggestionsHtml,
  };
}

/**
 * A pilot report: the partner gets it, so no search and no office research. One Gemini call reads the problem from
 * the photo and note while the partner's contact page loads; its inbox shows only if that page prints it right now.
 */
async function investigatePilot(
  request: InvestigationRequest,
  pilot: Pilot,
  options: InvestigateOptions,
  deps: ResearchDeps,
  call: CallOptions,
  model: string,
): Promise<Investigation> {
  const { signal } = call;
  const progress = options.onProgress ?? (() => undefined);
  const point = { latitude: request.location.latitude, longitude: request.location.longitude };
  const hasPhoto = request.photoDataUrl !== null;
  const describe = async (): Promise<PilotDraft> => {
    const interaction = await createInteraction(
      {
        model,
        system_instruction: pilotInstruction(hasPhoto),
        input: pilotInput(request),
        response_format: { type: 'text', mime_type: 'application/json', schema: pilotDraftJsonSchema(hasPhoto) },
        // Reading the problem is the whole job of this call, so it thinks more than the format call does.
        generation_config: { thinking_level: 'low' },
      },
      call,
    );
    return parseJson(readInteraction(interaction).text, (value) => parsePilotDraftValue(value, hasPhoto));
  };
  /** Runs one side-by-side stage between its start and done events. */
  const stage = async <T>(step: ReportProgress['step'], work: Promise<T>, pagesOf?: (value: T) => ReportProgress['pages']) => {
    const value = await work;
    progress({ step, state: 'done', ...(pagesOf ? { pages: pagesOf(value) } : {}) });
    return value;
  };
  progress({ step: 'facts', state: 'start' });
  progress({ step: 'read', state: 'start' });
  progress({ step: 'contact', state: 'start' });
  // Map facts only fill in the result's chips and the email's location line. Neither of the other two rejects.
  const [context, draft, pages] = await Promise.all([
    stage('facts', waitForContext(options.getContext, point, signal, deps.contextWaitMs)),
    stage('read', describe()),
    stage(
      'contact',
      loadPages([{ url: pilot.contactPage, searchReturned: false }], {
        resolve: deps.resolve,
        transport: deps.pageTransport,
        signal,
        campusHost: null,
        timeoutMs: deps.pageTimeoutMs,
      }),
      (loaded) => ({ opened: 1, loaded: loaded.length }),
    ),
  ]);
  signal.throwIfAborted();

  // A redirect off the partner's own site doesn't count as the partner publishing anything.
  const page = pages.find((loaded) => loaded.host === hostOf(pilot.contactPage));
  const email: PublishedContact | null =
    page && page.emails.includes(pilot.email) ? { value: pilot.email, sourceUrl: page.url } : null;
  if (page && !email) console.warn(`[pilot] ${pilot.id}: the contact page no longer prints the partner's inbox`);

  // The partner's own website is its official site: the page `email` is published on.
  const sources: SourceLink[] = page
    ? [{ title: (page.title ?? pilot.organization).slice(0, 160), url: page.url, note: email ? 'Lists the email address.' : null, official: true }]
    : [];
  const warnings: string[] = [];
  if (!page) {
    warnings.push(`The ${pilot.organization} website didn’t load just now, so we can’t show its email address. Check its website for the address before you send.`);
  } else if (!email) {
    warnings.push(`The ${pilot.organization} website no longer lists the email address this pilot uses, so the To line is empty. Check its website for the current address before you send.`);
  }
  if (lightLooksOn(draft, hasPhoto)) warnings.push(WARN_DAYTIME);

  const verified: VerifiedValues = { email: email?.value ?? null, phone: null, urls: sources.map((source) => source.url) };
  const scrub = (text: string | null) => (text ? scrubFreeText(text, verified, { allowPhotoMentions: hasPhoto }) : null);
  return {
    issue: scrubbedIssue(draft.issue, scrub),
    responsibility: {
      verdict: 'pilot',
      organization: pilot.organization,
      department: null,
      reason: `During this pilot, every report inside ${pilot.area} goes here. We didn’t look up which office maintains this exact spot.`,
      evidence: null,
      reportingUrl: null,
      email,
      phone: null,
    },
    sources,
    warnings,
    searchSuggestionsHtml: null,
    context,
    generatedAt: deps.now().toISOString(),
  };
}
