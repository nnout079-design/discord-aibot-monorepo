"""
TTS & Sequencer
Consumes granulized messages, converts them to speech (Piper, offline),
trims silence, drops the sample on disk, and pushes it into a per-bank
priority read-queue (Redis sorted set) for a downstream playback client.
"""
import json
import logging
import os
import subprocess
import time
import uuid

import redis
from pydub import AudioSegment, silence

logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"))
log = logging.getLogger("sequencer")

REDIS_URL = os.environ.get("REDIS_URL", "redis://localhost:6379")
TTS_ENGINE = os.environ.get("TTS_ENGINE", "piper")
TTS_VOICE = os.environ.get("TTS_VOICE", "en_US-lessac-medium")
QUEUE_KEY_PREFIX = os.environ.get("QUEUE_KEY_PREFIX", "readqueue:bank")
AUDIO_DIR = "/app/audio-samples"

GRANULIZED_KEY = "granulized:raw"


def synthesize_piper(text: str, out_path: str) -> None:
    """Shell out to piper. Requires the voice model to be present under
    /app/voices/<TTS_VOICE>.onnx (mount or bake into the image)."""
    model_path = f"/app/voices/{TTS_VOICE}.onnx"
    proc = subprocess.run(
        ["piper", "--model", model_path, "--output_file", out_path],
        input=text.encode("utf-8"),
        capture_output=True,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"piper failed: {proc.stderr.decode(errors='ignore')}")


def synthesize(text: str, out_path: str) -> None:
    if TTS_ENGINE == "piper":
        synthesize_piper(text, out_path)
    else:
        raise NotImplementedError(f"TTS_ENGINE={TTS_ENGINE} not implemented yet (only 'piper' is wired up)")


def trim_silence(path: str) -> None:
    audio = AudioSegment.from_wav(path)
    chunks = silence.split_on_silence(audio, min_silence_len=200, silence_thresh=audio.dBFS - 16)
    if chunks:
        trimmed = sum(chunks[1:], chunks[0])
        trimmed.export(path, format="wav")


def enqueue(r: redis.Redis, bank: int, priority: int, entry: dict) -> None:
    key = f"{QUEUE_KEY_PREFIX}{bank}"
    # Higher priority should be read first -> use negative priority as score
    # so ZRANGE (ascending) yields highest-priority items first. Timestamp
    # as a fractional tiebreaker keeps FIFO order within the same priority.
    score = -priority + (entry["timestamp"] % 1000) / 1_000_000
    r.zadd(key, {json.dumps(entry): score})


def main():
    os.makedirs(AUDIO_DIR, exist_ok=True)
    r = redis.from_url(REDIS_URL, decode_responses=True)
    log.info("sequencer online, engine=%s voice=%s", TTS_ENGINE, TTS_VOICE)

    while True:
        item = r.brpop(GRANULIZED_KEY, timeout=5)
        if item is None:
            continue
        _, raw_json = item
        try:
            msg = json.loads(raw_json)
        except json.JSONDecodeError:
            log.error("skipping malformed granulized message: %s", raw_json)
            continue

        sample_id = uuid.uuid4().hex
        filename = f"{sample_id}.wav"
        out_path = os.path.join(AUDIO_DIR, filename)

        try:
            synthesize(msg["text"], out_path)
            trim_silence(out_path)
        except Exception as e:
            log.error("TTS failed for message %s: %s", msg.get("messageId"), e)
            continue

        entry = {
            "sampleId": sample_id,
            "audioPath": f"/app/audio-samples/{filename}",
            "bank": msg["bank"],
            "authorName": msg["authorName"],
            "text": msg["text"],
            "priority": msg["priority"],
            "timestamp": msg["timestamp"],
        }
        enqueue(r, msg["bank"], msg["priority"], entry)
        log.info("queued sample bank=%s priority=%s sample=%s", msg["bank"], msg["priority"], sample_id)


if __name__ == "__main__":
    time.sleep(2)
    main()
