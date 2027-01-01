import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VoicePeakGuard, voicePeakThresholdDbfs } from './audio-safety';

function pcm(amplitude: number, samples = 1920): Buffer {
  const output = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) output.writeInt16LE(amplitude, i * 2);
  return output;
}

test('near-clipping warnings require sustained loud blocks and fire once per utterance', () => {
  const guard = new VoicePeakGuard(-1);
  const loud = pcm(32000);
  assert.equal(guard.inspect(loud), undefined);
  assert.equal(guard.inspect(loud), undefined);
  const warning = guard.inspect(loud);
  assert.ok(warning);
  assert.ok(warning.peakDbfs > -1);
  assert.ok(warning.rmsDbfs > -1);
  assert.equal(guard.inspect(loud), undefined);
});

test('quiet blocks reset the sustained-level requirement', () => {
  const guard = new VoicePeakGuard(-1);
  const loud = pcm(32000);
  guard.inspect(loud);
  guard.inspect(loud);
  guard.inspect(pcm(1000));
  assert.equal(guard.inspect(loud), undefined);
  assert.equal(guard.inspect(loud), undefined);
  assert.ok(guard.inspect(loud));
});

test('brief full-scale transients do not trigger a sustained loudness warning', () => {
  const guard = new VoicePeakGuard(-1);
  const transient = Buffer.alloc(1920 * 2);
  transient.writeInt16LE(32767);
  for (let i = 0; i < 3; i++) assert.equal(guard.inspect(transient), undefined);
});

test('invalid PCM and threshold configuration fail explicitly', () => {
  assert.throws(() => new VoicePeakGuard(-61), /threshold/);
  assert.throws(() => new VoicePeakGuard(1), /threshold/);
  assert.throws(() => new VoicePeakGuard(-1).inspect(Buffer.from([0])), /16-bit samples/);
  const previous = process.env.VOICE_PEAK_THRESHOLD_DBFS;
  try {
    process.env.VOICE_PEAK_THRESHOLD_DBFS = 'invalid';
    assert.throws(() => voicePeakThresholdDbfs(), /between -60 and 0 dBFS/);
    process.env.VOICE_PEAK_THRESHOLD_DBFS = '-6';
    assert.equal(voicePeakThresholdDbfs(), -6);
  } finally {
    if (previous === undefined) delete process.env.VOICE_PEAK_THRESHOLD_DBFS;
    else process.env.VOICE_PEAK_THRESHOLD_DBFS = previous;
  }
});
