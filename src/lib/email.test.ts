import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Investigation, LocationContext, Place } from '../../shared/types';
import { buildEmlFile, buildGmailAppUrl, buildGmailWebUrl, buildMailto, createEmailDraft, detectMailPlatform } from './email';

function makeReport(
  overrides: Partial<Investigation['responsibility']> = {},
  context: LocationContext | null = null,
  issue: Partial<Investigation['issue']> = {},
): Investigation {
  return {
    issue: {
      kind: 'pothole',
      title: 'Pothole in the eastbound lane',
      summary: 'A pothole about 40 cm wide sits in the right wheel path.',
      spot: null,
      observations: [],
      ...issue,
    },
    responsibility: {
      verdict: 'confirmed',
      organization: "Prince George's County",
      department: 'Department of Public Works and Transportation',
      reason: 'The county maintains this road.',
      evidence: { url: 'https://www.princegeorgescountymd.gov/roads', quote: 'County roads' },
      reportingUrl: null,
      email: { value: 'roads@co.pg.md.us', sourceUrl: 'https://www.princegeorgescountymd.gov/roads' },
      phone: null,
      ...overrides,
    },
    sources: [],
    warnings: [],
    searchSuggestionsHtml: null,
    context,
    generatedAt: '2026-11-07T20:00:00.000Z',
  };
}

const campusPlace: Place = {
  latitude: 38.98972,
  longitude: -76.93776,
  label: '4306, Campus Drive, College Park, Maryland, 20742, United States',
  address: {
    houseNumber: '4306',
    road: 'Campus Drive',
    locality: 'College Park',
    county: "Prince George's County",
    state: 'Maryland',
    postcode: '20742',
    country: 'United States',
    countryCode: 'us',
  },
};

const coordinatePattern = /\d{1,3}\.\d{3,}/;

describe('createEmailDraft', () => {
  test('puts the facts first, then the description, the photo line, and the ask', () => {
    const report = makeReport({}, null, { spot: 'next to pole 4521-B.' });
    const draft = createEmailDraft({ report, place: campusPlace, details: '', hasPhoto: true });
    assert.equal(draft.to, 'roads@co.pg.md.us');
    assert.equal(draft.subject, 'Repair request: Pothole in the eastbound lane near 4306 Campus Drive, College Park');
    assert.equal(
      draft.body,
      [
        'Hello Department of Public Works and Transportation,',
        '',
        "I'd like to report a problem that needs repair.",
        '',
        'What: Pothole in the eastbound lane',
        'Where: 4306 Campus Drive, College Park',
        'Exact spot: Next to pole 4521-B',
        'Map: https://www.google.com/maps/search/?api=1&query=38.98972%2C-76.93776',
        '',
        'A pothole about 40 cm wide sits in the right wheel path.',
        '',
        "I've attached a photo.",
        '',
        'Could you please arrange a repair, or let me know who I should contact instead?',
        '',
        'Thank you,',
      ].join('\n'),
    );
  });

  test('coordinates appear only in the map link, even when the label or the spot carries them', () => {
    const place: Place = { latitude: 38.989723456, longitude: -76.93776, label: '38.98972, -76.93776', address: null };
    const report = makeReport({}, null, { spot: 'By the bus stop (38.98972, -76.93776)' });
    const draft = createEmailDraft({ report, place, details: '', hasPhoto: true });
    assert.equal(draft.subject, 'Repair request: Pothole in the eastbound lane');
    assert.deepEqual(
      draft.body.split('\n').filter((line) => coordinatePattern.test(line)),
      ['Map: https://www.google.com/maps/search/?api=1&query=38.989723%2C-76.93776'],
    );
    assert.match(draft.body, /\nWhere: By the bus stop\n/);
  });

  test('keeps the street from a label that mixes in coordinates', () => {
    const place: Place = { latitude: 1, longitude: 2, label: 'Baltimore Avenue (38.9897, -76.9378)', address: null };
    const draft = createEmailDraft({ report: makeReport(), place, details: '', hasPhoto: true });
    assert.equal(draft.subject, 'Repair request: Pothole in the eastbound lane near Baltimore Avenue');
    assert.doesNotMatch(draft.body, coordinatePattern);
  });

  test('missing address parts do not become invented names', () => {
    const place: Place = {
      latitude: 1,
      longitude: 2,
      label: 'Somewhere',
      address: { houseNumber: '12', road: null, locality: null, county: null, state: 'Maryland', postcode: null, country: null, countryCode: 'us' },
    };
    const report = makeReport({ verdict: 'unidentified', organization: null, department: null, evidence: null, email: null });
    const draft = createEmailDraft({ report, place, details: '', hasPhoto: true });
    assert.equal(draft.to, '');
    assert.match(draft.body, /^Hello,\n/);
    assert.doesNotMatch(draft.body, /City of|Public Works|undefined|null/);
    // The house number alone isn't an address; Maryland alone isn't a location line.
    assert.doesNotMatch(draft.body, /\b12\b/);
    assert.equal(draft.subject, 'Repair request: Pothole in the eastbound lane near Somewhere');
  });

  test('To stays empty without a verified email', () => {
    const draft = createEmailDraft({ report: makeReport({ email: null }), place: campusPlace, details: '', hasPhoto: true });
    assert.equal(draft.to, '');
  });

  test('a malformed published address is not used as a recipient', () => {
    const email = { value: 'roads@city.gov\r\nBcc: x@evil.invalid', sourceUrl: 'https://city.gov' };
    const draft = createEmailDraft({ report: makeReport({ email }), place: campusPlace, details: '', hasPhoto: true });
    assert.equal(draft.to, '');
  });

  test('greets the organization when no department is known', () => {
    const report = makeReport({ verdict: 'best_match', department: null, organization: 'City of College Park' });
    const draft = createEmailDraft({ report, place: campusPlace, details: '', hasPhoto: true });
    assert.match(draft.body, /^Hello City of College Park,\n/);
  });

  test('leaves out research internals', () => {
    const draft = createEmailDraft({ report: makeReport(), place: campusPlace, details: 'Near the stop sign', hasPhoto: true });
    assert.doesNotMatch(`${draft.subject}\n${draft.body}`, /map facts|gemini|confirmed|best match|unidentified|verdict/i);
  });

  test('falls back to campus from map facts when the address has no road', () => {
    const context: LocationContext = {
      road: null,
      campus: { name: 'University of Maryland', operator: null, website: null },
      streetLights: [],
      area: null,
      partial: false,
    };
    const place: Place = { latitude: 1, longitude: 2, label: 'x', address: { ...campusPlace.address!, houseNumber: null, road: null } };
    const draft = createEmailDraft({ report: makeReport({}, context), place, details: '', hasPhoto: true });
    assert.equal(draft.subject, 'Repair request: Pothole in the eastbound lane near University of Maryland, College Park');
  });

  test('the municipality from map facts appears without a type word', () => {
    const context: LocationContext = {
      road: null,
      campus: null,
      streetLights: [],
      area: {
        municipality: 'University Park',
        municipalityKind: 'town',
        incorporation: 'incorporated',
        county: "Prince George's County",
        state: 'Maryland',
        country: 'United States',
        countryCode: 'us',
      },
      partial: false,
    };
    const place: Place = { latitude: 1, longitude: 2, label: 'x', address: { ...campusPlace.address!, houseNumber: '7', road: 'Pineway', locality: null } };
    const report = makeReport({ verdict: 'unidentified', organization: null, department: null, evidence: null, email: null }, context);
    const draft = createEmailDraft({ report, place, details: '', hasPhoto: true });
    assert.equal(draft.subject, 'Repair request: Pothole in the eastbound lane near 7 Pineway, University Park');
    assert.doesNotMatch(`${draft.subject}\n${draft.body}`, /\b(City|Town|Village|Borough|Township) of\b/);
  });

  test("describes the problem and the spot from Gemini's reading, not by pasting the note", () => {
    const details = 'HOA: Maple Ridge HOA\nPole number: 4521-B\nits been like this 2 weeks!!';
    const report = makeReport({}, null, {
      summary: 'A pothole about 40 cm wide sits in the right wheel path. It has been there for two weeks.',
      spot: 'next to pole 4521-B.',
    });
    const draft = createEmailDraft({ report, place: campusPlace, details, hasPhoto: true });
    assert.match(draft.body, /\nExact spot: Next to pole 4521-B\n/);
    assert.match(draft.body, /\n\nA pothole about 40 cm wide sits in the right wheel path\. It has been there for two weeks\.\n\n/);
    assert.doesNotMatch(draft.body, /HOA|Maple Ridge|Pole number|its been/);
  });

  test('a report without a photo never mentions a photo or attachment', () => {
    const draft = createEmailDraft({ report: makeReport(), place: campusPlace, details: 'Deep pothole in the right lane', hasPhoto: false });
    assert.doesNotMatch(`${draft.subject}\n${draft.body}`, /photo|picture|image|attach/i);
    assert.match(draft.body, /A pothole about 40 cm wide/);
    assert.match(draft.body, /Thank you,$/);
  });

  test("without a photo, the note stands in only when Gemini's description was removed", () => {
    const report = makeReport({}, null, { summary: null });
    const noPhoto = createEmailDraft({ report, place: campusPlace, details: '  Deep pothole in the right lane  ', hasPhoto: false });
    assert.match(noPhoto.body, /\nMap: [^\n]+\n\nDeep pothole in the right lane\n\nCould you please/);
    const withPhoto = createEmailDraft({ report, place: campusPlace, details: 'Deep pothole in the right lane', hasPhoto: true });
    assert.doesNotMatch(withPhoto.body, /Deep pothole in the right lane/);
  });
});

describe('buildMailto', () => {
  test('percent-encodes subject and body with CRLF line breaks', () => {
    const url = buildMailto({ to: 'roads@city.gov', subject: 'Pothole & sign near 1st Ave', body: 'Hello,\n\nThanks?' });
    assert.equal(url, 'mailto:roads@city.gov?subject=Pothole%20%26%20sign%20near%201st%20Ave&body=Hello%2C%0D%0A%0D%0AThanks%3F');
  });

  test('works with an empty recipient', () => {
    assert.match(buildMailto({ to: '', subject: 'S', body: 'B' }), /^mailto:\?subject=S&body=B$/);
  });
});

describe('Gmail compose links', () => {
  const draft = { to: 'roads@city.gov', subject: 'Pothole & sign near 1st Ave', body: 'Hello,\n\nThanks?' };

  test('the web link fills To, subject, and message', () => {
    const url = new URL(buildGmailWebUrl(draft));
    assert.equal(`${url.origin}${url.pathname}`, 'https://mail.google.com/mail/');
    assert.equal(url.searchParams.get('view'), 'cm');
    assert.equal(url.searchParams.get('to'), 'roads@city.gov');
    assert.equal(url.searchParams.get('su'), 'Pothole & sign near 1st Ave');
    assert.equal(url.searchParams.get('body'), 'Hello,\n\nThanks?');
  });

  test('the web link leaves To out without a recipient', () => {
    assert.equal(new URL(buildGmailWebUrl({ ...draft, to: '' })).searchParams.has('to'), false);
  });

  test("the app link uses the Gmail app's compose scheme", () => {
    assert.equal(
      buildGmailAppUrl(draft),
      'googlegmail:///co?to=roads@city.gov&subject=Pothole%20%26%20sign%20near%201st%20Ave&body=Hello%2C%0A%0AThanks%3F',
    );
  });
});

describe('detectMailPlatform', () => {
  const IPHONE =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
  // iPadOS Safari asks for desktop sites by default, so it reports a Mac.
  const IPAD_OR_MAC =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15';
  const ANDROID =
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36';
  const WINDOWS =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';

  test('tells iPhones and iPads, Android, and computers apart', () => {
    assert.equal(detectMailPlatform(IPHONE, 5), 'ios');
    assert.equal(detectMailPlatform(IPAD_OR_MAC, 5), 'ios');
    assert.equal(detectMailPlatform(IPAD_OR_MAC, 0), 'desktop');
    assert.equal(detectMailPlatform(ANDROID, 5), 'android');
    assert.equal(detectMailPlatform(WINDOWS, 0), 'desktop');
  });
});

describe('buildEmlFile', () => {
  test('builds a MIME draft whose attachment round-trips', async () => {
    const photoBytes = new Uint8Array(5000).map((_, i) => (i * 37) % 256);
    const draft = { to: 'roads@city.gov', subject: 'Pothole near Café Street', body: 'Hello,\n\nLine two\nThank you,' };
    const file = await buildEmlFile(draft, { blob: new Blob([photoBytes], { type: 'image/jpeg' }), fileName: 'fixplease-20261107-1532.jpg' });

    assert.equal(file.name, 'fixplease-report.eml');
    assert.equal(file.type, 'message/rfc822');
    const text = await file.text();
    assert.doesNotMatch(text.replace(/\r\n/g, ''), /[\r\n]/, 'every line ends in CRLF');

    const [head, ...rest] = text.split('\r\n\r\n');
    assert.match(head, /^To: roads@city\.gov$/m);
    assert.match(head, /^X-Unsent: 1$/m);
    assert.match(head, /^MIME-Version: 1\.0$/m);
    const subject = /^Subject: (=\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=)$/m.exec(head);
    assert.ok(subject, 'non-ASCII subject is RFC 2047 encoded');
    assert.equal(Buffer.from(subject[2], 'base64').toString('utf8'), 'Pothole near Café Street');
    const boundary = /boundary="([^"]+)"/.exec(head)?.[1];
    assert.ok(boundary);
    const body = rest.join('\r\n\r\n');
    assert.ok(body.trimEnd().endsWith(`--${boundary}--`));

    const parts = body.split(`--${boundary}`).slice(1, -1);
    assert.equal(parts.length, 2);
    const [textPart, imagePart] = parts.map((part) => {
      const [partHead, partBody] = part.replace(/^\r\n/, '').split('\r\n\r\n');
      return { head: partHead, lines: partBody.trim().split('\r\n') };
    });
    assert.match(textPart.head, /text\/plain; charset=UTF-8/);
    assert.equal(Buffer.from(textPart.lines.join(''), 'base64').toString('utf8'), 'Hello,\r\n\r\nLine two\r\nThank you,');
    assert.match(imagePart.head, /Content-Type: image\/jpeg; name="fixplease-20261107-1532\.jpg"/);
    assert.match(imagePart.head, /Content-Disposition: attachment; filename="fixplease-20261107-1532\.jpg"/);
    assert.ok(imagePart.lines.every((line) => line.length <= 76));
    assert.deepEqual(new Uint8Array(Buffer.from(imagePart.lines.join(''), 'base64')), photoBytes);
  });

  test('leaves out To when there is no recipient and keeps ASCII subjects plain', async () => {
    const file = await buildEmlFile({ to: '', subject: 'Pothole', body: 'Hi' }, { blob: new Blob([new Uint8Array([1, 2, 3])]), fileName: 'p.jpg' });
    const head = (await file.text()).split('\r\n\r\n')[0];
    assert.doesNotMatch(head, /^To:/m);
    assert.match(head, /^Subject: Pothole$/m);
  });

  test('splits long non-ASCII subjects into short encoded words', async () => {
    const subject = 'Bache en el carril en dirección este cerca de la Avenida Ñandú número 4306';
    const file = await buildEmlFile({ to: '', subject, body: 'Hi' }, { blob: new Blob([]), fileName: 'p.jpg' });
    const head = (await file.text()).split('\r\n\r\n')[0];
    const words = [...head.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)];
    assert.ok(words.length > 1);
    assert.ok(words.every((word) => word[0].length <= 75));
    assert.equal(words.map((word) => Buffer.from(word[1], 'base64').toString('utf8')).join(''), subject);
  });

  test('without a photo it is a single text/plain part', async () => {
    const draft = { to: 'roads@city.gov', subject: 'Pothole near Café Street', body: 'Hello,\n\nLine two\nThank you,' };
    const file = await buildEmlFile(draft, null);
    assert.equal(file.name, 'fixplease-report.eml');
    assert.equal(file.type, 'message/rfc822');
    const text = await file.text();
    assert.doesNotMatch(text.replace(/\r\n/g, ''), /[\r\n]/, 'every line ends in CRLF');
    assert.doesNotMatch(text, /multipart|boundary|Content-Disposition|attachment|image\//i);

    const [head, body] = text.split('\r\n\r\n');
    assert.match(head, /^To: roads@city\.gov$/m);
    assert.match(head, /^X-Unsent: 1$/m);
    assert.match(head, /^MIME-Version: 1\.0$/m);
    assert.match(head, /^Subject: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/m);
    assert.match(head, /^Content-Type: text\/plain; charset=UTF-8$/m);
    assert.match(head, /^Content-Transfer-Encoding: base64$/m);
    const lines = body.trim().split('\r\n');
    assert.ok(lines.every((line) => line.length <= 76));
    assert.equal(Buffer.from(lines.join(''), 'base64').toString('utf8'), 'Hello,\r\n\r\nLine two\r\nThank you,');
  });
});
