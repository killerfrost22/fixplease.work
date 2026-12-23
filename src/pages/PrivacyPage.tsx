import { ArrowRight, ArrowUpRight, Siren } from 'lucide-react';
import type { ReactNode } from 'react';
import { PILOT } from '../lib/pilot';
import { Link } from '../router';

function Ext({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
      <ArrowUpRight size={14} aria-hidden="true" className="ext-icon" />
      <span className="visually-hidden"> (opens in a new tab)</span>
    </a>
  );
}

const FLOWS: { who: string; what: string; detail: ReactNode }[] = [
  PILOT
    ? {
        who: 'Google Gemini',
        what: 'Your note, and your resized photo if you added one. On this pilot, the pin and its map facts aren’t sent to Gemini.',
        detail: (
          <>
            Only when you press “Write the email”, and without Google Search. We send requests with{' '}
            <code>store: false</code>. Google’s handling of them is set out in its{' '}
            <Ext href="https://ai.google.dev/gemini-api/terms">Gemini API terms</Ext>.
          </>
        ),
      }
    : {
        who: 'Google Gemini',
        what: 'The pin you confirmed and its address, the map facts for it, your note, and your resized photo if you added one.',
        detail: (
          <>
            Only when you press “Find who fixes it”. We send requests with <code>store: false</code>, but Google keeps
            search-grounded requests for up to 30 days under its{' '}
            <Ext href="https://ai.google.dev/gemini-api/terms">Gemini API terms</Ext>.
          </>
        ),
      },
  {
    who: 'OpenStreetMap',
    what: 'Map tiles, address searches, and the pin’s location.',
    detail: (
      <>
        Your browser loads map tiles straight from OpenStreetMap, so it sees your IP address and the area you look at.
        Address search, the address for your pin, and map facts go through our server to Nominatim and Overpass. See
        the <Ext href="https://osmfoundation.org/wiki/Privacy_Policy">OSM Foundation privacy policy</Ext>.
      </>
    ),
  },
  {
    who: 'U.S. Census Bureau',
    what: 'The pin’s coordinates, and the address you type if OpenStreetMap’s search isn’t answering.',
    detail:
      'Our server asks the Census geocoder whether the pin is inside city limits and which county it’s in, and the Census TIGERweb map service for the nearest road and any college campus at the pin. When OpenStreetMap’s address search is down, the address you type goes to the Census geocoder instead.',
  },
  {
    who: 'komoot (Photon)',
    what: 'What you search for, only while OpenStreetMap’s search is down and the Census can’t match it.',
    detail: (
      <>
        A place name like “McKeldin Library” isn’t a street address, so the Census geocoder can’t find it. Then the
        search goes through our server to Photon, komoot’s search for OpenStreetMap data. See{' '}
        <Ext href="https://www.komoot.com/privacy">komoot’s privacy policy</Ext>.
      </>
    ),
  },
  {
    who: 'Fix Please',
    what: 'Nothing from your report is stored.',
    detail:
      'No accounts, no database, no analytics, no cookies. Our server passes your report along and keeps nothing. To stop abuse, it counts requests per IP address in memory for up to 15 minutes. Our hosting (Render, with Cloudflare in front) may log each request’s time, your IP address, and the part of the site it asked for, like “POST /api/locations/search”. What you search for, your pin, and your note travel inside the request, never in that address.',
  },
];

export function PrivacyPage() {
  return (
    <div className="page privacy">
      <header className="page-hero on-dark">
        <div className="page-hero-inner">
          <p className="kicker">Privacy and transparency</p>
          <h1 className="display page-title" tabIndex={-1} data-route-heading>
            What we share, and with whom.
          </h1>
          <p className="page-lede">
            Fix Please has no accounts and keeps nothing. Your report lives in this page and is gone when you close it.
            Here is everything that leaves your device.
          </p>
        </div>
      </header>

      <div className="page-body">
        <section className="page-section" aria-labelledby="flows-title">
          <div className="section-head">
            <p className="kicker">Where your data goes</p>
            <h2 id="flows-title" className="display section-title">
              Five places, and why
            </h2>
          </div>
          <ul role="list" className="flows">
            {FLOWS.map((flow) => (
              <li key={flow.who} className="flow-row">
                <h3 className="flow-who">{flow.who}</h3>
                <div className="flow-what">
                  <p className="flow-sent">{flow.what}</p>
                  <p>{flow.detail}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className="page-section" aria-labelledby="device-title">
          <div className="section-head">
            <p className="kicker">On your device</p>
            <h2 id="device-title" className="display section-title">
              What never leaves your phone
            </h2>
          </div>
          <ol className="rules" role="list">
            <li className="rule">
              <h3>Your photo’s hidden data</h3>
              <p>
                A photo is optional. If you add one, it’s resized and re-encoded on your device before upload. That
                removes its metadata: camera, time, and GPS. Without a photo, no image leaves your device at all.
              </p>
            </li>
            <li className="rule">
              <h3>Your photo’s GPS</h3>
              <p>
                If the photo has a location, we read it on your device only to suggest the pin. You confirm the spot, and
                only that pin is sent.
              </p>
            </li>
            <li className="rule">
              <h3>The bot check</h3>
              <p>
                A quiet proof of work (ALTCHA) runs in your browser for a moment. No puzzles, no tracking, no third
                party.
              </p>
            </li>
            <li className="rule">
              <h3>The email</h3>
              <p>
                You send it, from your own account. It includes a Google Maps link to the pin you confirmed, so the office
                can find the spot. Fix Please never sends anything for you.
              </p>
            </li>
            <li className="rule">
              <h3>The site itself</h3>
              <p>
                Your browser keeps a copy of this site’s page, code, and fonts so it opens faster, even offline. Nothing
                from your report is kept: no photo, pin, note, or answer. Clearing this site’s data in your browser
                removes the copy.
              </p>
            </li>
          </ol>
        </section>

        <section className="page-section emergency-panel" aria-labelledby="emergency-title">
          <Siren size={36} aria-hidden="true" />
          <div>
            <h2 id="emergency-title" className="display section-title">
              Not for emergencies
            </h2>
            <p>
              Fix Please is for routine repairs. If someone is hurt, wires are down, or there’s a gas smell or flooding,
              call your local emergency number.
            </p>
          </div>
        </section>

        <section className="page-cta" aria-labelledby="privacy-cta">
          <h2 id="privacy-cta" className="display section-title">
            Ready when you are.
          </h2>
          <Link to="/" className="btn btn--primary btn--lg">
            Report a problem <ArrowRight size={20} aria-hidden="true" />
          </Link>
        </section>
      </div>
    </div>
  );
}
