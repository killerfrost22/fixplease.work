import { useEffect, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';
import type { ProgressStep, ReportProgress } from '../../shared/types';
import { PILOT } from '../lib/pilot';

interface StepCopy {
  step: ProgressStep;
  label: string;
  /** Why the step is running, shown under its label. */
  note?: string;
  /** Not every report has this step, so it shows only once the server starts it. */
  late?: true;
}

type StepState = 'upcoming' | 'current' | 'done';

/** Spelled out so a step's state never depends on color or on its icon alone. */
const STATE_TEXT: Record<StepState, string> = { upcoming: 'Not started', current: 'In progress', done: 'Done' };

/** Office research, in the order the server runs it. */
const OFFICE_STEPS: StepCopy[] = [
  { step: 'facts', label: 'Gather map facts for your pin' },
  { step: 'search', label: 'Search official sites with Google Search' },
  { step: 'check', label: 'Open every cited page to check it' },
  {
    step: 'second-look',
    label: 'Look for another official page that names the office',
    // It runs whenever none of the office's official pages loaded: refused, timed out, or not real pages at all.
    note: 'The official pages we found first didn’t load.',
    late: true,
  },
];

const LIST = new Intl.ListFormat('en', { type: 'conjunction' });

/** `opened`: pages the server tried to open in that step. `loaded`: pages that answered. */
function pagesText({ opened, loaded }: { opened: number; loaded: number }): string {
  if (opened === 0) return 'No pages to open';
  if (opened === 1) return loaded === 1 ? 'The page loaded' : 'The page didn’t load';
  return `Tried ${opened} pages, ${loaded} loaded`;
}

export function Investigating({
  hasPhoto,
  progress,
  onCancel,
}: {
  hasPhoto: boolean;
  /** The server's progress events so far, oldest first. Empty until the first one arrives. */
  progress: ReportProgress[];
  onCancel: () => void;
}) {
  const title = PILOT ? 'Writing your email' : 'Finding who fixes it';
  // A pilot report runs its three steps side by side; office research runs one after another.
  const copy: StepCopy[] = PILOT
    ? [
        { step: 'facts', label: 'Gather map facts for your pin' },
        { step: 'read', label: hasPhoto ? 'Read the problem from your photo and note' : 'Read the problem from your note' },
        { step: 'contact', label: `Check ${PILOT.shortName}’s website for its email address` },
      ]
    : OFFICE_STEPS;
  const latest = new Map<ProgressStep, ReportProgress>();
  for (const event of progress) latest.set(event.step, event);
  const steps = copy.flatMap((step) => {
    const event = latest.get(step.step);
    if (step.late && !event) return [];
    const state: StepState = !event ? 'upcoming' : event.state === 'start' ? 'current' : 'done';
    return [{ ...step, state, pages: event?.pages }];
  });
  const running = steps.filter((step) => step.state === 'current');
  // Changes only when a step starts or ends, so screen readers hear each change once.
  const announcement =
    running.length === 0
      ? ''
      : [`Now: ${LIST.format(running.map((step) => step.label))}.`, ...running.flatMap((step) => step.note ?? [])].join(' ');

  const headingRef = useRef<HTMLHeadingElement>(null);
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    headingRef.current?.focus();
    const started = Date.now();
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <section className="investigating" aria-labelledby="investigating-title">
      <p className="kicker">Working on it</p>
      <h2 id="investigating-title" className="display investigating-title" tabIndex={-1} ref={headingRef}>
        {title}
      </h2>
      {/* Not a live region: the steps below announce what changes, and a ticking clock would talk every second. */}
      <p className="investigating-time">
        <span className="investigating-seconds">{seconds}s</span>
        <span className="visually-hidden"> so far</span> · {PILOT ? 'usually under 15 seconds' : 'usually 15–30 seconds'}
      </p>
      <h3 className="block-title" id="progress-title">
        {PILOT ? 'At the same time' : 'Step by step'}
      </h3>
      <ol className={PILOT ? 'progress progress--parallel' : 'progress'} role="list" aria-labelledby="progress-title">
        {steps.map(({ step, label, note, late, state, pages }, index) => (
          <li key={step} className={late ? 'progress-step progress-step--late' : 'progress-step'} data-state={state}>
            <span className="progress-mark" aria-hidden="true">
              {state === 'done' ? <Check size={16} strokeWidth={3} /> : state === 'upcoming' ? index + 1 : null}
            </span>
            <div className="progress-text">
              <p className="progress-label">{label}</p>
              {note && <p className="progress-note">{note}</p>}
              <p className="progress-status">
                {STATE_TEXT[state]}
                {state === 'done' && pages && ` · ${pagesText(pages)}`}
              </p>
            </div>
          </li>
        ))}
      </ol>
      <p className="visually-hidden" role="status">
        {announcement}
      </p>
      <button type="button" className="btn" onClick={onCancel}>
        <X size={18} aria-hidden="true" />
        Cancel
      </button>
    </section>
  );
}
