import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { htmlToPage, normalizeForMatch } from './html.js';
import {
  findEmails,
  findPhoneDigits,
  formatPhone,
  isAcceptableContactEmail,
  isOfficialHost,
  isRejectedMailbox,
  isRepairInbox,
  modelNamedHostAllowed,
  phoneDigits,
  sameOfficeDomain,
  trustedCampusHost,
} from './provenance.js';
import { namesOffice, type LoadedPage } from './verify.js';

describe('isOfficialHost', () => {
  it('counts government, university, military, and U.S. state/locality domains', () => {
    for (const host of [
      'www.collegeparkmd.gov',
      'roads.maryland.gov',
      'facilities.umd.edu',
      'www.army.mil',
      'mdot.state.md.us',
      'www.ci.springfield.il.us',
      'www.gov.uk',
      'www.toronto.gc.ca',
      'www.ox.ac.uk',
    ]) {
      assert.equal(isOfficialHost(host), true, host);
    }
  });

  it('does not count commercial or look-alike hosts', () => {
    for (const host of ['seeclickfix.com', 'gov.example.com', 'mygov.org', 'edu-news.com', 'springfield.il.us.example.com']) {
      assert.equal(isOfficialHost(host), false, host);
    }
  });
});

describe('modelNamedHostAllowed', () => {
  const rules = { searchHosts: new Set(['www.pepco.com']), campusHost: 'www.campus.example.org' };
  it('allows official hosts, hosts search returned, and the campus website', () => {
    assert.equal(modelNamedHostAllowed('dpw.city.gov', rules), true);
    assert.equal(modelNamedHostAllowed('pepco.com', rules), true);
    assert.equal(modelNamedHostAllowed('facilities.campus.example.org', rules), true);
  });
  it('drops other hosts', () => {
    assert.equal(modelNamedHostAllowed('random-blog.com', rules), false);
  });
});

describe('mailbox rules', () => {
  it('accepts shared repair and service inboxes', () => {
    for (const email of ['streetmaintenance@city.gov', 'dpw@county.gov', '311@city.gov', 'roads.service@state.md.us']) {
      assert.equal(isRepairInbox(email), true, email);
    }
  });

  it('rejects personal, press, media, HR, jobs, webmaster, web, admin, and no-reply addresses', () => {
    for (const email of [
      'john.smith@city.gov',
      'press@city.gov',
      'mediarelations@city.gov',
      'hr@city.gov',
      'jobs@city.gov',
      'careers@city.gov',
      'webmaster@city.gov',
      'web@city.gov',
      'admin@city.gov',
      'noreply@city.gov',
    ]) {
      assert.equal(isRejectedMailbox(email), true, email);
      assert.equal(isRepairInbox(email), false, email);
    }
  });

  it('treats an office host, its subdomains, and its parent as one office, but not sibling agencies', () => {
    assert.equal(sameOfficeDomain('dpw.city.gov', 'www.city.gov'), true);
    assert.equal(sameOfficeDomain('city.gov', 'dpw.city.gov'), true);
    assert.equal(sameOfficeDomain('mdot.state.md.us', 'www.mdot.state.md.us'), true);
    assert.equal(sameOfficeDomain('dmv.ny.gov', 'dot.ny.gov'), false);
    assert.equal(sameOfficeDomain('mde.state.md.us', 'mdot.state.md.us'), false);
    assert.equal(sameOfficeDomain('othercity.gov', 'city.gov'), false);
  });

  it('matches repair words per word of the address, not inside names', () => {
    assert.equal(isRepairInbox('brian.broadwell@city.gov'), false);
    assert.equal(isRepairInbox('roads.maint@city.gov'), true);
  });

  it('lets a model-named email through only as a repair/service or general office inbox', () => {
    for (const email of ['streetmaintenance@town.gov', 'info@town.gov', 'contact@town.gov', 'customerservice@town.gov']) {
      assert.equal(isAcceptableContactEmail(email), true, email);
    }
    for (const email of ['jsmith@town.gov', 'john.q.smith@town.gov', 'john.smith@town.gov', 'j.streeter@town.gov', 'press@town.gov']) {
      assert.equal(isAcceptableContactEmail(email), false, email);
    }
  });
});

describe('campus website trust', () => {
  it('trusts a campus site root on its own host only', () => {
    assert.equal(trustedCampusHost('https://www.umd.edu/'), 'www.umd.edu');
    assert.equal(trustedCampusHost('https://www.campus.example.org'), 'www.campus.example.org');
  });
  it('ignores shared platforms and deep links', () => {
    for (const url of [
      'https://www.facebook.com/somecollege',
      'https://www.facebook.com/',
      'https://sites.google.com/',
      'https://college.wixsite.com/',
      'https://linktr.ee/',
      'https://x.com/',
      'https://www.college.edu/about/',
      'not a url',
    ]) {
      assert.equal(trustedCampusHost(url), null, url);
    }
  });
});

describe('scanning hostile page text', () => {
  it('processes 2 MB pathological pages in linear time', () => {
    const letters = 'a'.repeat(2 * 1024 * 1024);
    const started = performance.now();
    findEmails(letters);
    findEmails(`${'a.'.repeat(1024 * 1024)}@`);
    findPhoneDigits('1 '.repeat(1024 * 1024));
    htmlToPage('<!--'.repeat(512 * 1024));
    htmlToPage('<a'.repeat(1024 * 1024));
    htmlToPage(`<script>${'<'.repeat(2 * 1024 * 1024)}`);
    htmlToPage('<head>'.repeat(340 * 1024));
    htmlToPage(letters);
    const elapsed = performance.now() - started;
    // About 0.5 s for all eight on a laptop and 1.5 s on a shared CI runner. A pattern that rescans the page from
    // every position takes minutes, so this limit catches that without failing on a slow machine.
    assert.ok(elapsed < 10_000, `took ${Math.round(elapsed)} ms`);
  });

  it('still reads text and titles and skips comments and scripts', () => {
    const page = htmlToPage(
      '<!DOCTYPE html><html><head><title>Roads &amp; Streets</title></head><body><!-- hidden --><p>Call 311</p>' +
        '<SCRIPT>var a = "x@y.gov"</SCRIPT><div>a < b</div></body></html>',
    );
    assert.equal(page.title, 'Roads & Streets');
    assert.equal(page.text, 'Call 311\na < b');
  });

  it('reads a page whose <head> is never closed, as a browser does', () => {
    // The Maryland Manual's shape on Dec 22, 2026: no </head> and no <body>. This read as an empty page.
    const page = htmlToPage(
      '<html>\n<head><title>Prince George&#39;s County</title>\n<script src="/mmheader.js"></script>\n' +
        '<h1>PRINCE GEORGE&#39;S COUNTY</h1>\nDirector (301) 883-5600<br>',
    );
    assert.equal(page.title, "Prince George's County");
    assert.match(page.text, /PRINCE GEORGE'S COUNTY\nDirector \(301\) 883-5600$/);
    assert.doesNotMatch(page.text, /mmheader/);
    // Nor does a </header> later on count as its end.
    const withHeader = htmlToPage('<head><title>Roads</title><h1>Call 311</h1><header>Menu</header><p>Report a pothole</p>');
    assert.equal(withHeader.text, 'Roads\nCall 311\nMenu\nReport a pothole');
  });

  it('drops markup that a site puts inside its title', () => {
    // The shape of roads.maryland.gov's titles on Nov 20, 2026.
    const meta = '<meta property="og:url" content="https://roads.example.gov/pages/index.aspx?pageid=519">';
    const page = htmlToPage(`<title>\n\t<span>Customer Service&nbsp;-&nbsp;MDOT SHA</span>\n\t<span>${meta}</span>\n</title>`);
    assert.equal(page.title, 'Customer Service - MDOT SHA');
    // Past the 1,000-character cap, the cut-off tag is dropped too.
    const cut = htmlToPage(`<title>Customer Service<span>${meta.repeat(20)}</span></title>`);
    assert.equal(cut.title, 'Customer Service');
  });
});

describe('matching helpers', () => {
  it('normalizes whitespace, nbsp, soft hyphens, curly quotes, dashes, and case', () => {
    assert.equal(
      normalizeForMatch('The\u00a0County\u2019s  Depart\u00admen\u00adt maintains \u201cRoute\u00a01\u201d \u2014 not\nthe CITY'),
      normalizeForMatch("the county's department maintains \"route 1\" - not the city"),
    );
  });

  it('accepts a page as naming an office only when it names that office, not just its words', () => {
    const pageOf = (html: string): LoadedPage => {
      const { title, text, linkedContacts } = htmlToPage(html);
      return {
        requestedUrl: 'https://msa.maryland.gov/pge.html',
        url: 'https://msa.maryland.gov/pge.html',
        title,
        text,
        linkedContacts,
        searchReturned: false,
        searchTitle: null,
        official: true,
        host: 'msa.maryland.gov',
        normalizedText: normalizeForMatch(text),
        emails: [],
        phones: new Set(),
      };
    };
    // The jurisdiction is only in the title and the office far below it, with "&" for "and", as on the Maryland Manual.
    const manual = pageOf(
      '<html><head><title>Prince George&#39;s County, Maryland - Government</title>\n<h2>EXECUTIVE BRANCH</h2>' +
        '<p>DEPARTMENT OF PARKS &amp; RECREATION</p><p>DEPARTMENT OF PUBLIC WORKS &amp; TRANSPORTATION<br>' +
        'Director (301) 883-5600</p><ul>OFFICE OF HIGHWAY MAINTENANCE</ul>',
    );
    const names = (organization: string, department: string | null = null, page = manual) =>
      namesOffice({ organization, department }, page);
    for (const name of [
      "Prince George's County Department of Public Works and Transportation",
      'Prince Georges County Dept. of Public Works & Transportation (DPW&T)',
      "Prince George\u2019s County Office of Highway Maintenance",
    ]) {
      assert.equal(names(name), true, name);
    }
    // When the organization already names an office, only it is checked, as for any report's division.
    assert.equal(names("Prince George's County Department of Public Works and Transportation", 'Office of Highway Maintenance'), true);
    // A whole government with a department: the page must name that department of it, not just the county.
    assert.equal(names("Prince George's County", 'Department of Public Works & Transportation'), true);
    assert.equal(names("Prince George's County", 'Department of Transportation'), false);
    for (const name of [
      'Montgomery County Department of Public Works and Transportation', // another county
      "Prince George's County Department of Transportation", // every word is there, but not as this office's name
      "Prince George's County Department of Parks and Transportation",
      'Department of Public Works and Transportation', // whose?
      "Prince George's County DPW&T", // abbreviation only
    ]) {
      assert.equal(names(name), false, name);
    }
    // Without a two-word office part, the whole name must appear as one run.
    const sha = pageOf('<title>Maryland roads</title><p>The State Highway Administration maintains numbered routes.</p>');
    assert.equal(names('State Highway Administration', null, sha), true);
    assert.equal(names('Maryland State Highway Administration', null, sha), false);
  });

  it('compares phone numbers by digits and shows them rebuilt from digits', () => {
    assert.equal(phoneDigits('+1 (301) 555-0100'), phoneDigits('301.555.0100'));
    assert.equal(formatPhone('+1 301.555.0100'), '(301) 555-0100');
    assert.equal(formatPhone('311'), '311');
  });
});
