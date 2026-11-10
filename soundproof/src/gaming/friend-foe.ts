export type ContactAffiliation = "friendly" | "hostile" | "unknown";
export type ContactEvidenceSource = "voice" | "acoustic";

export interface FriendFoeReport {
  guildId: string;
  channelId: string;
  affiliation: ContactAffiliation;
  target: string;
  cue: string;
  source: ContactEvidenceSource;
  reportedBy?: string;
  observedAt: string;
  expiresAt: string;
}

interface VoiceCalloutInput {
  guildId: string;
  channelId: string;
  speakerId: string;
  transcript: string;
}

interface ContactEvidenceInput {
  guildId: string;
  channelId: string;
  affiliation: ContactAffiliation;
  target: string;
  cue: string;
  source: ContactEvidenceSource;
  reportedBy?: string;
}

const CONTACT_TTL_MS = 5 * 60 * 1000;
const DUPLICATE_WINDOW_MS = 15_000;
const MAX_REPORTS_PER_GUILD = 50;
const MAX_GUILDS = 500;
const REPORT_MARKERS: Array<{ affiliation: ContactAffiliation; pattern: RegExp }> = [
  { affiliation: "friendly", pattern: /\b(?:friendlies|friendly|allies|ally|allied|blue team|our squad)\b/i },
  { affiliation: "hostile", pattern: /\b(?:enemies|enemy|hostiles|hostile|bandits?|bogeys?|opfor|red team|foes?)\b/i },
  {
    affiliation: "unknown",
    pattern: /\b(?:unknown|unidentified|uncertain) (?:contact|aircraft|vehicle|unit|target)\b/i,
  },
];
const UNCERTAIN_CLAIM =
  /\b(?:not|no|never|maybe|possibly|perhaps|might be|could be|not sure|unsure|uncertain whether|can't identify|cannot identify)\b/i;
const AIR_CONTACT = /\b(?:aircraft|airplane|helicopter|jet|propeller|fixed[- ]wing|drone|uav|quadcopter|rotorcraft)\b/i;

const reportsByGuild = new Map<string, FriendFoeReport[]>();

function normalizeTarget(value: string): string {
  const target = value
    .replace(/<@!?\d+>/g, "")
    .replace(
      /\b(?:i see|we see|visual(?: on)?|contact|there is|there's|that is|that's|it is|it's|we have|confirmed|confirm|spotted|sighted)\b/gi,
      " "
    )
    .replace(
      /\b(?:friendlies|friendly|allies|ally|allied|blue team|our squad|enemies|enemy|hostiles|hostile|bandits?|bogeys?|opfor|red team|foes?|unknown|unidentified|uncertain)\b/gi,
      " "
    )
    .replace(/\s+/g, " ")
    .replace(/^[\s,.:;!?-]+|[\s,.:;!?-]+$/g, "")
    .trim()
    .slice(0, 80);
  return target || "unspecified contact";
}

function parseVoiceCallouts(transcript: string): Array<Pick<FriendFoeReport, "affiliation" | "target" | "cue">> {
  const phrases = transcript
    .split(/[.!?;,\n]+/)
    .map((phrase) => phrase.trim())
    .filter(Boolean);
  const callouts: Array<Pick<FriendFoeReport, "affiliation" | "target" | "cue">> = [];

  for (const phrase of phrases) {
    if (UNCERTAIN_CLAIM.test(phrase)) continue;
    const matches = REPORT_MARKERS.filter(({ pattern }) => pattern.test(phrase));
    if (matches.length !== 1) continue;

    const affiliation = matches[0].affiliation;
    if (
      affiliation === "unknown" &&
      !/\b(?:unknown|unidentified|uncertain) (?:contact|aircraft|vehicle|unit|target)\b/i.test(phrase)
    ) {
      continue;
    }

    callouts.push({
      affiliation,
      target: normalizeTarget(phrase),
      cue: phrase.replace(/\s+/g, " ").slice(0, 160),
    });
    if (callouts.length === 5) break;
  }
  return callouts;
}

function recordEvidence(input: ContactEvidenceInput, now = Date.now()): FriendFoeReport {
  const report: FriendFoeReport = {
    ...input,
    target: normalizeTarget(input.target),
    cue: input.cue.replace(/\s+/g, " ").trim().slice(0, 160),
    observedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + CONTACT_TTL_MS).toISOString(),
  };
  const reports = (reportsByGuild.get(input.guildId) ?? []).filter((existing) => Date.parse(existing.expiresAt) > now);
  const duplicateIndex = reports.findIndex(
    (existing) =>
      existing.channelId === report.channelId &&
      existing.source === report.source &&
      existing.affiliation === report.affiliation &&
      existing.target === report.target &&
      now - Date.parse(existing.observedAt) < DUPLICATE_WINDOW_MS
  );
  if (duplicateIndex >= 0) reports[duplicateIndex] = report;
  else reports.push(report);
  if (reports.length > MAX_REPORTS_PER_GUILD) reports.splice(0, reports.length - MAX_REPORTS_PER_GUILD);
  if (!reportsByGuild.has(input.guildId) && reportsByGuild.size >= MAX_GUILDS) {
    const oldestGuildId = reportsByGuild.keys().next().value;
    if (oldestGuildId) reportsByGuild.delete(oldestGuildId);
  }
  reportsByGuild.set(input.guildId, reports);
  return report;
}

export function recordVoiceContactCallouts(input: VoiceCalloutInput, now = Date.now()): FriendFoeReport[] {
  return parseVoiceCallouts(input.transcript).map((callout) =>
    recordEvidence(
      {
        guildId: input.guildId,
        channelId: input.channelId,
        affiliation: callout.affiliation,
        target: callout.target,
        cue: callout.cue,
        source: "voice",
        reportedBy: input.speakerId,
      },
      now
    )
  );
}

export function recordAcousticContact(
  input: {
    guildId: string;
    channelId: string;
    label: string;
    score: number;
  },
  now = Date.now()
): FriendFoeReport | undefined {
  if (!AIR_CONTACT.test(input.label)) return undefined;
  if (!Number.isFinite(input.score) || input.score < 0 || input.score > 1) return undefined;
  return recordEvidence(
    {
      guildId: input.guildId,
      channelId: input.channelId,
      affiliation: "unknown",
      target: input.label,
      cue: `Acoustic model detected ${input.label} (${(input.score * 100).toFixed(0)}% model score)`,
      source: "acoustic",
    },
    now
  );
}

export function getFriendFoeStatus(guildId: string, now = Date.now()): FriendFoeReport[] {
  const reports = (reportsByGuild.get(guildId) ?? []).filter((report) => Date.parse(report.expiresAt) > now);
  if (reports.length) reportsByGuild.set(guildId, reports);
  else reportsByGuild.delete(guildId);
  return reports.sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt));
}
