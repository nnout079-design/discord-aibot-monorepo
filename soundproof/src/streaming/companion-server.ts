import express, { Request, Response } from "express";
import OpenAI from "openai";
import { apiOptimizer } from "./api-optimizer";
import { Client, TextChannel } from "discord.js";
import { detectGameFromText } from "../gaming/epic";
import { getDrivingStatus, recordDrivingTelemetry } from "../gaming/driving";
import { recordTelemetryObservations } from "../gaming/world-model";
import { normalizeTelemetry, updateGameState } from "../gaming/game-state";
import { evaluateGameRules } from "../gaming/rules";
import { fetchStarCitizenTelemetry } from "../gaming/star-citizen";
import {
  analyzeDeath,
  getDiagnosticSummary,
  hashObservation,
  recordDiagnostic,
  recordDiagnosticFeedback,
  requestReaInvestigation,
} from "../gaming/diagnostics";
import { sendPushbulletNote } from "../notifications/pushbullet";
import { detectVehicleNoise } from "./audio-events-client";
import { handleVehicleDetection } from "./vehicle-callback";
import { getLlmStatus, isServiceHealthy, startLlmAwareness } from "./llm-awareness";
import { ingestConversationMessage } from "./conversation-graph-client";
import { getFriendFoeStatus } from "../gaming/friend-foe";
import { getVoiceTranscriptionStatus } from "./voice-transcriber";
import { getWorldState, recordAudioObservations, recordVisualObservations } from "../gaming/world-model";
import { streamAdvisor } from "./operations-advisor";
import { createOperationsRouter, operationsAdviceEnabled } from "./operations-router";
import { responseStreams } from "./text-stream";
import { createViewerEventsRouter } from "./viewer-events";
import type { OpsAiRuntime } from "./ops-ai-runtime";

export interface VideoFrame {
  guildId: string;
  channelId: string;
  capturedAt: string;
  imageBase64: string;
  analysis?: string;
}

export interface AudioClip {
  guildId: string;
  channelId: string;
  audioBase64: string;
  game?: string;
}

let latestFrame: VideoFrame | undefined;
let inFlightFrameAnalyses = 0;
let discordClient: Client | undefined;

export function attachGameReactionClient(client: Client): void {
  discordClient = client;
}

export function startCompanionServer(opsRuntime?: OpsAiRuntime): void {
  const app = express();
  app.use("/stream/platforms", createViewerEventsRouter());
  app.use(express.json({ limit: "8mb" }));
  app.use("/stream/operations", createOperationsRouter(streamAdvisor, opsRuntime));

  startLlmAwareness({
    onTransition: (transition) => {
      console.log(
        `[llm-awareness] ${transition.service}: ${transition.from} -> ${transition.to}` +
          (transition.detail ? ` (${transition.detail})` : "")
      );
      const alertChannelId = process.env.LLM_ALERT_CHANNEL_ID;
      if (discordClient && alertChannelId) {
        void discordClient.channels
          .fetch(alertChannelId)
          .then((channel) => {
            if (channel?.isTextBased()) {
              void (channel as TextChannel).send(
                `LLM machine set **${transition.service}** is now **${transition.to.toUpperCase()}**` +
                  (transition.detail ? ` — ${transition.detail}` : "")
              );
            }
          })
          .catch(() => {});
      }
    },
  });

  app.get("/health", (_request: Request, response: Response) => {
    const sets = getLlmStatus();
    response.json({
      ok: true,
      latestFrameAt: latestFrame?.capturedAt ?? null,
      streamAdvice: { enabled: operationsAdviceEnabled(), ...streamAdvisor.metrics() },
      responseStreams: responseStreams.metrics(),
      discord: {
        configured: Boolean(process.env.DISCORD_BOT_TOKEN ?? process.env.DISCORD_TOKEN),
        connected: discordClient?.isReady() ?? false,
      },
      voiceTranscription: getVoiceTranscriptionStatus(),
      llm: {
        configured: sets.filter((s) => s.configured).length,
        healthy: sets.filter((s) => s.healthy).length,
        sets: sets.map((s) => ({
          name: s.name,
          configured: s.configured,
          healthy: s.healthy,
          latencyMs: s.latencyMs,
        })),
      },
    });
  });

  app.get("/metrics", (_request: Request, response: Response) => {
    const sets = getLlmStatus();
    const mem = process.memoryUsage();
    const optimizer = apiOptimizer.metrics();
    const lines = [
      "# HELP process_uptime_seconds Process uptime in seconds",
      "# TYPE process_uptime_seconds gauge",
      `process_uptime_seconds ${process.uptime().toFixed(3)}`,
      "# HELP nodejs_memory_rss_bytes Resident set size in bytes",
      "# TYPE nodejs_memory_rss_bytes gauge",
      `nodejs_memory_rss_bytes ${mem.rss}`,
      "# HELP nodejs_memory_heap_used_bytes Heap used in bytes",
      "# TYPE nodejs_memory_heap_used_bytes gauge",
      `nodejs_memory_heap_used_bytes ${mem.heapUsed}`,
      "# HELP soundproof_discord_connected Whether the Discord gateway client is ready (1/0)",
      "# TYPE soundproof_discord_connected gauge",
      `soundproof_discord_connected ${discordClient?.isReady() ? 1 : 0}`,
      "# HELP soundproof_llm_set_healthy Health of each configured LLM machine set (1/0)",
      "# TYPE soundproof_llm_set_healthy gauge",
      ...sets.map((s) => `soundproof_llm_set_healthy{name="${s.name}"} ${s.healthy ? 1 : 0}`),
      "# HELP soundproof_llm_set_latency_ms Last health-check latency per LLM set",
      "# TYPE soundproof_llm_set_latency_ms gauge",
      ...sets.map((s) => `soundproof_llm_set_latency_ms{name="${s.name}"} ${s.latencyMs ?? 0}`),
      `soundproof_api_dispatched_total ${optimizer.dispatched}`,
      `soundproof_api_cache_hits_total ${optimizer.cacheHits}`,
      `soundproof_api_cache_misses_total ${optimizer.cacheMisses}`,
      `soundproof_api_deduplicated_total ${optimizer.deduplicated}`,
      `soundproof_api_rate_limited_total ${optimizer.rateLimited}`,
      `soundproof_api_rejected_total ${optimizer.rejected}`,
      `soundproof_api_cache_errors_total ${optimizer.cacheErrors}`,
      `soundproof_api_active ${optimizer.active}`,
      `soundproof_api_queued ${optimizer.queued}`,
      ...responseStreams.metrics().flatMap(item => [
        `soundproof_response_streams_started_total{provider="${item.provider}"} ${item.started}`,
        `soundproof_response_streams_completed_total{provider="${item.provider}"} ${item.completed}`,
        `soundproof_response_streams_cancelled_total{provider="${item.provider}"} ${item.cancelled}`,
        `soundproof_response_streams_failed_total{provider="${item.provider}"} ${item.failed}`,
        `soundproof_response_stream_first_output_ms_sum{provider="${item.provider}"} ${item.firstOutputMs}`,
        `soundproof_response_stream_first_output_ms_count{provider="${item.provider}"} ${item.firstOutputSamples}`,
        `soundproof_response_stream_input_tokens_total{provider="${item.provider}"} ${item.inputTokens}`,
        `soundproof_response_stream_output_tokens_total{provider="${item.provider}"} ${item.outputTokens}`,
      ]),
    ];
    response.type("text/plain; version=0.0.4").send(lines.join("\n") + "\n");
  });

  app.get("/stream/llm-status", (request: Request, response: Response) => {
    const expectedToken = process.env.STREAM_INGEST_TOKEN;
    if (!expectedToken || request.header("x-stream-token") !== expectedToken) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const matrix = {
      cpus: Number(process.env.MATRIX_CPU_CORES ?? 0) || null,
      memoryMb: Number(process.env.MATRIX_MEM_MB ?? 0) || null,
    };
    response.json({ matrix, sets: getLlmStatus() });
  });

  app.get("/stream/star-citizen/status", async (request: Request, response: Response) => {
    const expectedToken = process.env.STREAM_INGEST_TOKEN;
    if (!expectedToken || request.header("x-stream-token") !== expectedToken) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const guildId = String(request.query.guildId ?? "");
    const channelId = String(request.query.channelId ?? "");
    if (!guildId || !channelId) {
      response.status(400).json({ error: "guildId and channelId are required" });
      return;
    }
    try {
      const telemetry = await fetchStarCitizenTelemetry(guildId, channelId);
      const reaction = evaluateGameRules(updateGameState(telemetry));
      recordDiagnostic({
        guildId,
        channelId,
        game: telemetry.game,
        source: "telemetry",
        stage: "telemetry",
        outcome: "ok",
        event: `${telemetry.game}: ${telemetry.event}`,
        detail: telemetry.analysis,
      });
      void ingestConversationMessage({
        id: `telemetry:${guildId}:${channelId}:${telemetry.observedAt}`,
        guildId,
        channelId,
        authorId: "game-observer",
        content: `${telemetry.game}: ${telemetry.event} ${telemetry.analysis ?? ""}`.trim(),
        timestamp: Date.parse(telemetry.observedAt),
        source: "game",
      });
      if (reaction && discordClient) {
        const channel = await discordClient.channels.fetch(reaction.channelId);
        if (channel?.isTextBased()) await (channel as TextChannel).send(reaction.content);
      }
      response.json({ telemetry, rule: reaction?.ruleId ?? null });
    } catch (error) {
      console.error("Star Citizen status fetch failed:", error);
      response.status(502).json({ error: "star citizen source unavailable" });
    }
  });

  app.post("/stream/frame", async (request: Request, response: Response) => {
    const expectedToken = process.env.STREAM_INGEST_TOKEN;
    if (!expectedToken || request.header("x-stream-token") !== expectedToken) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }

    const { guildId, channelId, imageBase64 } = request.body as Partial<VideoFrame>;
    if (!guildId || !channelId || !imageBase64) {
      response.status(400).json({ error: "guildId, channelId, and imageBase64 are required" });
      return;
    }

    const startedAt = Date.now();
    const requestedGame = (request.body as { game?: string }).game ?? "unknown";
    const contentHash = hashObservation(imageBase64);
    const frame: VideoFrame = { guildId, channelId, imageBase64, capturedAt: new Date().toISOString() };
    latestFrame = frame;
    const apiKey = process.env.OPENAI_API_KEY;
    if (apiKey) {
      if (inFlightFrameAnalyses >= 2) {
        response.status(429).json({ error: "frame analysis capacity reached" });
        return;
      }
      inFlightFrameAnalyses++;
      try {
        const client = new OpenAI({ apiKey, timeout: 12000, maxRetries: 0 });
        const result = await apiOptimizer.execute({
          provider: "openai", scope: guildId, key: "frame-analysis", priority: "live", timeoutMs: 12000,
          run: signal => client.chat.completions.create({
            model: "gpt-4o-mini",
            messages: [
              {
                role: "user",
                content: [
                  {
                    type: "text",
                    text: "Briefly describe only visible gameplay or safety-relevant details in this Discord gaming frame, explicitly naming visible drones, UAVs, aircraft, NPC enemies, AI-controlled hostile units, and baiting/decoy/ambush setups when present. State uncertainty; do not infer hidden game state.",
                  },
                  { type: "image_url", image_url: { url: `data:image/jpeg;base64,${imageBase64}` } },
                ],
              },
            ],
            max_tokens: 160,
          }, { signal }),
        });
        frame.analysis = result.choices[0]?.message.content ?? "";
        recordDiagnostic({
          guildId,
          channelId,
          game: requestedGame,
          source: "frame",
          stage: "vision",
          outcome: frame.analysis ? "ok" : "degraded",
          latencyMs: Date.now() - startedAt,
          contentHash,
          detail: frame.analysis ? "Frame description produced" : "Vision returned no description",
        });
      } catch (error) {
        console.error("OpenAI frame analysis failed; provider payload omitted.");
        recordDiagnostic({
          guildId,
          channelId,
          game: requestedGame,
          source: "frame",
          stage: "vision",
          outcome: "failed",
          latencyMs: Date.now() - startedAt,
          contentHash,
          detail: "Vision analysis failed; provider payload omitted.",
        });
      } finally {
        inFlightFrameAnalyses--;
      }
    } else {
      recordDiagnostic({
        guildId,
        channelId,
        game: requestedGame,
        source: "frame",
        stage: "vision",
        outcome: "skipped",
        latencyMs: 0,
        contentHash,
        detail: "OPENAI_API_KEY is not configured",
      });
    }
    const detectedText = frame.analysis ?? "";
    const game = requestedGame === "unknown" ? detectGameFromText(detectedText) : requestedGame;
    let streamAdvice: "not-requested" | "queued" | "rejected" = "not-requested";
    const operations = request.body.operations;
    if (operationsAdviceEnabled() && operations && typeof operations === "object" && operations.optIn === true) {
      try {
        const observation = {
          guildId, channelId, game, id: contentHash, source: "frame", optIn: true,
          match: operations.match, confidence: operations.confidence,
          observedAt: operations.observedAt,
          summary: detectedText.slice(0, 500),
          flight: operations.flight, base: operations.base, stuck: operations.stuck, equipment: operations.equipment,
        };
        const queued = opsRuntime ? await opsRuntime.ingest(observation) : streamAdvisor.enqueue(observation);
        streamAdvice = queued.accepted ? "queued" : "rejected";
      } catch {
        streamAdvice = "rejected";
      }
    }
    if (detectedText) {
      recordVisualObservations({
        guildId,
        channelId,
        game,
        description: detectedText,
      });
    }
    const telemetry = normalizeTelemetry({
      guildId,
      channelId,
      game,
      phase: (request.body as { phase?: "lobby" | "match" | "victory" | "defeat" }).phase,
      event: (request.body as { event?: string }).event ?? detectedText,
      analysis: detectedText,
    });
    if (!telemetry) {
      const evidence = recordDiagnostic({
        guildId,
        channelId,
        game,
        source: "frame",
        stage: "telemetry",
        outcome: "failed",
        latencyMs: Date.now() - startedAt,
        contentHash,
        detail: "Missing or empty game/event after normalization",
      });
      response.status(202).json({
        accepted: true,
        capturedAt: frame.capturedAt,
        rule: null,
        evidenceId: evidence.id,
        diagnostic: "telemetry-not-produced",
        streamAdvice,
      });
      return;
    }
    const reaction = evaluateGameRules(updateGameState(telemetry));
    void ingestConversationMessage({
      id: `frame:${guildId}:${channelId}:${frame.capturedAt}`,
      guildId,
      channelId,
      authorId: "game-observer",
      content: `${telemetry.game}: ${telemetry.event} ${telemetry.analysis ?? ""}`.trim(),
      timestamp: Date.parse(telemetry.observedAt),
      source: "game",
    });
    const evidence = recordDiagnostic({
      guildId,
      channelId,
      game: telemetry.game,
      source: "frame",
      stage: "rules",
      outcome: reaction ? "ok" : "degraded",
      latencyMs: Date.now() - startedAt,
      event: telemetry.event,
      ruleId: reaction?.ruleId,
      contentHash,
      detail: reaction ? "Rule matched" : "No rule matched or rule was on cooldown",
    });
    if (reaction && discordClient) {
      try {
        const channel = await discordClient.channels.fetch(reaction.channelId);
        if (channel?.isTextBased()) await (channel as TextChannel).send(reaction.content);
        else
          recordDiagnostic({
            guildId,
            channelId,
            game: telemetry.game,
            source: "frame",
            stage: "discord",
            outcome: "failed",
            event: telemetry.event,
            ruleId: reaction.ruleId,
            detail: "Destination is not a text channel",
          });
      } catch (error) {
        recordDiagnostic({
          guildId,
          channelId,
          game: telemetry.game,
          source: "frame",
          stage: "discord",
          outcome: "failed",
          event: telemetry.event,
          ruleId: reaction.ruleId,
          detail: error instanceof Error ? error.message : "Discord send failed",
        });
      }
    }
    const postmortem = /died|death|defeat|eliminated|wasted|busted|killed|downed|game over/i.test(
      `${telemetry.event} ${telemetry.analysis ?? ""}`
    )
      ? analyzeDeath(guildId, evidence.id)
      : undefined;
    const notification = postmortem?.detected
      ? await sendPushbulletNote(
          {
            title: `${telemetry.game}: death postmortem`,
            body: [
              `Likely cause: ${postmortem.cause}`,
              `Cycle risk: ${postmortem.cycleRisk}`,
              ...postmortem.preparation,
            ].join("\n"),
          },
          `death:${guildId}:${postmortem.cause}`
        )
      : undefined;
    const threatNotification = reaction?.ruleId.startsWith("threat-")
      ? await sendPushbulletNote(
          {
            title: `${telemetry.game}: threat detected`,
            body: `${reaction.content}\nEvidence: ${(telemetry.analysis ?? telemetry.event).slice(0, 400)}`,
          },
          `threat:${guildId}:${reaction.ruleId}`,
          300_000
        )
      : undefined;
    response.status(202).json({
      accepted: true,
      capturedAt: frame.capturedAt,
      rule: reaction?.ruleId ?? null,
      evidenceId: evidence.id,
      streamAdvice,
      ...(postmortem ? { postmortem } : {}),
      ...(notification ? { notification: notification.status } : {}),
      ...(threatNotification ? { threatNotification: threatNotification.status } : {}),
    });
  });

  app.post("/stream/audio", async (request: Request, response: Response) => {
    const expectedToken = process.env.STREAM_INGEST_TOKEN;
    if (!expectedToken || request.header("x-stream-token") !== expectedToken) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }

    const { guildId, channelId, audioBase64, game } = request.body as Partial<AudioClip>;
    if (!guildId || !channelId || !audioBase64) {
      response.status(400).json({ error: "guildId, channelId, and audioBase64 are required" });
      return;
    }

    const startedAt = Date.now();
    const contentHash = hashObservation(audioBase64);
    if (process.env.AUDIO_EVENTS_URL && !isServiceHealthy("audio-events")) {
      const evidence = recordDiagnostic({
        guildId,
        channelId,
        game: game ?? "unknown",
        source: "audio",
        stage: "audio",
        outcome: "failed",
        latencyMs: 0,
        contentHash,
        detail: "audio-events machine set reported down by llm-awareness",
      });
      response.status(503).json({ error: "audio-events machine set is down", evidenceId: evidence.id });
      return;
    }
    try {
      const result = await detectVehicleNoise(Buffer.from(audioBase64, "base64"));
      if (!result) {
        const evidence = recordDiagnostic({
          guildId,
          channelId,
          game: game ?? "unknown",
          source: "audio",
          stage: "audio",
          outcome: "skipped",
          latencyMs: Date.now() - startedAt,
          contentHash,
          detail: "Audio-events service is not configured",
        });
        response.status(503).json({ error: "audio-events service is not configured", evidenceId: evidence.id });
        return;
      }
      recordAudioObservations({
        guildId,
        channelId,
        game: game ?? "unknown",
        detections: result.detections,
        threshold: result.threshold,
      });
      const ruleId = await handleVehicleDetection({
        guildId,
        channelId,
        game,
        source: "capture",
        result,
      });
      const evidence = recordDiagnostic({
        guildId,
        channelId,
        game: game ?? "unknown",
        source: "audio",
        stage: "audio",
        outcome: result.detections.length ? "ok" : "degraded",
        latencyMs: Date.now() - startedAt,
        event: result.topLabel ?? "no-detection",
        ruleId: ruleId ?? undefined,
        confidence: result.detections[0]?.score,
        contentHash,
        detail: result.detections.length ? "Audio classification completed" : "No audio event exceeded the threshold",
      });
      response.status(202).json({
        accepted: true,
        isVehicle: result.isVehicle,
        topLabel: result.topLabel,
        detections: result.detections,
        rule: ruleId,
        evidenceId: evidence.id,
      });
    } catch (error) {
      console.error("Vehicle noise detection failed:", error);
      const evidence = recordDiagnostic({
        guildId,
        channelId,
        game: game ?? "unknown",
        source: "audio",
        stage: "audio",
        outcome: "failed",
        latencyMs: Date.now() - startedAt,
        contentHash,
        detail: error instanceof Error ? error.message : "Audio analysis failed",
      });
      response.status(502).json({ error: "audio-events service unavailable", evidenceId: evidence.id });
    }
  });

  app.post("/stream/driving/state", (request: Request, response: Response) => {
    const expectedToken = process.env.STREAM_INGEST_TOKEN;
    if (!expectedToken || request.header("x-stream-token") !== expectedToken) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }

    const result = recordDrivingTelemetry(request.body);
    if (!result.ok) {
      response.status(400).json({ error: result.error });
      return;
    }
    recordTelemetryObservations(result.telemetry);
    recordDiagnostic({
      guildId: result.telemetry.guildId,
      channelId: result.telemetry.channelId,
      game: result.telemetry.game,
      source: "telemetry",
      stage: "telemetry",
      outcome: "ok",
      event: `vehicle telemetry: ${result.telemetry.vehicle.speedMetersPerSecond.toFixed(1)} m/s, heading ${result.telemetry.vehicle.headingDegrees.toFixed(0)}°`,
      detail: result.telemetry.track
        ? `Track ${result.telemetry.track.name}${result.telemetry.track.segment ? `, ${result.telemetry.track.segment}` : ""}`
        : "Track context unavailable.",
    });
    response.status(202).json({ accepted: true, observedAt: result.telemetry.observedAt });
  });

  app.get("/stream/driving/status", (request: Request, response: Response) => {
    const expectedToken = process.env.STREAM_INGEST_TOKEN;
    if (!expectedToken || request.header("x-stream-token") !== expectedToken) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const guildId = String(request.query.guildId ?? "");
    if (!guildId) {
      response.status(400).json({ error: "guildId is required" });
      return;
    }
    response.json(getDrivingStatus(guildId));
  });

  app.get("/stream/friend-foe/status", (request: Request, response: Response) => {
    const expectedToken = process.env.STREAM_INGEST_TOKEN;
    if (!expectedToken || request.header("x-stream-token") !== expectedToken) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const guildId = String(request.query.guildId ?? "");
    if (!guildId) {
      response.status(400).json({ error: "guildId is required" });
      return;
    }
    response.json({
      guildId,
      retentionSeconds: 300,
      reports: getFriendFoeStatus(guildId),
      caveat:
        "Voice labels are transcribed callouts, not verified identities. Acoustic contacts remain unknown until explicitly identified.",
    });
  });

  app.get("/stream/diagnostics", (request: Request, response: Response) => {
    const expectedToken = process.env.STREAM_INGEST_TOKEN;
    if (!expectedToken || request.header("x-stream-token") !== expectedToken) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const guildId = String(request.query.guildId ?? "");
    if (!guildId) {
      response.status(400).json({ error: "guildId is required" });
      return;
    }
    response.json(getDiagnosticSummary(guildId, Number(request.query.limit ?? 25)));
  });

  app.get("/stream/world-state", (request: Request, response: Response) => {
    const expectedToken = process.env.STREAM_INGEST_TOKEN;
    if (!expectedToken || request.header("x-stream-token") !== expectedToken) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const guildId = String(request.query.guildId ?? "");
    if (!guildId) {
      response.status(400).json({ error: "guildId is required" });
      return;
    }
    response.json({ guildId, ...getWorldState(guildId) });
  });

  app.post("/stream/feedback", (request: Request, response: Response) => {
    const expectedToken = process.env.STREAM_INGEST_TOKEN;
    if (!expectedToken || request.header("x-stream-token") !== expectedToken) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const { evidenceId, correct, expectedEvent, note } = request.body as {
      evidenceId?: string;
      correct?: boolean;
      expectedEvent?: string;
      note?: string;
    };
    if (!evidenceId || typeof correct !== "boolean") {
      response.status(400).json({ error: "evidenceId and correct are required" });
      return;
    }
    if (!recordDiagnosticFeedback({ evidenceId, correct, expectedEvent, note })) {
      response.status(404).json({ error: "evidence not found" });
      return;
    }
    response.status(202).json({ accepted: true });
  });

  app.get("/stream/postmortem", (request: Request, response: Response) => {
    const expectedToken = process.env.STREAM_INGEST_TOKEN;
    if (!expectedToken || request.header("x-stream-token") !== expectedToken) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const guildId = String(request.query.guildId ?? "");
    if (!guildId) {
      response.status(400).json({ error: "guildId is required" });
      return;
    }
    response.json(analyzeDeath(guildId, request.query.evidenceId ? String(request.query.evidenceId) : undefined));
  });

  app.post("/stream/diagnostics/rea", async (request: Request, response: Response) => {
    const expectedToken = process.env.STREAM_INGEST_TOKEN;
    if (!expectedToken || request.header("x-stream-token") !== expectedToken) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const guildId = String(request.body?.guildId ?? "");
    if (!guildId || request.body?.authorized !== true) {
      response.status(400).json({ error: "guildId and authorized=true are required" });
      return;
    }
    response.status(202).json({ providers: await requestReaInvestigation(guildId) });
  });

  const port = Number(process.env.PORT ?? 3000);
  app.listen(port, () => console.log(`Companion ingest listening on port ${port}`));
}
