import { OPS_REPORT_TTL, OperationsContext, operations, operationsPrompt } from "../gaming/operations";
import { RELOAD_STATE_TTL } from "../gaming/equipment";
import { STREAM_OBSERVATION_TTL, StreamScope, parseStreamObservation, streamAdvisor, streamScopeKey } from "./operations-advisor";
import { OpsAiLedger, OpsInvalidation, OpsScope } from "./ops-ai-ledger";
import { OpsAiEnvelopes } from "./ops-ai-worker";
import { OPS_AI_MODELS } from "./provider-stream";

type StreamSnapshot = ReturnType<typeof streamAdvisor.read>;

export function opsStreamReport(snapshot?: StreamSnapshot) {
  const observation = snapshot?.observation;
  if (!observation) return;
  const { id, observedAt: at, source, confidence, summary, flight, base, stuck } = observation;
  return {
    id, at,
    text: JSON.stringify({ source, confidence, summary, flight, base, stuck, equipment: snapshot.advice?.equipment }),
  };
}

interface PlanRequest {
  applicationId: string;
  interactionId: string;
  provider: keyof typeof OPS_AI_MODELS;
  game?: string;
  context: OperationsContext;
  confirmSharing: boolean;
  confirmUnknown: boolean;
  streamEnabled: boolean;
}

export class OpsAiRuntime {
  private readonly pending = new Map<string, Promise<void>>();
  private online = true;
  private readonly timer: ReturnType<typeof setInterval>;
  private refreshing = false;

  private constructor(
    private readonly ledger: OpsAiLedger,
    private readonly envelopes: OpsAiEnvelopes,
    private readonly epoch: number,
    private readonly wake: (kind: "cancel" | "delivery", jobId: string) => Promise<void>,
    private readonly reports: typeof operations,
    private readonly advisor: typeof streamAdvisor,
    heartbeatMs: number,
  ) {
    this.timer = setInterval(() => {
      if (!this.online || this.refreshing) return;
      this.refreshing = true;
      void this.ledger.heartbeat(this.epoch, heartbeatMs).then(current => {
        if (!current) this.close();
      }, () => this.close()).finally(() => { this.refreshing = false; });
    }, Math.floor(heartbeatMs / 3));
    this.timer.unref();
  }

  static async start(ledger: OpsAiLedger, envelopes: OpsAiEnvelopes, config: {
    wake?: (kind: "cancel" | "delivery", jobId: string) => Promise<void>;
    reports?: typeof operations;
    advisor?: typeof streamAdvisor;
    heartbeatMs?: number;
  } = {}): Promise<OpsAiRuntime> {
    const heartbeatMs = config.heartbeatMs ?? 4500;
    if (!Number.isSafeInteger(heartbeatMs) || heartbeatMs < 300) throw new Error("Invalid Ops AI gateway heartbeat.");
    const epoch = await ledger.startGateway(heartbeatMs);
    return new OpsAiRuntime(ledger, envelopes, epoch, config.wake ?? (async () => {}),
      config.reports ?? operations, config.advisor ?? streamAdvisor, heartbeatMs);
  }

  close(): void {
    this.online = false;
    clearInterval(this.timer);
  }

  private key(scope: OpsScope): string {
    return [scope.guildId, scope.channelId, scope.match.toLowerCase()].join("/");
  }

  private async serialized<T>(scope: OpsScope, action: () => Promise<T>): Promise<T> {
    const key = this.key(scope);
    const previous = this.pending.get(key) ?? Promise.resolve();
    const work = previous.then(() => {
      if (!this.online) throw new Error("Ops gateway is unavailable.");
      return action();
    });
    const done = work.then(() => {}, () => {});
    this.pending.set(key, done);
    try {
      return await work;
    } finally {
      if (this.pending.get(key) === done) this.pending.delete(key);
    }
  }

  async admit(scope: OpsScope, request: PlanRequest): Promise<
    { state: "queued" | "duplicate"; id: string; priorUnknown: boolean } | { state: "confirm_unknown" }
  > {
    if (!request.confirmSharing) throw new Error("Explicit provider sharing confirmation is required.");
    return this.serialized(scope, async () => {
      const budgetEnd = Date.now() + 15_000;
      const prior = await this.ledger.readScope(scope, this.epoch);
      const existing = await this.ledger.findInteraction(scope, request.applicationId, request.interactionId);
      if (existing) return { state: "duplicate", id: existing, priorUnknown: prior.unknownAttempt };
      if (prior.unknownAttempt && !request.confirmUnknown) return { state: "confirm_unknown" };
      const now = Date.now();
      const snapshot = request.game && request.streamEnabled ? this.advisor.read({ ...scope, game: request.game }) : undefined;
      if (request.game && (!snapshot?.observation || snapshot.state !== "ready")) throw new Error("No fresh stream advice available.");
      const streamReport = opsStreamReport(snapshot);
      const reports = this.reports.snapshot(this.key(scope), now);
      if (!reports.length && !streamReport) throw new Error("No fresh reports.");
      const expiry = reports.map(report => report.at + OPS_REPORT_TTL);
      if (streamReport) {
        if (streamReport.text.length > 2000) throw new Error("Stream context is too large.");
        expiry.push(streamReport.at + STREAM_OBSERVATION_TTL);
      }
      const reload = snapshot?.observation?.equipment?.reload;
      if (snapshot?.advice?.equipment && reload && reload.observedAt + RELOAD_STATE_TTL > now) {
        expiry.push(reload.observedAt + RELOAD_STATE_TTL);
      }
      const freshUntil = new Date(Math.min(...expiry));
      const prompt = operationsPrompt(streamReport ? [...reports, streamReport] : reports, request.context);
      const job = await this.ledger.accept({
        scope, applicationId: request.applicationId, interactionId: request.interactionId,
        gatewayEpoch: this.epoch, scopeRevision: prior.revision,
        observationId: snapshot?.observation?.id, observationGame: snapshot?.observation?.game,
        provider: request.provider, model: OPS_AI_MODELS[request.provider],
        sharingConfirmed: true, authorizationConfirmed: true,
        promptEnvelope: this.envelopes.sealPrompt(prompt), freshUntil,
        deadline: new Date(Math.min(budgetEnd, freshUntil.getTime())),
      });
      return { state: job.duplicate ? "duplicate" : "queued", id: job.id, priorUnknown: prior.unknownAttempt };
    });
  }

  private async invalidate(scope: OpsScope, reason: OpsInvalidation, game?: string): Promise<boolean> {
    const result = await this.ledger.invalidateContext(scope, this.epoch, reason, game);
    for (const id of result.jobs) {
      void this.wake("cancel", id).catch(() => {});
      void this.wake("delivery", id).catch(() => {});
    }
    return result.jobs.length > 0;
  }

  cancel(scope: OpsScope): Promise<boolean> {
    return this.serialized(scope, () => this.invalidate(scope, "cancelled"));
  }

  report(scope: OpsScope, id: string, text: string): Promise<void> {
    return this.serialized(scope, async () => {
      const key = this.key(scope);
      if (!this.reports.canReport(key, id, text)) return;
      await this.invalidate(scope, "report_changed");
      this.reports.report(key, id, text);
    });
  }

  status(scope: OpsScope) {
    return this.serialized(scope, async () => ({
      reports: this.reports.snapshot(this.key(scope)).length,
      ...await this.ledger.readScope(scope, this.epoch),
    }));
  }

  ingest(input: unknown): Promise<{ accepted: boolean; reason?: string }> {
    const scope = parseStreamObservation(input);
    return this.serialized(scope, async () => {
      const { reason } = this.advisor.preview(input);
      if (reason) return { accepted: false, reason };
      await this.invalidate(scope, "observation_changed", scope.game);
      return this.advisor.enqueue(input);
    });
  }

  withdraw(scope: StreamScope): Promise<void> {
    streamScopeKey(scope);
    return this.serialized(scope, async () => {
      await this.invalidate(scope, "observation_changed", scope.game);
      this.advisor.stop(scope);
    });
  }
}
