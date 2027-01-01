import { timingSafeEqual } from "node:crypto";
import { Router } from "express";
import { StreamAdvisor, StreamScope, parseStreamObservation, streamAdvisor, streamScopeKey } from "./operations-advisor";
import type { OpsAiRuntime } from "./ops-ai-runtime";

export function operationsAdviceEnabled(): boolean { return process.env.STREAM_ADVICE_ENABLED === "true"; }

export function createOperationsRouter(advisor: StreamAdvisor = streamAdvisor, runtime?: OpsAiRuntime): Router {
  const router = Router();
  router.use((request, response, next) => {
    const expected = process.env.STREAM_INGEST_TOKEN;
    const supplied = request.header("x-stream-token");
    if (!expected || !supplied || Buffer.byteLength(expected) !== Buffer.byteLength(supplied) || !timingSafeEqual(Buffer.from(expected), Buffer.from(supplied))) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    if (!operationsAdviceEnabled()) {
      response.status(503).json({ error: "stream advice is disabled" });
      return;
    }
    next();
  });
  router.post("/event", async (request, response) => {
    try {
      if (runtime) parseStreamObservation(request.body);
    } catch {
      response.status(400).json({ error: "Observation rejected: check opt-in, scope, freshness and field limits." });
      return;
    }
    try {
      const result = runtime ? await runtime.ingest(request.body) : advisor.enqueue(request.body);
      response.status(result.accepted ? 202 : 200).json(result);
    } catch {
      response.status(runtime ? 503 : 400).json({ error: "Observation could not be accepted." });
    }
  });
  router.get("/status", (request, response) => {
    try {
      const scope = request.query as unknown as StreamScope;
      streamScopeKey(scope);
      response.json(advisor.read(scope));
    } catch {
      response.status(400).json({ error: "guildId, channelId, game, and match identifiers are required" });
    }
  });
  router.post("/stop", async (request, response) => {
    const scope = request.body as StreamScope;
    try {
      streamScopeKey(scope);
    } catch {
      response.status(400).json({ error: "guildId, channelId, game, and match identifiers are required" });
      return;
    }
    try {
      if (runtime) await runtime.withdraw(scope);
      else advisor.stop(scope);
      response.json({ stopped: true });
    } catch {
      response.status(503).json({ error: "Observation withdrawal could not be recorded." });
    }
  });
  return router;
}
