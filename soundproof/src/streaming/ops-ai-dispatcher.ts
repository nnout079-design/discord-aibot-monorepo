import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { Redis } from "ioredis";
import { OpsAiLedger } from "./ops-ai-ledger";
import { OpsAiWorker } from "./ops-ai-worker";

type Entry = [string, string[]];
type ReadGroup = Array<[string, Entry[]]> | null;
const group = "ai-workers";
const jobId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class OpsAiRedis {
  readonly stream: string;
  readonly cancelChannel: string;
  readonly deliveryChannel: string;

  constructor(readonly redis: Redis, namespace: string) {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(namespace)) throw new Error("Invalid Ops AI Redis namespace.");
    const prefix = "soundproof:ops-ai:" + namespace;
    this.stream = prefix + ":dispatch";
    this.cancelChannel = prefix + ":cancel";
    this.deliveryChannel = prefix + ":delivery";
  }

  static connect(url: string, namespace: string): OpsAiRedis {
    const redis = new Redis(url, {
      connectTimeout: 1000, commandTimeout: 400, maxRetriesPerRequest: 0, enableOfflineQueue: false,
    });
    redis.on("error", () => { /* Postgres recovery stays available while Redis reconnects. */ });
    return new OpsAiRedis(redis, namespace);
  }

  async notify(kind: "cancel" | "delivery", id: string): Promise<void> {
    await this.redis.publish(kind === "cancel" ? this.cancelChannel : this.deliveryChannel, id);
  }

  async dispatch(id: string): Promise<void> {
    await this.redis.xadd(this.stream, "MAXLEN", "~", 2048, "*", "job", id, "version", "0");
  }

  async ensureGroup(): Promise<void> {
    try {
      await this.redis.xgroup("CREATE", this.stream, group, "0", "MKSTREAM");
    } catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith("BUSYGROUP ")) throw error;
    }
  }

  async entries(consumer: string, cursor: string, count: number): Promise<{ next: string; entries: Entry[] }> {
    const recovered = await this.redis.call(
      "XAUTOCLAIM", this.stream, group, consumer, "2000", cursor, "COUNT", count,
    ) as [string, Entry[], string[]];
    const remaining = count - recovered[1].length;
    const fresh = remaining > 0 ? await this.redis.xreadgroup(
      "GROUP", group, consumer, "COUNT", remaining, "STREAMS", this.stream, ">",
    ) as ReadGroup : null;
    return { next: recovered[0], entries: [...recovered[1], ...(fresh?.[0]?.[1] ?? [])] };
  }

  async acknowledge(entry: string): Promise<void> {
    await this.redis.xack(this.stream, group, entry);
  }
}

export class OpsAiDispatcher {
  private readonly consumer = randomUUID();
  private readonly active = new Map<string, { abort: AbortController; task: Promise<void> }>();
  private cursor = "0-0";
  private groupReady = false;
  private sweepAt = 0;
  private stopping = false;
  private readonly capacity = 4;

  constructor(private readonly ledger: OpsAiLedger, private readonly redis: OpsAiRedis, private readonly worker: OpsAiWorker) {}

  private start(id: string, entry?: string): void {
    if (this.stopping || this.active.has(id) || this.active.size >= this.capacity) return;
    const abort = new AbortController();
    const task = this.worker.run(id, abort.signal).then(async () => {
      if (!await this.ledger.dispatchHandled(id)) return;
      await Promise.allSettled([
        this.redis.notify("delivery", id),
        ...(entry ? [this.redis.acknowledge(entry)] : []),
      ]);
    }).catch(() => {
      // A failure leaves PostgreSQL and the stream pending list available for recovery.
    }).finally(() => { this.active.delete(id); });
    this.active.set(id, { abort, task });
  }

  private abortAll(): void {
    for (const { abort } of this.active.values()) abort.abort();
  }

  async tick(): Promise<void> {
    // Check Postgres even when Redis is healthy or every worker slot is occupied.
    const pending = await this.ledger.pendingDispatch(12);
    const published: string[] = [];
    try {
      if (!this.groupReady) {
        await this.redis.ensureGroup();
        this.groupReady = true;
      }
      for (const id of pending) {
        await this.redis.dispatch(id);
        published.push(id);
      }
      const count = this.capacity - this.active.size;
      if (count > 0) {
        const batch = await this.redis.entries(this.consumer, this.cursor, count);
        this.cursor = batch.next;
        for (const [entry, fields] of batch.entries) {
          const id = fields[0] === "job" && fields[2] === "version" && fields[3] === "0" ? fields[1] : "";
          if (jobId.test(id)) this.start(id, entry);
          else await this.redis.acknowledge(entry);
        }
      }
    } catch {
      this.groupReady = false;
      this.cursor = "0-0";
    }

    for (const id of published) await this.ledger.markDispatchPublished(id);
    if (performance.now() >= this.sweepAt) {
      this.sweepAt = performance.now() + 750;
      const count = this.capacity - this.active.size;
      if (count > 0) {
        for (const id of await this.ledger.recoveryCandidates(count)) this.start(id);
      }
    }
  }

  async run(signal: AbortSignal): Promise<void> {
    if (signal.aborted) return;
    const subscriber = this.redis.redis.duplicate();
    subscriber.on("error", () => {});
    const subscribe = () => { void subscriber.subscribe(this.redis.cancelChannel).catch(() => {}); };
    subscriber.on("ready", subscribe);
    subscriber.on("message", (channel, id) => {
      if (channel === this.redis.cancelChannel) this.active.get(id)?.abort.abort();
    });
    if (subscriber.status === "ready") subscribe();
    const shutdown = () => {
      this.stopping = true;
      this.abortAll();
    };
    signal.addEventListener("abort", shutdown, { once: true });
    try {
      while (!signal.aborted) {
        try {
          await this.tick();
        } catch {
          this.abortAll();
        }
        await delay(175, undefined, { signal }).catch(() => {});
      }
    } finally {
      signal.removeEventListener("abort", shutdown);
      this.abortAll();
      subscriber.disconnect();
      await Promise.allSettled([...this.active.values()].map(item => item.task));
    }
  }
}
