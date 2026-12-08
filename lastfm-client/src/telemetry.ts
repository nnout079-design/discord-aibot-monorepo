import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { NodeSDK } from "@opentelemetry/sdk-node";
import { ATTR_SERVICE_NAME } from "@opentelemetry/semantic-conventions";

export function resolveTraceEndpoint(traceEndpoint?: string, collectorEndpoint?: string): string | undefined {
  const exactEndpoint = traceEndpoint?.trim();
  const baseEndpoint = collectorEndpoint?.trim();
  const configuredEndpoint = exactEndpoint || baseEndpoint;
  if (!configuredEndpoint) return undefined;

  try {
    const url = new URL(configuredEndpoint);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error("unsupported protocol");
    }
    if (!exactEndpoint) {
      url.pathname = `${url.pathname.replace(/\/+$/, "")}/v1/traces`;
    }
    return url.toString();
  } catch {
    return undefined;
  }
}

const traceEndpoint = process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT;
const collectorEndpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
const endpoint = resolveTraceEndpoint(traceEndpoint, collectorEndpoint);
const configuredEndpoint = traceEndpoint?.trim() || collectorEndpoint?.trim();
const endpointSetting = traceEndpoint?.trim() ? "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT" : "OTEL_EXPORTER_OTLP_ENDPOINT";

if (configuredEndpoint && !endpoint) {
  console.error(`${endpointSetting} must be an absolute HTTP(S) URL; OpenTelemetry tracing is disabled.`);
}

if (endpoint) {
  try {
    const sdk = new NodeSDK({
      resource: resourceFromAttributes({ [ATTR_SERVICE_NAME]: "lastfm-client" }),
      traceExporter: new OTLPTraceExporter({ url: endpoint }),
    });
    sdk.start();
  } catch (error) {
    console.error(
      "OpenTelemetry initialization failed; tracing is disabled.",
      error instanceof Error ? error.name : "unknown error"
    );
  }
}
