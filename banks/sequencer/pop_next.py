"""
Utility for a playback client: atomically pop the highest-priority sample
off a bank's read-queue.

    python pop_next.py <bank>

Prints the JSON entry to stdout, or nothing if the bank is empty.
"""
import json
import os
import sys

import redis

REDIS_URL = os.environ.get("REDIS_URL", "redis://localhost:6379")
QUEUE_KEY_PREFIX = os.environ.get("QUEUE_KEY_PREFIX", "readqueue:bank")


def pop_next(bank: int):
    r = redis.from_url(REDIS_URL, decode_responses=True)
    key = f"{QUEUE_KEY_PREFIX}{bank}"
    # ZPOPMIN pulls the lowest score = highest priority (see enqueue() scoring in main.py)
    result = r.zpopmin(key, count=1)
    if not result:
        return None
    entry_json, _score = result[0]
    return json.loads(entry_json)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print("usage: python pop_next.py <bank>", file=sys.stderr)
        sys.exit(1)
    entry = pop_next(int(sys.argv[1]))
    if entry:
        print(json.dumps(entry))
