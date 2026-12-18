import { useMemo, useState, type ReactNode } from 'react';
import { Copy, Download, ImageDown, Inbox, LoaderCircle, Mail, Paperclip } from 'lucide-react';
import {
  buildEmlFile,
  buildGmailAppUrl,
  buildGmailWebUrl,
  buildMailto,
  detectMailPlatform,
  type EmailDraft,
  type MailPlatform,
} from '../lib/email';
import type { PreparedPhoto } from '../lib/photo';
import { PILOT } from '../lib/pilot';

function saveFile(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Where a downloaded photo lands, and how to attach it in the mail app this device opens. */
const PHOTO_HELP: Record<MailPlatform, { saved: string; attach: ReactNode }> = {
  ios: {
    saved: 'If Safari asks, tap Download. The photo goes to Files › Downloads.',
    attach: (
      <>
        In the email, tap Attach <Paperclip size={16} aria-hidden="true" className="inline-icon" />, choose Files, and
        pick the photo from Downloads.
      </>
    ),
  },
  android: {
    saved: 'The photo goes to Downloads.',
    attach: (
      <>
        In the email, tap Attach <Paperclip size={16} aria-hidden="true" className="inline-icon" />, choose Attach
        file, and pick the photo from Downloads.
      </>
    ),
  },
  desktop: {
    saved: 'The photo goes to your Downloads folder.',
    attach: (
      <>
        Click Attach <Paperclip size={16} aria-hidden="true" className="inline-icon" /> in the email and pick the photo
        from your Downloads folder, or drag it in.
      </>
    ),
  },
};

type SendStatus = 'todo' | 'active' | 'done';

interface SendStepProps {
  n: number;
  title: string;
  status: SendStatus;
  children: ReactNode;
}

function SendStep({ n, title, status, children }: SendStepProps) {
  return (
    <li className="send-step" data-status={status}>
      <span className="send-step-num" aria-hidden="true">
        {String(n).padStart(2, '0')}
      </span>
      <div className="send-step-body">
        <h4 className="send-step-title">
          <span className="visually-hidden">Step {n}: </span>
          {title}
        </h4>
        {children}
      </div>
    </li>
  );
}

interface EmailComposerProps {
  initial: EmailDraft;
  /** `null` when the user reported without a photo: nothing here then mentions one. */
  photo: PreparedPhoto | null;
  reportingUrl: string | null;
}

export function EmailComposer({ initial, photo, reportingUrl }: EmailComposerProps) {
  const [draft, setDraft] = useState(initial);
  const [status, setStatus] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [photoSaved, setPhotoSaved] = useState(false);
  const [emailOpened, setEmailOpened] = useState(false);
  const platform = useMemo(() => detectMailPlatform(navigator.userAgent, navigator.maxTouchPoints), []);

  const photoFile = useMemo(
    () => (photo ? new File([photo.blob], photo.fileName, { type: photo.blob.type || 'image/jpeg' }) : null),
    [photo],
  );

  // Mail links fill To, subject, and message in every mail app, and with nothing attached yet the user can still switch
  // the account to send from (Gmail drops a draft that switches accounts once a photo is attached). No link can carry a
  // file, so the photo is saved first and attached in the email. On Android, mailto already opens Gmail or the user's pick.
  const gmailUrl = platform === 'ios' ? buildGmailAppUrl(draft) : platform === 'desktop' ? buildGmailWebUrl(draft) : null;
  const gmailInNewTab = platform === 'desktop';

  const saveStatus: SendStatus = photoSaved ? 'done' : 'active';
  const openStatus: SendStatus = emailOpened ? 'done' : !photo || photoSaved ? 'active' : 'todo';
  const attachStatus: SendStatus = photoSaved && emailOpened ? 'active' : 'todo';

  function update(field: keyof EmailDraft, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
  }

  function savePhoto() {
    if (!photoFile) return;
    saveFile(photoFile);
    setPhotoSaved(true);
  }

  async function downloadEml() {
    setDownloading(true);
    setStatus('');
    try {
      saveFile(await buildEmlFile(draft, photo ? { blob: photo.blob, fileName: photo.fileName } : null));
      setStatus(
        photo
          ? 'Email downloaded. Open the .eml file in your mail app; the photo is attached.'
          : 'Email downloaded. Open the .eml file in your mail app.',
      );
    } catch {
      setStatus('We couldn’t build the email file. Copy the text instead.');
    } finally {
      setDownloading(false);
    }
  }

  async function copy() {
    const text = `${draft.to ? `To: ${draft.to}\n` : ''}Subject: ${draft.subject}\n\n${draft.body}`;
    try {
      await navigator.clipboard.writeText(text);
      setStatus(
        photo ? 'Copied the email. The photo isn’t included; save it and attach it yourself.' : 'Copied the email.',
      );
    } catch {
      setStatus('Your browser blocked copying. Select the message and copy it yourself.');
    }
  }

  const filledIn = draft.to
    ? 'To, subject, and message are filled in.'
    : 'Subject and message are filled in; add the To address.';

  const openLinks = (
    <div className="send-actions">
      {gmailUrl && (
        <a
          className={openStatus === 'active' ? 'btn btn--primary' : 'btn'}
          href={gmailUrl}
          target={gmailInNewTab ? '_blank' : undefined}
          rel={gmailInNewTab ? 'noopener noreferrer' : undefined}
          onClick={() => setEmailOpened(true)}
        >
          <Mail size={20} aria-hidden="true" />
          Open in Gmail
          {gmailInNewTab && <span className="visually-hidden"> (opens in a new tab)</span>}
        </a>
      )}
      <a
        className={!gmailUrl && openStatus === 'active' ? 'btn btn--primary' : 'btn'}
        href={buildMailto(draft)}
        onClick={() => setEmailOpened(true)}
      >
        {gmailUrl ? <Inbox size={20} aria-hidden="true" /> : <Mail size={20} aria-hidden="true" />}
        {gmailUrl ? 'Other mail app' : 'Open in mail app'}
      </a>
    </div>
  );

  return (
    <>
      <section className="result-block composer" aria-labelledby="composer-title">
        <h3 id="composer-title" className="block-title">
          Your email
        </h3>
        <p className="block-lede">Read it and change anything you like.</p>

        <div className="composer-fields">
          <div className="field">
            <label className="field-label" htmlFor="mail-to">
              To
            </label>
            <input
              id="mail-to"
              className="input"
              type="text"
              inputMode="email"
              autoComplete="off"
              spellCheck={false}
              value={draft.to}
              aria-describedby={draft.to ? undefined : 'mail-to-hint'}
              onChange={(event) => update('to', event.target.value)}
            />
            {!draft.to && (
              <p className="field-hint" id="mail-to-hint">
                We didn’t find a published email for {PILOT ? PILOT.shortName : 'this office'}.
                {reportingUrl ? ' Their report form is linked above.' : ''} Add an address only if you found it on their
                own site.
              </p>
            )}
          </div>
          <div className="field">
            <label className="field-label" htmlFor="mail-subject">
              Subject
            </label>
            <input
              id="mail-subject"
              className="input"
              type="text"
              value={draft.subject}
              onChange={(event) => update('subject', event.target.value)}
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="mail-body">
              Message
            </label>
            <textarea
              id="mail-body"
              className="textarea composer-body"
              rows={12}
              value={draft.body}
              onChange={(event) => update('body', event.target.value)}
            />
          </div>
        </div>
      </section>

      <section className="result-block send" aria-labelledby="send-title">
        <h3 id="send-title" className="block-title">
          Send it
        </h3>
        <p className="block-lede">
          {photo
            ? 'Mail links can’t carry a photo, so it takes three steps. We never send anything for you.'
            : 'You send it from your own account. We never send anything for you.'}
        </p>

        {photo ? (
          <ol className="send-steps" role="list">
            <SendStep n={1} title="Save the photo" status={saveStatus}>
              {/* The save's feedback sits by its button, where the user is looking. */}
              <p className="send-step-text" role="status">
                {photoSaved ? PHOTO_HELP[platform].saved : 'A copy with no location data, ready to attach.'}
              </p>
              <div className="send-actions">
                <img className="send-thumb" src={photo.dataUrl} alt="" width={photo.width} height={photo.height} />
                <button
                  type="button"
                  className={saveStatus === 'active' ? 'btn btn--primary' : 'btn'}
                  onClick={savePhoto}
                >
                  <ImageDown size={20} aria-hidden="true" />
                  Save photo
                </button>
              </div>
            </SendStep>
            <SendStep n={2} title="Open the email" status={openStatus}>
              <p className="send-step-text">
                {filledIn}
                {platform === 'desktop'
                  ? ' Gmail opens in your default Google account.'
                  : ' Choose your sending account before you attach the photo.'}
              </p>
              {openLinks}
            </SendStep>
            <SendStep n={3} title="Attach the photo and send" status={attachStatus}>
              <p className="send-step-text">{PHOTO_HELP[platform].attach}</p>
            </SendStep>
          </ol>
        ) : (
          <div className="send-open">
            <p className="send-step-text">{filledIn} Check it, then send.</p>
            {openLinks}
          </div>
        )}

        <div className="send-more">
          <h4 className="send-more-title">Other ways</h4>
          <ul role="list" className="send-options">
            {platform === 'desktop' && (
              <li>
                <button type="button" className="btn" onClick={downloadEml} disabled={downloading}>
                  {downloading ? (
                    <LoaderCircle size={20} className="spin" aria-hidden="true" />
                  ) : (
                    <Download size={20} aria-hidden="true" />
                  )}
                  Download email
                </button>
                <p>
                  {photo
                    ? 'A ready-to-send .eml file with the photo attached, for mail apps like Outlook.'
                    : 'A ready-to-send .eml file, for mail apps like Outlook.'}
                </p>
              </li>
            )}
            <li>
              <button type="button" className="btn" onClick={copy}>
                <Copy size={20} aria-hidden="true" />
                Copy
              </button>
              <p>Copies the To line, subject, and message as text.</p>
            </li>
          </ul>
        </div>

        <p className="composer-status" role="status">
          {status}
        </p>
      </section>
    </>
  );
}
