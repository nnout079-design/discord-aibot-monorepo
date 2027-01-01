import assert from "node:assert/strict";
import { test } from "node:test";
import { databaseUrl, runMatrix, selectSuites } from "./testcontainers-matrix.mjs";

test("matrix defaults to both suites and only accepts explicit known targets", () => {
  assert.deepEqual(selectSuites([]), ["redis", "ops-ai"]);
  assert.deepEqual(selectSuites(["all"]), ["redis", "ops-ai"]);
  assert.deepEqual(selectSuites(["redis"]), ["redis"]);
  assert.deepEqual(selectSuites(["ops-ai"]), ["ops-ai"]);
  assert.deepEqual(selectSuites(["--list"]), []);
  assert.throws(() => selectSuites(["production"]));
  assert.throws(() => selectSuites(["redis", "ops-ai"]));
});

test("invalid matrix requests fail before starting containers", async () => {
  await assert.rejects(runMatrix([]), /Invalid matrix selection/);
  await assert.rejects(runMatrix(["production"]), /Invalid matrix selection/);
});

test("connection URLs use runtime-discovered hosts and mapped ports, including IPv6", () => {
  const remote = { getHost: () => "worker.example.test", getMappedPort: () => 23456 };
  assert.equal(databaseUrl("redis", remote, 6379), "redis://worker.example.test:23456");
  const postgres = new URL(databaseUrl("postgresql", remote, 5432, "p@ss:word"));
  assert.equal(postgres.hostname, "worker.example.test");
  assert.equal(postgres.port, "23456");
  assert.equal(postgres.pathname, "/test");
  assert.equal(decodeURIComponent(postgres.password), "p@ss:word");
  const ipv6 = { getHost: () => "::1", getMappedPort: () => 34567 };
  assert.equal(new URL(databaseUrl("redis", ipv6, 6379)).hostname, "[::1]");
});
