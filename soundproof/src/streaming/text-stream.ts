export type TextStreamEvent = { type: "text"; text: string } | { type: "usage"; input?: number; output?: number } | { type: "complete" };
export type TextStreamSource = (signal: AbortSignal) => AsyncIterable<TextStreamEvent>;
export type TextStreamSink = (text: string) => Promise<void>;

interface StreamMetrics {
  started: number; completed: number; cancelled: number; failed: number;
  firstOutputSamples: number; firstOutputMs: number; completedMs: number;
  usageSamples: number; inputTokens: number; outputTokens: number;
}
const counters = (): StreamMetrics => ({ started: 0, completed: 0, cancelled: 0, failed: 0, firstOutputSamples: 0, firstOutputMs: 0, completedMs: 0, usageSamples: 0, inputTokens: 0, outputTokens: 0 });

async function abortable<T>(task: () => Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) throw new Error("Stream cancelled.");
  let onAbort!: () => void;
  const cancelled = new Promise<never>((_resolve, reject) => { onAbort = () => reject(new Error("Stream cancelled.")); signal.addEventListener("abort", onAbort, { once: true }); });
  try { return await Promise.race([task(), cancelled]); }
  finally { signal.removeEventListener("abort", onAbort); }
}

export class ResponseStreams {
  private active = new Map<string, AbortController>();
  private metricsByProvider = { openai: counters(), claude: counters() };

  cancel(key: string): boolean {
    const controller = this.active.get(key);
    controller?.abort();
    return Boolean(controller);
  }

  metrics() {
    return Object.entries(this.metricsByProvider).map(([provider, metrics]) => ({
      provider, ...metrics,
      completionPercent: metrics.completed + metrics.cancelled + metrics.failed ? metrics.completed / (metrics.completed + metrics.cancelled + metrics.failed) * 100 : null,
      meanFirstOutputMs: metrics.firstOutputSamples ? Math.round(metrics.firstOutputMs / metrics.firstOutputSamples) : null,
      meanCompletionMs: metrics.completed ? Math.round(metrics.completedMs / metrics.completed) : null,
    }));
  }

  async run(key: string, provider: "openai" | "claude", source: TextStreamSource, sink?: TextStreamSink, isCurrent: () => boolean = () => true, timeoutMs = 15000, editIntervalMs = 2000): Promise<string> {
    if (this.active.has(key) || this.active.size >= 10) throw new Error("Stream capacity reached.");
    const controller = new AbortController();
    const metrics = this.metricsByProvider[provider];
    const started = Date.now();
    this.active.set(key, controller);
    metrics.started++;
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
    const freshness = setInterval(() => { try { if (!isCurrent()) controller.abort(); } catch { controller.abort(); } }, 250);
    let iterator: AsyncIterator<TextStreamEvent> | undefined;
    let text = "";
    let firstOutput = false;
    let complete = false;
    let lastEdit = 0;
    let lastSent = "";
    let inputTokens: number | undefined;
    let outputTokens: number | undefined;
    try {
      if (!isCurrent()) controller.abort();
      iterator = source(controller.signal)[Symbol.asyncIterator]();
      while (true) {
        const next = await abortable(() => iterator!.next(), controller.signal);
        if (next.done) break;
        if (!isCurrent()) { controller.abort(); throw new Error("Stream context changed."); }
        const event = next.value;
        if (event.type === "usage") {
          if (Number.isSafeInteger(event.input) && event.input! >= 0) inputTokens = event.input;
          if (Number.isSafeInteger(event.output) && event.output! >= 0) outputTokens = event.output;
        } else if (event.type === "complete") complete = true;
        else if (event.type === "text" && event.text) {
          if (!firstOutput) { firstOutput = true; metrics.firstOutputSamples++; metrics.firstOutputMs += Date.now() - started; }
          text = (text + event.text).slice(0, 1400);
          if (sink && text !== lastSent && Date.now() - lastEdit >= editIntervalMs) {
            await abortable(() => sink(text), controller.signal);
            lastEdit = Date.now();
            lastSent = text;
          }
        }
      }
      if (controller.signal.aborted || !isCurrent() || !complete || !text.trim()) throw new Error("Stream did not complete.");
      metrics.completed++;
      metrics.completedMs += Date.now() - started;
      if (inputTokens !== undefined && outputTokens !== undefined) { metrics.usageSamples++; metrics.inputTokens += inputTokens; metrics.outputTokens += outputTokens; }
      return text.trim();
    } catch {
      if (controller.signal.aborted && !timedOut) metrics.cancelled++;
      else metrics.failed++;
      controller.abort();
      throw new Error("Response stream unavailable, cancelled, or incomplete.");
    } finally {
      clearTimeout(timeout);
      clearInterval(freshness);
      this.active.delete(key);
      if (iterator?.return) void Promise.resolve(iterator.return()).catch(() => {});
    }
  }
}

export const responseStreams = new ResponseStreams();
