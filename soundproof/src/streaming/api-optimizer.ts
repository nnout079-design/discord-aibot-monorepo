import { createHash } from "node:crypto";
import { Redis } from "ioredis";

export type ApiProvider = "openai" | "claude" | "steam" | "wot" | "wows" | "youtube" | "star-citizen" | "whisper" | "audio-events";
export type ApiPriority = "critical" | "live" | "normal" | "background";
export interface ApiCache { get(key: string): Promise<string | null>; set(key: string, value: string, ttlMs: number): Promise<void> }
export const PUBLIC_CACHE_TTL = Object.freeze({ steam: 300000, wot: 30000, wows: 30000, youtube: 30000, "star-citizen": 0, openai: 0, claude: 0, whisper: 0, "audio-events": 0 });
const priorities = { critical: 0, live: 1, normal: 2, background: 3 };
const jsonCopy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export function retryAfterMilliseconds(value: string | null | undefined, now = Date.now()): number {
  if (value == null || !value.trim()) return 1000;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, Number.MAX_SAFE_INTEGER - now);
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? Math.max(0, timestamp - now) : 1000;
}

interface Waiting {
  provider: ApiProvider; priority: ApiPriority; at: number;
  resolve(release: () => void): void; reject(error: Error): void;
  clean(): void;
}
interface OptimizerCounters { dispatched: number; cacheHits: number; cacheMisses: number; deduplicated: number; rateLimited: number; rejected: number; cacheErrors: number; completed: number; failed: number; totalLatencyMs: number }

export class ApiOptimizer {
  private queue: Waiting[] = [];
  private active = new Map<ApiProvider, number>();
  private cooldowns = new Map<ApiProvider, number>();
  private memory = new Map<string, { value: string; expires: number }>();
  private inFlight = new Map<string, Promise<unknown>>();
  private wake?: NodeJS.Timeout;
  private counters: OptimizerCounters = { dispatched: 0, cacheHits: 0, cacheMisses: 0, deduplicated: 0, rateLimited: 0, rejected: 0, cacheErrors: 0, completed: 0, failed: 0, totalLatencyMs: 0 };
  constructor(private cache?: () => ApiCache | undefined, private concurrency = 6, private perProvider = 2, private queueLimit = 100) {
    if (![concurrency, perProvider, queueLimit].every(value => Number.isInteger(value) && value > 0 && value <= 1000)) throw new Error("Invalid optimizer limits.");
  }

  metrics() {
    const now = Date.now();
    const cooldownRemainingMs = Object.fromEntries(Object.keys(PUBLIC_CACHE_TTL).map(provider => [provider, Math.max(0, (this.cooldowns.get(provider as ApiProvider) ?? 0) - now)])) as Record<ApiProvider, number>;
    return { ...this.counters, active: [...this.active.values()].reduce((a, b) => a + b, 0), queued: this.queue.length, cacheEntries: this.memory.size, cooldownRemainingMs };
  }

  observeError(provider: ApiProvider, error: unknown): void {
    if (!error || typeof error !== "object" || (error as { status?: unknown }).status !== 429) return;
    const headers = (error as { headers?: Headers | Record<string, string> }).headers;
    const value = headers && typeof (headers as Headers).get === "function" ? (headers as Headers).get("retry-after") : (headers as Record<string, string> | undefined)?.["retry-after"];
    this.cooldown(provider, retryAfterMilliseconds(value));
  }

  cooldown(provider: ApiProvider, milliseconds: number): void {
    if (!Number.isFinite(milliseconds) || milliseconds < 0) throw new Error("Invalid cooldown.");
    this.counters.rateLimited++;
    this.cooldowns.set(provider, Math.max(this.cooldowns.get(provider) ?? 0, Date.now() + milliseconds));
    this.pump();
  }

  acquire(provider: ApiProvider, priority: ApiPriority = "normal", signal?: AbortSignal, queueTimeoutMs = 15000): Promise<() => void> {
    if (!(provider in PUBLIC_CACHE_TTL) || !(priority in priorities) || signal?.aborted || this.queue.length >= this.queueLimit) { this.counters.rejected++; return Promise.reject(new Error("API queue unavailable or cancelled.")); }
    return new Promise((resolve, reject) => {
      let timer: NodeJS.Timeout;
      const abort = () => {
        this.queue = this.queue.filter(item => item !== waiting);
        waiting.clean();
        this.counters.rejected++;
        reject(new Error("API queue wait cancelled or expired."));
        this.pump();
      };
      const waiting: Waiting = { provider, priority, at: Date.now(), resolve, reject, clean: () => { clearTimeout(timer); signal?.removeEventListener("abort", abort); } };
      timer = setTimeout(abort, queueTimeoutMs);
      signal?.addEventListener("abort", abort, { once: true });
      this.queue.push(waiting);
      this.pump();
    });
  }

  private pump(): void {
    if (this.wake) { clearTimeout(this.wake); this.wake = undefined; }
    while (this.metrics().active < this.concurrency) {
      const now = Date.now();
      const candidates = this.queue.filter(job => (this.active.get(job.provider) ?? 0) < this.perProvider && (this.cooldowns.get(job.provider) ?? 0) <= now)
        .sort((a, b) => Math.max(0, priorities[a.priority] - Math.floor((now - a.at) / 3000)) - Math.max(0, priorities[b.priority] - Math.floor((now - b.at) / 3000)) || a.at - b.at);
      const job = candidates[0];
      if (!job) break;
      this.queue.splice(this.queue.indexOf(job), 1);
      job.clean();
      this.active.set(job.provider, (this.active.get(job.provider) ?? 0) + 1);
      this.counters.dispatched++;
      let released = false;
      job.resolve(() => { if (released) return; released = true; this.active.set(job.provider, this.active.get(job.provider)! - 1); this.pump(); });
    }
    const now = Date.now();
    const delays = this.queue.filter(job => (this.active.get(job.provider) ?? 0) < this.perProvider).map(job => (this.cooldowns.get(job.provider) ?? 0) - now).filter(value => value > 0);
    if (delays.length && this.metrics().active < this.concurrency) this.wake = setTimeout(() => this.pump(), Math.min(...delays, 2147483647));
  }

  async execute<T>(request: { provider: ApiProvider; scope: string; key: string; priority?: ApiPriority; cache?: "public"; ttlMs?: number; deduplicate?: boolean; signal?: AbortSignal; timeoutMs?: number; run(signal: AbortSignal): Promise<T> }): Promise<T> {
    if (!request.scope || request.scope.length > 256 || !request.key || request.key.length > 2048 || request.signal?.aborted) throw new Error("Invalid API request scope or cancellation.");
    const timeoutMs = request.timeoutMs ?? 15000;
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000) throw new Error("Invalid API request timeout.");
    const maxTtl = PUBLIC_CACHE_TTL[request.provider];
    const ttl = request.cache === "public" ? Math.min(Math.max(0, request.ttlMs ?? maxTtl), maxTtl) : 0;
    if (!Number.isFinite(ttl)) throw new Error("Invalid API cache duration.");
    const key = `api-optimizer:v1:${createHash("sha256").update(JSON.stringify([request.provider, request.scope, request.key])).digest("hex")}`;
    if (ttl > 0) {
      const cached = await this.get(key);
      if (cached !== undefined) { if (request.signal?.aborted) throw new Error("Request cancelled."); this.counters.cacheHits++; return jsonCopy(cached) as T; }
      this.counters.cacheMisses++;
    }
    const shared = request.deduplicate === true && request.cache === "public" && maxTtl > 0 && !request.signal;
    if (shared && this.inFlight.has(key)) { this.counters.deduplicated++; return jsonCopy(await this.inFlight.get(key)) as T; }
    const work = async () => {
      const controller = new AbortController();
      const abort = () => controller.abort();
      request.signal?.addEventListener("abort", abort, { once: true });
      let release: (() => void) | undefined;
      let timer: NodeJS.Timeout | undefined;
      let cancel!: () => void;
      let started: number | undefined;
      try {
        if (request.signal?.aborted) controller.abort();
        release = await this.acquire(request.provider, request.priority, controller.signal);
        controller.signal.throwIfAborted();
        const cancelled = new Promise<never>((_resolve, reject) => { cancel = () => reject(new Error("API request cancelled or expired.")); controller.signal.addEventListener("abort", cancel, { once: true }); });
        timer = setTimeout(() => controller.abort(), timeoutMs);
        started = performance.now();
        const result = await Promise.race([request.run(controller.signal), cancelled]);
        if (controller.signal.aborted) throw new Error("Request cancelled.");
        if (ttl > 0) await this.set(key, result, ttl);
        this.counters.completed++;
        return result;
      } catch (error) {
        if (started !== undefined) this.counters.failed++;
        this.observeError(request.provider, error);
        throw error;
      } finally {
        if (started !== undefined) this.counters.totalLatencyMs += performance.now() - started;
        if (timer) clearTimeout(timer);
        if (cancel) controller.signal.removeEventListener("abort", cancel);
        request.signal?.removeEventListener("abort", abort);
        release?.();
      }
    };
    const result = work();
    if (shared) this.inFlight.set(key, result);
    try { const value = await result; return shared ? jsonCopy(value) : value; }
    finally { if (shared) this.inFlight.delete(key); }
  }

  private async get(key: string): Promise<unknown | undefined> {
    const local = this.memory.get(key);
    if (local && local.expires > Date.now()) return JSON.parse(local.value);
    this.memory.delete(key);
    try {
      const value = await this.cache?.()?.get(key);
      if (value && Buffer.byteLength(value) <= 32768) return JSON.parse(value);
    } catch { this.counters.cacheErrors++; }
    return undefined;
  }

  private async set(key: string, result: unknown, ttlMs: number): Promise<void> {
    const value = JSON.stringify(result);
    if (!value || Buffer.byteLength(value) > 32768) return;
    for (const [cachedKey, entry] of this.memory) if (entry.expires <= Date.now()) this.memory.delete(cachedKey);
    if (this.memory.size >= 256) this.memory.delete(this.memory.keys().next().value!);
    this.memory.set(key, { value, expires: Date.now() + ttlMs });
    try { await this.cache?.()?.set(key, value, ttlMs); }
    catch { this.counters.cacheErrors++; }
  }
}

let redisCache: ApiCache | undefined;
function optionalRedisCache(): ApiCache | undefined {
  if (process.env.API_OPTIMIZER_REDIS_ENABLED !== "true" || !process.env.REDIS_URL) return undefined;
  if (!redisCache) {
    const redis = new Redis(process.env.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false, connectTimeout: 1000, commandTimeout: 1000 });
    redis.on("error", () => {});
    redisCache = { get: key => redis.get(key), set: async (key, value, ttlMs) => { await redis.set(key, value, "PX", ttlMs); } };
  }
  return redisCache;
}

export const apiOptimizer = new ApiOptimizer(optionalRedisCache);
