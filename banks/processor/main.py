"""
LMM Processor
Consumes raw Discord messages from Redis, runs them through a local Ollama
model to "granulize" (clean, summarize, and assign a read-priority to) each
message, then hands the result to the sequencer via a per-message granulized
queue.
"""
import json
import logging
import os
import time

import redis
import requests

logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"))
log = logging.getLogger("processor")

REDIS_URL = os.environ.get("REDIS_URL", "redis://localhost:6379")
OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://localhost:11434")
OLLAMA_MODEL = os.environ.get("OLLAMA_MODEL", "llama3.2:3b")

INGEST_KEY = "ingest:raw"
GRANULIZED_KEY = "granulized:raw"

GRANULIZE_PROMPT = """You are a message triage assistant for a live voice read-queue.
Given a chat message, respond ONLY with JSON in this exact shape:
{{"clean_text": "<message rewritten for text-to-speech, stripped of markdown/emotes/links, or empty string if not speakable>", "priority": <integer 1-10, 10 = most urgent>, "skip": <true|false>}}

Message from {author}: "{content}"
"""


def granulize(author: str, content: str) -> dict:
    prompt = GRANULIZE_PROMPT.format(author=author, content=content)
    try:
        resp = requests.post(
            f"{OLLAMA_URL}/api/generate",
            json={"model": OLLAMA_MODEL, "prompt": prompt, "stream": False, "format": "json"},
            timeout=30,
        )
        resp.raise_for_status()
        raw = resp.json().get("response", "{}")
        parsed = json.loads(raw)
        return {
            "clean_text": parsed.get("clean_text", content),
            "priority": int(parsed.get("priority", 5)),
            "skip": bool(parsed.get("skip", False)),
        }
    except (requests.RequestException, json.JSONDecodeError, ValueError) as e:
        log.warning("granulization failed, falling back to raw text: %s", e)
        return {"clean_text": content, "priority": 5, "skip": False}


def main():
    r = redis.from_url(REDIS_URL, decode_responses=True)
    log.info("processor online, model=%s ollama=%s", OLLAMA_MODEL, OLLAMA_URL)

    while True:
        item = r.brpop(INGEST_KEY, timeout=5)
        if item is None:
            continue
        _, raw_json = item
        try:
            msg = json.loads(raw_json)
        except json.JSONDecodeError:
            log.error("skipping malformed message: %s", raw_json)
            continue

        result = granulize(msg["authorName"], msg["content"])
        if result["skip"] or not result["clean_text"].strip():
            log.debug("skipping non-speakable message %s", msg.get("messageId"))
            continue

        out = {
            "bank": msg["bank"],
            "messageId": msg["messageId"],
            "authorName": msg["authorName"],
            "text": result["clean_text"],
            "priority": result["priority"],
            "timestamp": msg["timestamp"],
        }
        r.lpush(GRANULIZED_KEY, json.dumps(out))
        log.info("granulized bank=%s priority=%s msg=%s", out["bank"], out["priority"], out["messageId"])


if __name__ == "__main__":
    # Give Ollama a moment on cold start before hammering it.
    time.sleep(2)
    main()
