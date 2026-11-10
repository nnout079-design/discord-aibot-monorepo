import { test } from "node:test";
import assert from "node:assert/strict";
import { getFriendFoeStatus, recordAcousticContact, recordVoiceContactCallouts } from "./friend-foe";

const now = Date.now();

test("voice callouts retain explicit friendly and hostile reports without keeping the full transcript", () => {
  const reports = recordVoiceContactCallouts(
    {
      guildId: "friend-foe-explicit",
      channelId: "voice",
      speakerId: "pilot-1",
      transcript: "Friendly helicopter on approach. Enemy fighter at six o'clock.",
    },
    now
  );

  assert.equal(reports.length, 2);
  assert.deepEqual(
    reports.map((report) => report.affiliation),
    ["friendly", "hostile"]
  );
  assert.deepEqual(
    reports.map((report) => report.target),
    ["helicopter on approach", "fighter at six o'clock"]
  );
  assert.ok(reports.every((report) => report.source === "voice" && report.reportedBy === "pilot-1"));
  assert.ok(reports.every((report) => !("transcript" in report)));
});

test("uncertain or negated callouts do not assign allegiance", () => {
  const reports = recordVoiceContactCallouts(
    {
      guildId: "friend-foe-uncertain",
      channelId: "voice",
      speakerId: "pilot-2",
      transcript: "Maybe hostile aircraft at two. That is not friendly. Unknown contact near the ridge.",
    },
    now
  );

  assert.equal(reports.length, 1);
  assert.equal(reports[0].affiliation, "unknown");
  assert.equal(reports[0].target, "near the ridge");
});

test("acoustic aircraft detections remain unknown and non-air detections are ignored", () => {
  const aircraft = recordAcousticContact(
    {
      guildId: "friend-foe-acoustic",
      channelId: "stream",
      label: "helicopter",
      score: 0.84,
    },
    now
  );
  const engine = recordAcousticContact(
    {
      guildId: "friend-foe-acoustic",
      channelId: "stream",
      label: "engine",
      score: 0.92,
    },
    now
  );

  assert.equal(aircraft?.affiliation, "unknown");
  assert.equal(aircraft?.source, "acoustic");
  assert.equal(engine, undefined);
});

test("friend-foe status expires reports after five minutes", () => {
  recordVoiceContactCallouts(
    {
      guildId: "friend-foe-expiration",
      channelId: "voice",
      speakerId: "pilot-3",
      transcript: "Friendly transport nearby.",
    },
    now
  );

  assert.equal(getFriendFoeStatus("friend-foe-expiration", now + 4 * 60_000).length, 1);
  assert.equal(getFriendFoeStatus("friend-foe-expiration", now + 6 * 60_000).length, 0);
});
