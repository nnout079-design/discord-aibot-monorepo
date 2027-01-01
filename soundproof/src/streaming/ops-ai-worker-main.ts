import { Pool } from "pg";
import { OpsAiDispatcher, OpsAiRedis } from "./ops-ai-dispatcher";
import { OpsAiLedger } from "./ops-ai-ledger";
import { OpsAiEnvelopes, OpsAiWorker } from "./ops-ai-worker";

async function main(): Promise<void> {
  const { DATABASE_URL, REDIS_URL, OPS_AI_ENCRYPTION_KEY, OPS_AI_FIXTURE_URL } = process.env;
  if (!DATABASE_URL || !REDIS_URL || !OPS_AI_ENCRYPTION_KEY || !/^[0-9a-f]{64}$/i.test(OPS_AI_ENCRYPTION_KEY)) {
    throw new Error("Ops AI worker configuration is incomplete.");
  }
  const shutdown = new AbortController();
  for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => shutdown.abort());
  const notifications = OpsAiRedis.connect(REDIS_URL, process.env.OPS_AI_NAMESPACE ?? "local");
  const pool = new Pool({ connectionString: DATABASE_URL, connectionTimeoutMillis: 1000, query_timeout: 1500 });
  const ledger = new OpsAiLedger(pool);
  const worker = new OpsAiWorker(ledger, new OpsAiEnvelopes(Buffer.from(OPS_AI_ENCRYPTION_KEY, "hex")), {
    connection: OPS_AI_FIXTURE_URL ? { apiKey: "soundproof-fixture", baseURL: OPS_AI_FIXTURE_URL } : undefined,
    onDelivery: id => notifications.notify("delivery", id),
  });
  try {
    await new OpsAiDispatcher(ledger, notifications, worker).run(shutdown.signal);
  } finally {
    notifications.redis.disconnect();
    await pool.end();
  }
}

void main().catch(() => {
  console.error("Ops AI worker could not start. Check its database, Redis and encryption configuration.");
  process.exitCode = 1;
});
