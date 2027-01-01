import { test } from "node:test";
import assert from "node:assert/strict";
import { ResponseStreams, TextStreamEvent, TextStreamSource } from "./text-stream";
import { companionAside, companionStyle, personaInstructions } from "./persona";
import { claudeStyleInstructions } from "../reasoning/engines/claude-adapter";

const source = (...events: TextStreamEvent[]): TextStreamSource => async function* () { yield* events; };

test("provider text is buffered and usage is counted only after explicit completion", async () => {
  const streams = new ResponseStreams();
  const edits: string[] = [];
  const result = await streams.run("one", "openai", source({ type: "text", text: "hello" }, { type: "text", text: " world" }, { type: "usage", input: 20, output: 3 }, { type: "complete" }), async text => { edits.push(text); });
  assert.equal(result, "hello world");
  assert.deepEqual(edits, ["hello"]);
  const metrics = streams.metrics()[0];
  assert.equal(metrics.completed, 1);
  assert.equal(metrics.inputTokens, 20);
  assert.equal(metrics.outputTokens, 3);
  assert.equal(metrics.completionPercent, 100);
  assert.equal(metrics.usageSamples, 1);
});

test("incomplete and failed streams never become successful answers", async () => {
  const streams = new ResponseStreams();
  await assert.rejects(streams.run("one", "claude", source({ type: "text", text: "partial" })));
  assert.equal(streams.metrics()[1].completed, 0);
  assert.equal(streams.metrics()[1].failed, 1);
  assert.equal(streams.metrics()[1].usageSamples, 0);
});

test("cancellation and timeout release slots even if the source stops producing events", async () => {
  const streams = new ResponseStreams();
  const pending: TextStreamSource = () => ({ [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }) });
  const run = streams.run("one", "openai", pending);
  assert.equal(streams.cancel("one"), true);
  await assert.rejects(run);
  assert.equal(streams.metrics()[0].cancelled, 1);
  await assert.rejects(streams.run("one", "openai", pending, undefined, undefined, 10));
  assert.equal(streams.metrics()[0].failed, 1);
  assert.equal(streams.cancel("one"), false);
});

test("stale context cancels advice and output remains bounded", async () => {
  const streams = new ResponseStreams();
  await assert.rejects(streams.run("one", "openai", source({ type: "text", text: "old" }, { type: "complete" }), undefined, () => false));
  const text = await streams.run("two", "openai", source({ type: "text", text: "x".repeat(10000) }, { type: "complete" }));
  assert.equal(text.length, 1400);
});

test("a stalled Discord edit can be cancelled without holding a provider slot", async () => {
  const streams = new ResponseStreams();
  await assert.rejects(streams.run("one", "openai", source({ type: "text", text: "hello" }, { type: "complete" }), () => new Promise(() => {}), undefined, 10));
  assert.equal(streams.metrics()[0].failed, 1);
});

test("cool and dark-gaming styles are optional and critical facts stay neutral", () => {
  assert.equal(companionStyle("unknown"), "neutral");
  assert.match(personaInstructions("dark-gaming"), /Marine-style/);
  assert.match(personaInstructions("cool", true), /neutral, factual/);
  assert.equal(companionAside("dark-gaming", true), "");
  assert.match(companionAside("cool", false), /Your call/);
  assert.match(claudeStyleInstructions("dark-gaming"), /No humour in reload\/readiness/);
  assert.match(claudeStyleInstructions("cool"), /Never change facts/);
});
