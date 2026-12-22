import type { PublishedContact } from '../../shared/types.js';
import { fetchPage, PageLoadError, type FetchedPage, type PageTransport, type Resolver } from './fetch-page.js';
import { normalizeForMatch } from './html.js';
import {
  emailDomain,
  findEmails,
  findPhoneDigits,
  formatPhone,
  hostOf,
  isAcceptableContactEmail,
  isOfficialPageHost,
  isRepairInbox,
  phoneDigits,
  sameOfficeDomain,
} from './provenance.js';

/** A page the server loaded during this report. */
export interface LoadedPage extends FetchedPage {
  /** Google Search returned this link (directly or through its redirector). */
  searchReturned: boolean;
  /** Title Google gave the link, used when the page has no `<title>`. */
  searchTitle: string | null;
  /** Public-sector domain or the campus's own website. */
  official: boolean;
  host: string;
  normalizedText: string;
  emails: string[];
  phones: Set<string>;
}

export interface LoadOptions {
  resolve: Resolver;
  transport: PageTransport;
  signal: AbortSignal;
  campusHost: string | null;
  timeoutMs?: number;
  /**
   * Filled with every requested URL (by `urlKey`) whose site turned the server away with HTTP 401, 403, or 429,
   * mapped to the host that answered, so the report can say so.
   */
  refused?: Map<string, string>;
  /** Checked before every request, redirects included: a host it rejects is never contacted. */
  allowHost?: (host: string) => boolean;
}

export interface PageRequest {
  url: string;
  searchReturned: boolean;
  searchTitle?: string | null;
}

/** URL identity for matching a cited link to a loaded page: no fragment, no trailing slash. */
export function urlKey(url: string): string | null {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    return parsed.href.replace(/\/$/, '');
  } catch {
    return null;
  }
}

/** Loads pages in parallel. Pages that fail any safety or loading check are simply absent from the result. */
export async function loadPages(requests: PageRequest[], options: LoadOptions): Promise<LoadedPage[]> {
  const settled = await Promise.allSettled(
    requests.map(async (request): Promise<LoadedPage> => {
      const page = await fetchPage(request.url, {
        resolve: options.resolve,
        transport: options.transport,
        signal: options.signal,
        timeoutMs: options.timeoutMs,
        allowHost: options.allowHost,
      });
      const host = hostOf(page.url) ?? '';
      const contactText = `${page.text}\n${page.linkedContacts.join('\n')}`;
      return {
        ...page,
        searchReturned: request.searchReturned,
        searchTitle: request.searchTitle ?? null,
        official: isOfficialPageHost(host, options.campusHost),
        host,
        normalizedText: normalizeForMatch(page.text),
        emails: findEmails(contactText),
        phones: findPhoneDigits(contactText),
      };
    }),
  );
  settled.forEach((result, index) => {
    const answer = result.status === 'rejected' && result.reason instanceof PageLoadError ? result.reason.answer : null;
    if (answer && REFUSED_STATUSES[answer.status] === true) {
      options.refused?.set(urlKey(requests[index].url) ?? requests[index].url, answer.host);
    }
  });
  return settled.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
}

/** Answers that mean the site turned the server away, not that the page is missing or broken. */
const REFUSED_STATUSES: Record<number, true> = { 401: true, 403: true, 429: true };

export function findPage(pages: LoadedPage[], url: string | null): LoadedPage | undefined {
  const key = url ? urlKey(url) : null;
  if (!key) return undefined;
  return pages.find((page) => urlKey(page.requestedUrl) === key || urlKey(page.url) === key);
}

const MIN_QUOTE_WORDS = 5;

/** The quote with wrapping quotation marks removed, as it should appear on the page. */
export function cleanQuote(quote: string): string {
  return quote.trim().replace(/^["'\u201c\u201d\u2018\u2019\u00ab\u00bb\s]+|["'\u201c\u201d\u2018\u2019\u00ab\u00bb\s]+$/g, '');
}

/** Word for word after folding whitespace, nbsp, soft hyphens, curly quotes, dashes, and case. */
export function quoteOnPage(quote: string, page: LoadedPage): boolean {
  const needle = normalizeForMatch(cleanQuote(quote));
  if (needle.split(' ').length < MIN_QUOTE_WORDS) return false;
  return page.normalizedText.includes(needle);
}

/** Small words that don't tell one office from another. */
const NAME_STOP_WORDS: Record<string, true> = Object.fromEntries(
  ['a', 'an', 'and', 'at', 'for', 'in', 'of', 'on', 'the', 'to'].map((word) => [word, true]),
);
/** Where the office part of a name starts: "Prince George's County | Department of Public Works and Transportation". */
const OFFICE_WORDS: Record<string, true> = Object.fromEntries(
  ['department', 'office', 'division', 'bureau', 'administration', 'agency', 'authority', 'commission', 'board', 'directorate', 'ministry'].map(
    (word) => [word, true],
  ),
);

/** Words of already-normalized text for name matching: possessives folded (George's = Georges), "&" and small words dropped. */
function nameWords(normalized: string): string[] {
  return normalized
    .replace(/'/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '' && NAME_STOP_WORDS[word] !== true)
    .map((word) => (word === 'dept' ? 'department' : word));
}

const wordsOfName = (name: string) => nameWords(normalizeForMatch(name.replace(/\([^()]{0,200}\)/g, ' ')));

/**
 * True when a loaded page names this office. The name's office part, from its first office word ("Department",
 * "Office", ...) to the end, must appear on the page as one run of words, and its jurisdiction (the words before)
 * anywhere on the page, title included. Case, punctuation, "&" for "and", possessives, small words like "of", and a
 * parenthetical abbreviation are ignored. So the Maryland Manual's "PRINCE GEORGE'S COUNTY, MARYLAND ... DEPARTMENT OF
 * PUBLIC WORKS & TRANSPORTATION" names "Prince George's County Department of Public Works and Transportation (DPW&T)".
 * A name that doesn't say whose office it is ("Department of Public Works") names nothing; a name without a
 * two-word office part ("State Highway Administration", "Facilities Management") must appear whole. When the
 * organization is a whole government ("Prince George's County") and a department is given, the two are checked as
 * one name, so the department is the office part: plenty of pages mention a county without naming any of its offices.
 */
export function namesOffice(office: { organization: string; department: string | null }, page: LoadedPage): boolean {
  const organization = wordsOfName(office.organization);
  const department = office.department ? wordsOfName(office.department) : [];
  const words =
    department.length && !organization.some((word) => OFFICE_WORDS[word] === true) ? [...organization, ...department] : organization;
  const start = words.findIndex((word) => OFFICE_WORDS[word] === true);
  if (words.length < 2 || start === 0) return false;
  const run = start > 0 && words.length - start >= 2 ? words.slice(start) : words;
  const pageWords = nameWords(`${page.title ? normalizeForMatch(page.title) : ''} ${page.normalizedText}`);
  const present = new Set(pageWords);
  return words.every((word) => present.has(word)) && ` ${pageWords.join(' ')} `.includes(` ${run.join(' ')} `);
}

/** Pages to check in order: the one the model cited first, then every other page, without repeats. */
function preferring(page: LoadedPage | undefined, pages: LoadedPage[]): LoadedPage[] {
  return page ? [page, ...pages.filter((other) => other !== page)] : pages;
}

/**
 * Keeps an email only if it is printed on a loaded official page and is a repair/service inbox or a general office
 * inbox (`info@`), never a person's or a press, HR, or web mailbox.
 */
export function verifyEmail(value: string | null, cited: LoadedPage | undefined, pages: LoadedPage[]): PublishedContact | null {
  const email = value ? findEmails(value)[0] : undefined;
  if (!email || !isAcceptableContactEmail(email)) return null;
  const page = preferring(cited, pages).find((candidate) => candidate.official && candidate.emails.includes(email));
  return page ? { value: email, sourceUrl: page.url } : null;
}

/** Keeps a phone number only if the same digits are printed on a loaded official page. The value shown is rebuilt from digits. */
export function verifyPhone(value: string | null, cited: LoadedPage | undefined, pages: LoadedPage[]): PublishedContact | null {
  if (!value) return null;
  // Take the first number in the text, so "(301) 555-0100, ask for Bob, ext 2" yields only the number.
  const number = value.match(/\+?\d[\d\s().\-\u2010-\u2013]{5,18}\d/)?.[0] ?? value.match(/\b[2-9]11\b/)?.[0];
  if (!number) return null;
  const digits = phoneDigits(number);
  if (digits.length !== 3 && (digits.length < 7 || digits.length > 15)) return null;
  const page = preferring(cited, pages).find((candidate) => candidate.official && candidate.phones.has(digits));
  return page ? { value: formatPhone(number), sourceUrl: page.url } : null;
}

/** First repair or service inbox printed on a loaded official page whose domain is the office's own host (or its parent/subdomain). */
export function findRepairInbox(pages: LoadedPage[], officeHosts: string[]): PublishedContact | null {
  if (officeHosts.length === 0) return null;
  for (const page of pages) {
    if (!page.official) continue;
    const email = page.emails.find(
      (candidate) => isRepairInbox(candidate) && officeHosts.some((host) => sameOfficeDomain(emailDomain(candidate), host)),
    );
    if (email) return { value: email, sourceUrl: page.url };
  }
  return null;
}
