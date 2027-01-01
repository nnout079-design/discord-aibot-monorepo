import { Pool } from "pg";
import { OpsAiLedger } from "./ops-ai-ledger";
import { OpsAiEnvelopes, OpsAiWorker } from "./ops-ai-worker";
import { faultPermitCommit } from "./ops-ai-test-db";
import { OpsAiDispatcher, OpsAiRedis } from "./ops-ai-dispatcher";

async function main(): Promise<void> {
  const [schema, job, endpoint, key, pause, fault, namespace] = process.argv.slice(2);
  const pool = new Pool({
    connectionString: process.env.SOUNDPROOF_OPS_TEST_DATABASE_URL,
    options: "-c search_path=" + schema + ",public",
  });
  try {
    const ledger = new OpsAiLedger(fault === "lose_ack" || fault === "rollback" ? faultPermitCommit(pool, fault) : pool);
    const worker = new OpsAiWorker(ledger, new OpsAiEnvelopes(Buffer.from(key, "hex")), {
      connection: { baseURL: endpoint, apiKey: "worker-fixture" },
      atStage: async stage => {
        if (stage !== pause) return;
        const resume = new Promise<void>(resolve => process.once("message", () => resolve()));
        process.send?.({ stage });
        await resume;
      },
    });
    if (namespace && process.env.SOUNDPROOF_TEST_REDIS_URL) {
      const redis = OpsAiRedis.connect(process.env.SOUNDPROOF_TEST_REDIS_URL, namespace);
      const stop = new AbortController();
      process.once("SIGTERM", () => stop.abort());
      try {
        await new OpsAiDispatcher(ledger, redis, worker).run(stop.signal);
      } finally {
        redis.redis.disconnect();
      }
    } else {
      const completed = await worker.run(job);
      process.send?.({ completed });
    }
  } finally {
    await pool.end();
    process.disconnect?.();
  }
}

void main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
