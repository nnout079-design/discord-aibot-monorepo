import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { Redis } from "ioredis";
import { GameRegion, isStatsRequest, PublicGameApis, PublicStats, PublicStatsUnavailable, StatsProvider } from "../gaming/public-apis";
import { PUBLIC_CACHE_TTL } from "./api-optimizer";

const deadlineMs = 12000;
const leaseMs = 18000;
const maxPending = 64;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

// Redis TIME keeps job expiry consistent across bot and worker hosts.
const enqueue = `
local existing = redis.call('GET', KEYS[1])
if existing then return existing end
local t = redis.call('TIME')
local now = t[1] * 1000 + math.floor(t[2] / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', now)
if redis.call('ZCARD', KEYS[2]) >= tonumber(ARGV[2]) then return false end
redis.call('SET', KEYS[1], ARGV[3], 'PX', ARGV[1])
redis.call('ZADD', KEYS[2], now + tonumber(ARGV[1]), KEYS[1])
return ARGV[3]
`;

const claim = `
if redis.call('EXISTS', KEYS[2], KEYS[3]) > 0 then return false end
local t = redis.call('TIME')
local now = t[1] * 1000 + math.floor(t[2] / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
local next = redis.call('ZPOPMIN', KEYS[1], 1)
if #next == 0 then return false end
local job = redis.call('GET', next[1])
if not job then return false end
redis.call('SET', KEYS[2], ARGV[1], 'PX', ARGV[2])
return {next[1], job, redis.call('PTTL', next[1])}
`;

const finish = `
if redis.call('GET', KEYS[2]) ~= ARGV[1] then return 0 end
if redis.call('GET', KEYS[1]) == ARGV[2] then
  redis.call('SET', KEYS[1], ARGV[3], 'PX', ARGV[4])
end
if redis.call('PTTL', KEYS[3]) < tonumber(ARGV[5]) then
  redis.call('SET', KEYS[3], '1', 'PX', ARGV[5])
end
redis.call('DEL', KEYS[2])
return 1
`;

type Pending = { ticket: string; state: "pending"; id: string; region: GameRegion; scope: string };
type Finished = { state: "done"; result: PublicStats } | { state: "failed" };
type Entry = Pending | Finished;

export class PublicStatsQueue {
  private readonly inFlight = new Map<string, Promise<PublicStats>>();
  private readonly cooldowns = new Map<StatsProvider, number>();

  constructor(private readonly redis: Redis, private readonly namespace: string) {
    if (!/^[a-zA-Z0-9_-]{1,48}$/.test(namespace)) throw new Error("Invalid public stats queue namespace.");
  }

  private keys(provider: StatsProvider) {
    // Related keys have the same Redis Cluster hash slot.
    const prefix = `soundproof:stats:v1:{${this.namespace}:${provider}}`;
    return { prefix, queue: `${prefix}:queue`, lease: `${prefix}:lease`, cooldown: `${prefix}:cooldown` };
  }

  async stats(provider: StatsProvider, id: string, region: GameRegion, scope: string): Promise<PublicStats> {
    if (!isStatsRequest(provider, id, region)) throw new PublicStatsUnavailable();
    const keys = this.keys(provider);
    const scopedHash = digest(scope);
    const key = `${keys.prefix}:job:${digest(JSON.stringify([id, region, scopedHash]))}`;
    const existing = this.inFlight.get(key);
    if (existing) return structuredClone(await existing);
    if (this.inFlight.size >= maxPending) throw new PublicStatsUnavailable();
    const entry: Pending = { ticket: randomUUID(), state: "pending", id, region, scope: scopedHash };
    const task = this.request(key, keys.queue, entry);
    this.inFlight.set(key, task);
    try { return structuredClone(await task); }
    finally { this.inFlight.delete(key); }
  }

  private async request(key: string, queue: string, pending: Pending): Promise<PublicStats> {
    const deadline = Date.now() + deadlineMs;
    try {
      let raw = await this.redis.eval(enqueue, 2, key, queue, deadlineMs, maxPending, JSON.stringify(pending)) as string | null;
      while (raw) {
        const entry = JSON.parse(raw) as Entry;
        if (entry.state === "done") return entry.result;
        if (entry.state !== "pending" || Date.now() >= deadline) break;
        await delay(150);
        raw = await this.redis.get(key);
      }
    } catch { /* Redis availability is reported as a bounded lookup failure. */ }
    throw new PublicStatsUnavailable();
  }

  async runOne(provider: StatsProvider, client: PublicGameApis, stop?: AbortSignal): Promise<boolean> {
    if (stop?.aborted || (this.cooldowns.get(provider) ?? 0) > Date.now()) return false;
    const keys = this.keys(provider);
    const owner = randomUUID();
    const claimed = await this.redis.eval(claim, 3, keys.queue, keys.lease, keys.cooldown, owner, leaseMs) as [string, string, number] | null;
    if (!claimed) return false;
    const [key, raw, ttl] = claimed;
    let outcome: Finished = { state: "failed" };
    let cooldown = 150;
    try {
      const job = JSON.parse(raw) as Pending;
      if (job.state === "pending" && ttl > 0 && !stop?.aborted && isStatsRequest(provider, job.id, job.region) && /^[a-f0-9]{64}$/.test(job.scope)) {
        const signal = AbortSignal.timeout(Math.min(ttl, deadlineMs));
        const result = await client.stats(provider, job.id, job.region, job.scope, stop ? AbortSignal.any([signal, stop]) : signal);
        if (!signal.aborted && !stop?.aborted) outcome = { state: "done", result };
      }
    } catch (error) {
      if (error instanceof PublicStatsUnavailable) cooldown = Math.max(cooldown, Math.min(error.cooldownMs, 86400000));
    }
    this.cooldowns.set(provider, Date.now() + cooldown);
    await this.redis.eval(finish, 3, key, keys.lease, keys.cooldown, owner, raw, JSON.stringify(outcome), outcome.state === "done" ? PUBLIC_CACHE_TTL[provider] : 1000, cooldown);
    return true;
  }
}

let botQueue: Promise<PublicStatsQueue> | undefined;

export function publicStatsWorkerEnabled(): boolean {
  return process.env.API_OPTIMIZER_WORKER_ENABLED === "true";
}

export function connectPublicStatsQueue(): { redis: Redis; queue: PublicStatsQueue } {
  const url = process.env.REDIS_URL;
  if (!url) throw new Error("Public stats worker requires REDIS_URL.");
  const redis = new Redis(url, { lazyConnect: true, enableOfflineQueue: false, connectTimeout: 1000, commandTimeout: 1000, maxRetriesPerRequest: 1 });
  redis.on("error", () => { /* Caller handles command failures without logging connection details. */ });
  const queue = new PublicStatsQueue(redis, process.env.API_OPTIMIZER_NAMESPACE ?? "default");
  void redis.connect().catch(() => { /* First command can fail promptly while Redis reconnects. */ });
  return { redis, queue };
}

export async function workerStats(provider: StatsProvider, id: string, region: GameRegion, scope: string): Promise<PublicStats> {
  if (!isStatsRequest(provider, id, region)) throw new PublicStatsUnavailable();
  if (!botQueue) {
    const { redis, queue } = connectPublicStatsQueue();
    botQueue = (redis.status === "ready" ? Promise.resolve() : once(redis, "ready", { signal: AbortSignal.timeout(1000) }))
      .then(() => queue)
      .catch(() => {
        redis.disconnect();
        botQueue = undefined;
        throw new PublicStatsUnavailable();
      });
  }
  return (await botQueue).stats(provider, id, region, scope);
}
