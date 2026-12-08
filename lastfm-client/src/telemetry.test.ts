import assert from "node:assert/strict";
import test from "node:test";
import { resolveTraceEndpoint } from "./telemetry";

test("adds the traces path while preserving a collector path prefix", () => {
  assert.equal(
    resolveTraceEndpoint(undefined, "https://collector.example/otel/"),
    "https://collector.example/otel/v1/traces"
  );
});

test("uses an explicitly configured traces endpoint without changing its path", () => {
  assert.equal(
    resolveTraceEndpoint("https://collector.example/custom/traces", "https://ignored.example"),
    "https://collector.example/custom/traces"
  );
});

test("rejects malformed or non-HTTP collector endpoints", () => {
  assert.equal(resolveTraceEndpoint(undefined, "not a URL"), undefined);
  assert.equal(resolveTraceEndpoint(undefined, "file:///tmp/traces"), undefined);
});
