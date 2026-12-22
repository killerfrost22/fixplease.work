import { z } from 'zod';
import type { IssueKind } from '../../shared/types.js';

// A Record forces this list to stay in step with `IssueKind`.
const ISSUE_KIND_FLAGS: Record<IssueKind, true> = {
  pothole: true,
  road_damage: true,
  streetlight: true,
  traffic_signal: true,
  sign: true,
  sidewalk: true,
  drainage: true,
  graffiti: true,
  litter: true,
  tree: true,
  utility: true,
  other: true,
};
const ISSUE_KINDS = Object.keys(ISSUE_KIND_FLAGS) as [IssueKind, ...IssueKind[]];

const ref = (what: string) =>
  z
    .string()
    .nullable()
    .describe(`${what}: a source ID from the list (like "S2") or the exact URL written in the brief; null if unknown.`);

const issueSchema = (hasPhoto: boolean) =>
  z.object({
    kind: z.enum(ISSUE_KINDS),
    title: z
      .string()
      .describe('Short and plain, like "Deep pothole in the travel lane". Only the problem: never a street, place, or address.'),
    summary: z
      .string()
      .describe(
        'One or two sentences on what is wrong, including what the user note adds about the problem (size, how long, any hazard). Plain statements of fact, never "the note says" or "the user". Only the problem: never a street, place, landmark, pole, address, or who owns it (the app adds the location from the pin and spot).',
      ),
    spot: z
      .string()
      .nullable()
      .describe(
        "Where exactly at the pin, only as the user note says it, in one short phrase. Keep the note's own names and numbers for the spot exactly as written (a street, building, business, or landmark; a lane; a pole or sign number). Never who owns or manages it. Null if the note does not say.",
      ),
    observations: z
      .array(z.string())
      .describe(
        hasPhoto
          ? 'Up to 4 short facts about the problem seen in the photo or stated in the note. Never a street, place, address, or who owns it.'
          : 'Up to 4 short facts about the problem stated in the note. Never a street, place, address, or who owns it.',
      ),
  });

const noteSaysLightIsOut = z.boolean().nullable().describe('Streetlights only: does the user note say the light is out? Else null.');
const photoLooksDaytime = z.boolean().nullable().describe('Streetlights only: does the photo look like daytime? Else null.');

const sharedFields = {
  organization: z.string().nullable().describe('The office that maintains this spot, exactly as the brief names it; null if unknown.'),
  department: z.string().nullable().describe('The division or department inside that office, name only; null if unknown.'),
  reason: z
    .string()
    .describe(
      'Why this office, 1-3 plain sentences to the resident reporting the problem ("you" is the resident, never the office). No certainty the brief lacks. No email addresses, phone numbers, or URLs.',
    ),
  hedgedReason: z
    .string()
    .describe(
      'The same reason worded as likely, not proven ("likely", "appears to"), shown when no official page proves this office covers the spot. Same rules as reason.',
    ),
  coverageQuote: z
    .string()
    .nullable()
    .describe('The coverage sentence copied character for character from the brief, without surrounding quote marks.'),
  coverageSource: ref('Page the coverage sentence is on'),
  reportingPage: ref('Official page or form for reporting this issue'),
  officialWebsite: ref("The office's own website"),
  email: z.string().nullable().describe('Email address from the brief, or null.'),
  emailSource: ref('Page the email is published on'),
  phone: z.string().nullable().describe('Phone number from the brief, or null.'),
  phoneSource: ref('Page the phone number is published on'),
  sources: z.array(z.string()).describe('Source IDs or exact URLs of pages that support the answer, most useful first.'),
  noteSaysLightIsOut,
};

/** What the format call returns for a report with a photo. Every claim in it is re-checked before anything reaches the user. */
export const draftSchema = z.object({ issue: issueSchema(true), ...sharedFields, photoLooksDaytime });

/** The same draft for a report without a photo: no field or description mentions a photo. */
const noPhotoDraftSchema = z.object({ issue: issueSchema(false), ...sharedFields });

export type Draft = z.infer<typeof draftSchema>;

/** What a pilot site asks for: only the problem, never who maintains it, because the pilot's partner gets every report. */
const pilotDraftSchema = z.object({ issue: issueSchema(true), photoLooksDaytime, noteSaysLightIsOut });
const noPhotoPilotDraftSchema = z.object({ issue: issueSchema(false), noteSaysLightIsOut });

export type PilotDraft = z.infer<typeof pilotDraftSchema>;

/** JSON Schema for Gemini structured output. `$schema` isn't in Gemini's documented schema subset, so it's dropped. */
function geminiSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _dialect, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>;
  return rest;
}

export function draftJsonSchema(hasPhoto: boolean): Record<string, unknown> {
  return geminiSchema(hasPhoto ? draftSchema : noPhotoDraftSchema);
}

export function pilotDraftJsonSchema(hasPhoto: boolean): Record<string, unknown> {
  return geminiSchema(hasPhoto ? pilotDraftSchema : noPhotoPilotDraftSchema);
}

/** Validates the format call's JSON. Without a photo there is nothing to judge daylight from, so that answer is null. */
export function parseDraftValue(value: unknown, hasPhoto: boolean): Draft | null {
  if (hasPhoto) return draftSchema.safeParse(value).data ?? null;
  const parsed = noPhotoDraftSchema.safeParse(value);
  return parsed.success ? { ...parsed.data, photoLooksDaytime: null } : null;
}

export function parsePilotDraftValue(value: unknown, hasPhoto: boolean): PilotDraft | null {
  if (hasPhoto) return pilotDraftSchema.safeParse(value).data ?? null;
  const parsed = noPhotoPilotDraftSchema.safeParse(value);
  return parsed.success ? { ...parsed.data, photoLooksDaytime: null } : null;
}
