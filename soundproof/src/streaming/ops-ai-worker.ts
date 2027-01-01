import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { OpsAiLedger, ProviderEvidence } from "./ops-ai-ledger";
import { ProviderDispatch, providerTextStream } from "./provider-stream";

interface OpsPrompt { system: string; content: string }
type EnvelopePurpose = "prompt" | "reply";

export class OpsAiEnvelopes {
  private readonly key: Buffer;

  constructor(key: Buffer) {
    if (key.length !== 32) throw new Error("Ops AI storage requires a 32-byte encryption key.");
    this.key = Buffer.from(key);
  }

  seal(text: string, purpose: EnvelopePurpose): Buffer {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, nonce);
    cipher.setAAD(Buffer.from(purpose));
    const encrypted = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]);
  }

  open(envelope: Buffer, purpose: EnvelopePurpose): string {
    const decipher = createDecipheriv("aes-256-gcm", this.key, envelope.subarray(0, 12));
    decipher.setAAD(Buffer.from(purpose));
    decipher.setAuthTag(envelope.subarray(12, 28));
    return Buffer.concat([decipher.update(envelope.subarray(28)), decipher.final()]).toString("utf8");
  }

  sealPrompt(prompt: OpsPrompt): Buffer {
    return this.seal(JSON.stringify(prompt), "prompt");
  }

  openPrompt(envelope: Buffer): OpsPrompt {
    const prompt = JSON.parse(this.open(envelope, "prompt")) as Partial<OpsPrompt> | null;
    if (typeof prompt?.system !== "string" || typeof prompt.content !== "string") throw new Error("Invalid ops AI prompt.");
    return { system: prompt.system, content: prompt.content };
  }
}

export type OpsWorkerStage = "before_marker" | "after_marker" | "before_result" | "after_result";
interface WorkerOptions {
  leaseMs?: number;
  connection?: ProviderDispatch["connection"];
  atStage?: (stage: OpsWorkerStage) => Promise<void>;
  onDelivery?: (jobId: string) => Promise<void>;
}

export class OpsAiWorker {
  constructor(
    private readonly ledger: OpsAiLedger,
    private readonly envelopes: OpsAiEnvelopes,
    private readonly options: WorkerOptions = {},
  ) {}

  async run(id: string, shutdown?: AbortSignal): Promise<boolean> {
    if (shutdown?.aborted) return false;
    const leaseMs = this.options.leaseMs ?? 4500;
    const job = await this.ledger.claim(id, leaseMs);
    if (!job) return false;

    const controller = new AbortController();
    const cancel = () => controller.abort();
    shutdown?.addEventListener("abort", cancel, { once: true });
    if (shutdown?.aborted) cancel();
    const signal = controller.signal;
    const timeout = setTimeout(() => controller.abort(), Math.max(0, job.deadline.getTime() - Date.now()));
    const evidence: ProviderEvidence = {};
    let requestedPermit = false;
    let renewal: Promise<void> | undefined;
    const heartbeat = setInterval(() => {
      if (renewal || signal.aborted) return;
      renewal = this.ledger.renew(job.lease, leaseMs).then(current => {
        if (!current) controller.abort();
      }, () => controller.abort()).finally(() => { renewal = undefined; });
    }, Math.min(500, Math.max(1, Math.floor(leaseMs / 3))));

    try {
      const { system, content } = this.envelopes.openPrompt(job.promptEnvelope);
      const source = providerTextStream(job.provider, system, content, {
        model: job.model,
        connection: this.options.connection,
        onRequestId: async id => {
          evidence.requestId = id;
          await this.ledger.recordRequestId(job.lease, id);
        },
        beforeSend: async () => {
          await this.options.atStage?.("before_marker");
          signal.throwIfAborted();
          requestedPermit = true;
          const permit = await this.ledger.dispatchPermit(job.lease);
          if (!permit) throw new Error("Ops AI dispatch is no longer eligible.");
          await this.options.atStage?.("after_marker");
          signal.throwIfAborted();
          // A suspended process can wake before its overdue timers run.
          if (Date.now() >= job.deadline.getTime()) throw new Error("Ops AI dispatch expired.");
          permit();
        },
      });

      let text = "";
      let complete = false;
      let lastCheckpoint = -Infinity;
      for await (const event of source(signal)) {
        signal.throwIfAborted();
        if (event.type === "complete") complete = true;
        else if (event.type === "usage") {
          if (typeof event.input === "number" && Number.isInteger(event.input) && event.input >= 0 && event.input <= 2147483647) evidence.input = event.input;
          if (typeof event.output === "number" && Number.isInteger(event.output) && event.output >= 0 && event.output <= 2147483647) evidence.output = event.output;
        } else {
          const draft = (text + event.text).slice(0, 1400);
          if (draft !== text && Date.now() - lastCheckpoint >= 2000) {
            if (!await this.ledger.checkpoint(job.lease, this.envelopes.seal(draft, "reply"))) {
              throw new Error("Ops AI draft is no longer eligible.");
            }
            lastCheckpoint = Date.now();
            void this.options.onDelivery?.(id).catch(() => {});
          }
          text = draft;
        }
      }

      const result = text.trim();
      if (!complete || !result) throw new Error("Ops AI provider did not complete the response.");
      await this.options.atStage?.("before_result");
      signal.throwIfAborted();
      if (!await this.ledger.finish(job.lease, this.envelopes.seal(result, "reply"), evidence)) {
        throw new Error("Ops AI result is no longer eligible.");
      }
    } catch {
      const preflightFailed = !requestedPermit && !signal.aborted;
      controller.abort();
      await this.ledger.stop(job.lease, evidence, preflightFailed);
      return false;
    } finally {
      clearInterval(heartbeat);
      clearTimeout(timeout);
      shutdown?.removeEventListener("abort", cancel);
      controller.abort();
      await renewal;
    }
    await this.options.atStage?.("after_result");
    return true;
  }
}
