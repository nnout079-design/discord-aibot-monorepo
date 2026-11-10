import { after, test } from "node:test";
import assert from "node:assert/strict";
import { getSituationBrief } from "./situation-brief";
import { recordDiagnostic } from "./diagnostics";

const savedOpenAiKey = process.env.OPENAI_API_KEY;
delete process.env.OPENAI_API_KEY;
after(() => {
  if (savedOpenAiKey === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = savedOpenAiKey;
});

function evidence(
  guildId: string,
  event: string,
  overrides: Partial<Pick<Parameters<typeof recordDiagnostic>[0], "outcome" | "confidence" | "detail">> = {}
) {
  return recordDiagnostic({
    guildId,
    channelId: "c1",
    game: "example",
    source: "frame",
    stage: "vision",
    outcome: "ok",
    event,
    ...overrides,
  });
}

test("situation brief limits attention to the three newest event-bearing cues", async () => {
  const guildId = "brief-limited-cues";
  evidence(guildId, "first");
  evidence(guildId, "second");
  evidence(guildId, "third");
  evidence(guildId, "fourth");

  const brief = await getSituationBrief(guildId);

  assert.equal(brief.advisor, "local");
  assert.deepEqual(
    brief.cues.map((cue) => cue.event),
    ["fourth", "third", "second"]
  );
});

test("situation brief omits stale, skipped, and eventless evidence", async () => {
  const guildId = "brief-filters-evidence";
  const stale = evidence(guildId, "stale cue");
  stale.observedAt = new Date(Date.now() - 6 * 60 * 1000).toISOString();
  evidence(guildId, "skipped cue", { outcome: "skipped" });
  evidence(guildId, "", { detail: "No event provided" });

  const brief = await getSituationBrief(guildId);

  assert.deepEqual(brief.cues, []);
  assert.match(brief.guidance, /No event-bearing evidence/);
});

test("situation brief flags degraded and low-confidence cues for verification", async () => {
  const guildId = "brief-uncertain-cues";
  evidence(guildId, "degraded cue", { outcome: "degraded" });
  evidence(guildId, "low-confidence cue", { confidence: 0.4 });

  const brief = await getSituationBrief(guildId);

  assert.equal(brief.cues.length, 2);
  assert.match(brief.guidance, /verify it in game/);
  assert.equal(brief.cues.find((cue) => cue.event === "low-confidence cue")?.confidence, 0.4);
});
