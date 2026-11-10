import { test } from "node:test";
import assert from "node:assert/strict";
import { estimateTranscriptionConfidence } from "./whisper";

test("transcription confidence weights segment estimates by duration", () => {
  const confidence = estimateTranscriptionConfidence([
    { avg_logprob: 0, no_speech_prob: 0, start: 0, end: 3 },
    { avg_logprob: 0, no_speech_prob: 0.5, start: 3, end: 4 },
  ]);

  assert.equal(confidence, 0.875);
});

test("transcription confidence ignores invalid segments and is undefined without usable data", () => {
  assert.equal(
    estimateTranscriptionConfidence([
      { avg_logprob: Number.NaN, no_speech_prob: 0, start: 0, end: 1 },
      { avg_logprob: 0, no_speech_prob: 2, start: 1, end: 2 },
    ]),
    undefined
  );
  assert.equal(estimateTranscriptionConfidence(undefined), undefined);
});
