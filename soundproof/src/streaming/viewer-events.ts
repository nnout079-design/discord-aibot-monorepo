import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import express, { Router } from "express";
import { StreamObservation, StreamScope, streamScopeKey, STREAM_OBSERVATION_TTL } from "./operations-advisor";
import { operations } from "../gaming/operations";

const storeViewerReport = (report: StreamObservation) => operations.report(`${report.guildId}/${report.channelId}/${report.match.toLowerCase()}`, report.id, report.summary!, report.observedAt);

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const eventId = (platform: string, id: string) => createHash("sha256").update(`${platform}:${id}`).digest("hex");
const equal = (a: string, b: string) => Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function viewerReport(platform: "twitch" | "youtube", id: string, text: string, observedAt: number, scope: StreamScope, now = Date.now()): StreamObservation | undefined {
  streamScopeKey(scope);
  if (!id || id.length > 512 || !text.trim() || !Number.isFinite(observedAt) || observedAt > now || now - observedAt > STREAM_OBSERVATION_TTL) return undefined;
  return { ...scope, id: eventId(platform, id), observedAt, source: "player-report", confidence: 0.35, optIn: true, summary: `${platform} viewer report (unverified): ${text}`.slice(0, 500) };
}

export function verifyTwitchSignature(raw: Buffer, id: string, timestamp: string, signature: string, secret: string, now = Date.now()): boolean {
  const at = Date.parse(timestamp);
  if (!secret || !id || id.length > 512 || !Number.isFinite(at) || at > now || now - at > 600000 || !/^sha256=[a-f0-9]{64}$/.test(signature)) return false;
  return equal(signature, `sha256=${createHmac("sha256", secret).update(id + timestamp).update(raw).digest("hex")}`);
}

export function youtubeViewerReports(payload: unknown, scope: StreamScope, now = Date.now()): StreamObservation[] {
  if (!object(payload) || !Array.isArray(payload.items) || payload.items.length > 100) throw new Error("Invalid live-chat batch.");
  return payload.items.flatMap(item => {
    if (!object(item) || typeof item.id !== "string" || !object(item.snippet)) return [];
    const snippet = item.snippet;
    if (snippet.type !== "textMessageEvent" || typeof snippet.publishedAt !== "string" || !object(snippet.textMessageDetails) || typeof snippet.textMessageDetails.messageText !== "string") return [];
    const report = viewerReport("youtube", item.id, snippet.textMessageDetails.messageText, Date.parse(snippet.publishedAt), scope, now);
    return report ? [report] : [];
  });
}

function configuredScope(): StreamScope {
  const scope = { guildId: process.env.STREAM_EVENTS_GUILD_ID ?? "", channelId: process.env.STREAM_EVENTS_CHANNEL_ID ?? "", game: process.env.STREAM_EVENTS_GAME ?? "", match: process.env.STREAM_EVENTS_MATCH ?? "" };
  streamScopeKey(scope);
  return scope;
}

export function createViewerEventsRouter(): Router {
  const router = Router();
  const seen = new Map<string, number>();
  router.use((_request, response, next) => {
    if (process.env.STREAM_PLATFORM_EVENTS_ENABLED !== "true" || process.env.STREAM_ADVICE_ENABLED !== "true") { response.status(503).json({ error: "platform events are disabled" }); return; }
    next();
  });
  router.use(express.raw({ type: "application/json", limit: "256kb" }));
  router.post("/twitch", (request, response) => {
    try {
      const raw = request.body;
      const id = request.header("Twitch-Eventsub-Message-Id") ?? "";
      const timestamp = request.header("Twitch-Eventsub-Message-Timestamp") ?? "";
      const signature = request.header("Twitch-Eventsub-Message-Signature") ?? "";
      if (!Buffer.isBuffer(raw) || !verifyTwitchSignature(raw, id, timestamp, signature, process.env.TWITCH_EVENTSUB_SECRET ?? "")) { response.status(401).json({ error: "unauthorized" }); return; }
      const payload: unknown = JSON.parse(raw.toString("utf8"));
      if (!object(payload) || !object(payload.subscription) || !object(payload.subscription.condition) || payload.subscription.type !== "channel.chat.message" || payload.subscription.version !== "1" || !process.env.TWITCH_BROADCASTER_ID || payload.subscription.condition.broadcaster_user_id !== process.env.TWITCH_BROADCASTER_ID) throw new Error("Unsupported subscription.");
      const scope = configuredScope();
      const type = request.header("Twitch-Eventsub-Message-Type");
      if (type === "webhook_callback_verification" && typeof payload.challenge === "string" && payload.challenge.length <= 1024) { response.type("text/plain").send(payload.challenge); return; }
      if (type !== "notification" || !object(payload.event) || payload.event.broadcaster_user_id !== process.env.TWITCH_BROADCASTER_ID || !object(payload.event.message) || typeof payload.event.message.text !== "string") throw new Error("Unsupported event.");
      const now = Date.now();
      for (const [key, at] of seen) if (now - at > 600000) seen.delete(key);
      if (seen.has(id)) { response.status(204).end(); return; }
      if (seen.size >= 1000) { response.status(429).json({ error: "event capacity reached" }); return; }
      const report = viewerReport("twitch", id, payload.event.message.text, Date.parse(timestamp), scope, now);
      if (report) storeViewerReport(report);
      seen.set(id, now);
      response.status(204).end();
    } catch {
      response.status(400).json({ error: "Unsupported or invalid event or server scope configuration." });
    }
  });
  router.post("/youtube", (request, response) => {
    try {
      const expected = process.env.STREAM_INGEST_TOKEN;
      const supplied = request.header("x-stream-token");
      if (!expected || !supplied || !equal(expected, supplied)) { response.status(401).json({ error: "unauthorized" }); return; }
      if (!Buffer.isBuffer(request.body)) throw new Error("Invalid batch.");
      const reports = youtubeViewerReports(JSON.parse(request.body.toString("utf8")), configuredScope());
      let accepted = 0;
      for (const report of reports) { storeViewerReport(report); accepted++; }
      response.status(202).json({ accepted, caveat: "Forwarded live-chat reports only; no YouTube connection, video capture, or game facts were established." });
    } catch {
      response.status(400).json({ error: "Invalid chat batch or server scope configuration." });
    }
  });
  return router;
}
