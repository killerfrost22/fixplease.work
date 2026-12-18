import type { Coordinates, Investigation, IssueKind, Place } from '../../shared/types';
import { describePlace, stripCoordinates } from './place';

export interface EmailDraft {
  /** A published, verified address, or `''` so the user fills it in. */
  to: string;
  subject: string;
  /** Lines separated by `\n`. */
  body: string;
}

const KIND_TITLES: Record<IssueKind, string> = {
  pothole: 'Pothole',
  road_damage: 'Road damage',
  streetlight: 'Street light problem',
  traffic_signal: 'Traffic signal problem',
  sign: 'Damaged sign',
  sidewalk: 'Sidewalk damage',
  drainage: 'Drainage problem',
  graffiti: 'Graffiti',
  litter: 'Litter',
  tree: 'Tree problem',
  utility: 'Utility problem',
  other: 'Problem',
};

const EMAIL_PATTERN = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/;
const oneLine = (text: string) => text.replace(/[\r\n]+/g, ' ').replace(/\s{2,}/g, ' ').trim();

/** A Google Maps link with a pin on the spot the user confirmed, so the office can find it. */
function mapLink({ latitude, longitude }: Coordinates): string {
  // Six decimals is about 10 cm. Maps URLs want the comma between the two encoded.
  const degrees = (value: number) => String(Number(value.toFixed(6)));
  return `https://www.google.com/maps/search/?api=1&query=${degrees(latitude)}%2C${degrees(longitude)}`;
}

/**
 * The email the user sends themselves. The problem and the exact spot are Gemini's reading of the photo and the note,
 * so the note itself isn't pasted in; the location comes from the pin. Only facts from the report; nothing made up.
 * The facts an office sorts reports by come first, one per line. Coordinates appear only in the map link.
 */
export function createEmailDraft(input: {
  report: Investigation;
  place: Place;
  /**
   * The user's note. Used only when the report has no photo and Gemini's description was removed (`issue.summary` is
   * `null`), because then it's the only description of the problem left.
   */
  details: string;
  /** `false` when the report has no photo; the email then never mentions one. */
  hasPhoto: boolean;
}): EmailDraft {
  const { report, place, details, hasPhoto } = input;
  const { issue, responsibility } = report;
  const published = responsibility.email?.value.trim() ?? '';
  const to = EMAIL_PATTERN.test(published) ? published : '';

  const title = stripCoordinates(oneLine(issue.title)).replace(/[.!?]+$/, '') || KIND_TITLES[issue.kind];
  const where = describePlace(place, report.context);
  const spotText = issue.spot ? stripCoordinates(oneLine(issue.spot)).replace(/\.+$/, '') : '';
  // Gemini often keeps the note's lowercase ("northbound lane"); after a label it reads as a fragment.
  const spot = spotText.charAt(0).toUpperCase() + spotText.slice(1);
  const recipient = responsibility.department?.trim() || responsibility.organization?.trim();
  const summary = stripCoordinates((issue.summary ?? (hasPhoto ? '' : details)).trim());

  const lines = [recipient ? `Hello ${oneLine(recipient)},` : 'Hello,', ''];
  lines.push("I'd like to report a problem that needs repair.", '');
  lines.push(`What: ${title}`);
  if (where) lines.push(`Where: ${where}`);
  if (spot) lines.push(`${where ? 'Exact spot' : 'Where'}: ${spot}`);
  lines.push(`Map: ${mapLink(place)}`, '');
  if (summary) lines.push(summary, '');
  if (hasPhoto) lines.push("I've attached a photo.", '');
  lines.push('Could you please arrange a repair, or let me know who I should contact instead?', '');
  lines.push('Thank you,');

  return {
    to,
    subject: oneLine(`Repair request: ${where ? `${title} near ${where}` : title}`),
    body: lines.join('\n'),
  };
}

// `@` stays literal: some mail apps don't decode %40 in the address.
const encodeAddress = (address: string) => encodeURIComponent(address).replace(/%40/g, '@');

/** The default mail app: Gmail, Apple Mail, Outlook, or whatever the device or browser hands mail links to. */
export function buildMailto(draft: EmailDraft): string {
  const body = draft.body.replace(/\r?\n/g, '\r\n');
  return `mailto:${encodeAddress(draft.to)}?subject=${encodeURIComponent(draft.subject)}&body=${encodeURIComponent(body)}`;
}

/** Gmail's compose window on the web, in the Google account the browser signed in to first. */
export function buildGmailWebUrl(draft: EmailDraft): string {
  const to = draft.to ? `&to=${encodeAddress(draft.to)}` : '';
  const subject = encodeURIComponent(draft.subject);
  return `https://mail.google.com/mail/?view=cm&fs=1${to}&su=${subject}&body=${encodeURIComponent(draft.body)}`;
}

/**
 * The Gmail app's compose screen on iPhone and iPad. Google doesn't document the `googlegmail:` scheme, but it's the
 * only way into the app from a web page there: links to mail.google.com open the website instead.
 */
export function buildGmailAppUrl(draft: EmailDraft): string {
  const subject = encodeURIComponent(draft.subject);
  return `googlegmail:///co?to=${encodeAddress(draft.to)}&subject=${subject}&body=${encodeURIComponent(draft.body)}`;
}

/** Picks the mail links that work here: the Gmail app on iOS, Gmail on the web on computers, mailto everywhere. */
export type MailPlatform = 'ios' | 'android' | 'desktop';

export function detectMailPlatform(userAgent: string, maxTouchPoints: number): MailPlatform {
  // iPadOS Safari reports a Mac; touch support gives it away.
  if (/iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) return 'ios';
  if (/Android/.test(userAgent)) return 'android';
  return 'desktop';
}

function bytesToBase64(bytes: Uint8Array): string {
  let base64 = '';
  // Chunks are a multiple of 3 bytes so each piece encodes without padding in the middle.
  for (let offset = 0; offset < bytes.length; offset += 0x6000) {
    base64 += btoa(String.fromCharCode(...bytes.subarray(offset, offset + 0x6000)));
  }
  return base64;
}

const wrap76 = (base64: string) => base64.match(/.{1,76}/g)?.join('\r\n') ?? '';

/** RFC 2047 encoded-words, each within the 75-character limit, split on whole characters. */
function encodeHeader(text: string): string {
  if (/^[\x20-\x7e]*$/.test(text)) return text;
  const encoder = new TextEncoder();
  const words: string[] = [];
  let chunk = '';
  for (const char of text) {
    // 45 bytes → 60 base64 characters, plus 12 for `=?UTF-8?B??=`.
    if (encoder.encode(chunk + char).length > 45) {
      words.push(chunk);
      chunk = '';
    }
    chunk += char;
  }
  if (chunk) words.push(chunk);
  return words.map((word) => `=?UTF-8?B?${bytesToBase64(encoder.encode(word))}?=`).join('\r\n ');
}

/**
 * A draft email file, with the photo attached when there is one. Mail apps open it as an unsent
 * message (`X-Unsent: 1`). Without a photo it is a single text/plain part.
 */
export async function buildEmlFile(draft: EmailDraft, photo: { blob: Blob; fileName: string } | null): Promise<File> {
  const textBytes = new TextEncoder().encode(draft.body.replace(/\r?\n/g, '\r\n'));
  const headers = [
    ...(draft.to ? [`To: ${oneLine(draft.to)}`] : []),
    `Subject: ${encodeHeader(oneLine(draft.subject))}`,
    'X-Unsent: 1',
    'MIME-Version: 1.0',
  ];
  const textPart = ['Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', wrap76(bytesToBase64(textBytes))];
  let message: string[];
  if (photo) {
    const boundary = `fixplease-${crypto.randomUUID()}`;
    const fileName = photo.fileName.replace(/[^\w.-]/g, '_') || 'photo.jpg';
    const photoBytes = new Uint8Array(await photo.blob.arrayBuffer());
    message = [
      ...headers,
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      ...textPart,
      `--${boundary}`,
      `Content-Type: image/jpeg; name="${fileName}"`,
      `Content-Disposition: attachment; filename="${fileName}"`,
      'Content-Transfer-Encoding: base64',
      '',
      wrap76(bytesToBase64(photoBytes)),
      `--${boundary}--`,
      '',
    ];
  } else {
    message = [...headers, ...textPart, ''];
  }
  return new File([message.join('\r\n')], 'fixplease-report.eml', { type: 'message/rfc822' });
}
