import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

export const suites = Object.freeze({
  redis: ["dist/streaming/public-stats-queue.test.js"],
  "ops-ai": ["dist/streaming/ops-ai-postgres.test.js"],
});

export function selectSuites(args) {
  if (args.length > 1 || (args.length && !["all", "redis", "ops-ai", "--list"].includes(args[0]))) {
    throw new Error("Use all, redis, ops-ai, or --list.");
  }
  return args[0] === "--list" ? [] : args.length && args[0] !== "all" ? [args[0]] : Object.keys(suites);
}

export function databaseUrl(protocol, container, port, password) {
  const url = new URL(`${protocol}://localhost`);
  url.hostname = container.getHost().includes(":") ? `[${container.getHost()}]` : container.getHost();
  url.port = String(container.getMappedPort(port));
  if (password) { url.username = "test"; url.password = password; url.pathname = "/test"; }
  return url.href;
}

export async function runMatrix(selected) {
  if (!selected.length || selected.some(suite => !Object.hasOwn(suites, suite))) throw new Error("Invalid matrix selection.");
  const { GenericContainer, Wait } = await import("testcontainers");
  const containers = [];
  try {
    const redis = await new GenericContainer("redis:7-alpine")
      .withExposedPorts(6379)
      .withLabels({ "cloud.testcontainers.tcc.project.key": "discord-aibot-monorepo" })
      .withWaitStrategy(Wait.forLogMessage("Ready to accept connections"))
      .withStartupTimeout(120000).start();
    containers.push(redis);
    const env = {
      ...process.env,
      SOUNDPROOF_TEST_REDIS_URL: databaseUrl("redis", redis, 6379),
      SOUNDPROOF_OPS_TEST_DATABASE_URL: "",
      OPENAI_API_KEY: "", CLAUDE_API_KEY: "", ANTHROPIC_API_KEY: "",
      DISCORD_TOKEN: "", DISCORD_BOT_TOKEN: "", TC_CLOUD_TOKEN: "",
    };
    if (selected.includes("ops-ai")) {
      const password = randomBytes(24).toString("hex");
      const postgres = await new GenericContainer("postgres:16-alpine")
        .withEnvironment({ POSTGRES_USER: "test", POSTGRES_PASSWORD: password, POSTGRES_DB: "test" })
        .withExposedPorts(5432)
        .withLabels({ "cloud.testcontainers.tcc.project.key": "discord-aibot-monorepo" })
        .withWaitStrategy(Wait.forLogMessage("database system is ready to accept connections", 2))
        .withStartupTimeout(120000).start();
      containers.push(postgres);
      env.SOUNDPROOF_OPS_TEST_DATABASE_URL = databaseUrl("postgresql", postgres, 5432, password);
    }
    console.log(`Running matrix: ${selected.join(", ")}. Runtime selection is managed by Testcontainers Desktop/agent.`);
    const code = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ["--test", "--test-concurrency=1", ...selected.flatMap(suite => suites[suite])], {
        cwd: fileURLToPath(new URL("../soundproof/", import.meta.url)), env, stdio: "inherit", timeout: 600000,
      });
      child.once("error", reject);
      child.once("exit", code => resolve(code ?? 1));
    });
    if (code !== 0) throw new Error("Integration matrix failed.");
  } finally {
    const results = await Promise.allSettled(containers.reverse().map(container => container.stop()));
    if (results.some(result => result.status === "rejected")) throw new Error("Test container cleanup failed; inspect your selected runtime.");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const selected = selectSuites(process.argv.slice(2));
    if (!selected.length) console.log(JSON.stringify(suites, null, 2));
    else await runMatrix(selected);
  } catch {
    console.error("Matrix did not complete. Check arguments, dependency installation, Testcontainers Desktop/agent sign-in, selected runtime, and test output. No deployment was performed.");
    process.exitCode = 1;
  }
}
