import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { NodeSDK } from "@opentelemetry/sdk-node";
import { ATTR_SERVICE_NAME } from "@opentelemetry/semantic-conventions";

const traceEndpoint = process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT?.trim();
const collectorEndpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
const endpoint =
  traceEndpoint ||
  (collectorEndpoint ? new URL("/v1/traces", collectorEndpoint).toString() : undefined);

if (endpoint) {
  const sdk = new NodeSDK({
    resource: resourceFromAttributes({ [ATTR_SERVICE_NAME]: "lastfm-client" }),
    traceExporter: new OTLPTraceExporter({ url: endpoint }),
  });
  sdk.start();
}
