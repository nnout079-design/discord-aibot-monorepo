import { setTimeout as delay } from "node:timers/promises";
import { PublicGameApis, statsProviders } from "../gaming/public-apis";
import { ApiOptimizer } from "./api-optimizer";
import { connectPublicStatsQueue } from "./public-stats-queue";

async function main(): Promise<void> {
  const { redis, queue } = connectPublicStatsQueue();
  const client = new PublicGameApis(new ApiOptimizer());
  const shutdown = new AbortController();
  for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => shutdown.abort());
  try {
    await Promise.all(statsProviders.map(async provider => {
      while (!shutdown.signal.aborted) {
        try {
          if (await queue.runOne(provider, client, shutdown.signal)) continue;
          await delay(150, undefined, { signal: shutdown.signal });
        } catch {
          await delay(1000, undefined, { signal: shutdown.signal }).catch(() => {});
        }
      }
    }));
  } finally {
    redis.disconnect();
  }
}

void main().catch(() => {
  console.error("Public stats worker could not start. Check Redis and worker settings.");
  process.exitCode = 1;
});
