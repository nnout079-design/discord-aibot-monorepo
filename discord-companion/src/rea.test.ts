import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import * as path from 'node:path';
import { diagnoseClient } from './diagnostics';
import { inspectWithRea, reaArguments, ReaRunner } from './rea';
import { installation } from './test-support';

const evidenceId = `ev_${'a'.repeat(64)}`;
const digest = 'b'.repeat(64);
const evidence = (operation = 'inspect_electron_fuses') => JSON.stringify({ ok: true, data: {
  evidence_id: evidenceId, operation, subject: { digest: { sha256: digest } },
  normalized_result: { runtime_implications: [{ subject: 'node_cli_inspect_arguments', outcome: 'not_honored' }] },
  limitations: ['Fuse state alone does not establish runtime behavior.'],
} });

test('installed REA resolves the approved patched cross-spawn dependency', () => {
  const reaPackage = require.resolve('rea-agents/package.json');
  const reaRequire = createRequire(reaPackage);
  const distribution = reaRequire('./package.json');
  assert.equal(distribution.version, '7.0.0');
  assert.equal(distribution.private, true);
  assert.equal(distribution.discordCompanionBuild?.upstreamCommit, 'fc6867c5145d81031fe7637a56b75e4b720f20c9');
  assert.equal(distribution.discordCompanionBuild?.nodeVersion, '24.22.1');
  assert.equal(distribution.discordCompanionBuild?.pnpmVersion, '11.29.0');
  assert.equal(reaRequire('cross-spawn/package.json').version, '7.1.2');
});

test('Frida resolves patched minimatch with its existing process-name matching API', () => {
  const reaRequire = createRequire(require.resolve('rea-agents/package.json'));
  const fridaRequire = createRequire(reaRequire.resolve('frida'));
  assert.equal(fridaRequire('minimatch/package.json').version, '11.0.10');
  const { Minimatch } = fridaRequire('minimatch');
  const matcher = new Minimatch('discord*.exe'.toLowerCase());
  const names = ['Discord.exe', 'DiscordCanary.exe', 'notepad.exe'];
  assert.deepEqual(names.filter(name => matcher.match(name.toLowerCase())), names.slice(0, 2));
});

test('patched spawn preserves literal metacharacters without invoking a shell', () => {
  const reaRequire = createRequire(require.resolve('rea-agents/package.json'));
  const spawn = reaRequire('cross-spawn');
  const args = ['space value', 'literal&value', 'quote"inside', 'trailing\\', '%COMPANION_LITERAL_TEST%'];
  const result = spawn.sync(process.execPath, ['-e', 'process.stdout.write(JSON.stringify(process.argv.slice(1)))', '--', ...args], { encoding: 'utf8', shell: false });
  assert.equal(result.error ?? null, null);
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout), args);
});

test('REA bridge uses read-only commands with bounded static analysis', () => {
  const binary = reaArguments('binary', 'C:\\Discord\\Discord.exe');
  assert.equal(binary[0], 'inspect-electron-fuses');
  const asar = reaArguments('asar', 'C:\\Discord\\app.asar');
  assert.equal(asar[0], 'analyze-javascript-application');
  assert.ok(asar.includes('--analysis-timeout-ms'));
  assert.ok(asar.includes('--max-heap-mb'));
  assert.ok(asar.includes('--full-output'));
  assert.ok(!asar.includes('--integrity-policy'));
  assert.doesNotMatch(binary.join(' '), /capture|instrument|setup|--inspect/);
});

test('exact source selection stays inside the ASAR logical namespace', () => {
  const args = reaArguments('asar', 'app.asar', 'splashScreenPreload.js');
  assert.equal(args[args.indexOf('--source-path') + 1], 'splashScreenPreload.js');
  for (const source of ['../profile.json', '/absolute.js', '--help', 'C:/profile.json']) assert.throws(() => reaArguments('asar', 'app.asar', source));
  assert.throws(() => reaArguments('binary', 'Discord.exe', 'file.js'));
});

test('REA evidence keeps artifact identity and limitations without raw payloads', async t => {
  const { base } = await installation(t);
  const report = await diagnoseClient('stable', base);
  const result = await inspectWithRea(report, 'binary', async args => {
    assert.equal(args[0], 'inspect-electron-fuses');
    return { stdout: evidence(), status: 0 };
  });
  assert.equal(result.status, 'observed');
  assert.equal(result.evidenceId, evidenceId);
  assert.equal(result.sha256, digest);
  assert.equal(result.inspectorFlags, 'not_honored');
  assert.ok(result.limitations.some(value => value.includes('Fuse state alone')));
});

test('REA timeout, malformed output, and structured provider errors remain explicit', async t => {
  const { base } = await installation(t);
  const report = await diagnoseClient('stable', base);
  const runners: ReaRunner[] = [
    async () => ({ stdout: 'private output', status: null, failure: 'timeout' }),
    async () => ({ stdout: 'private output', status: null, failure: 'output-limit' }),
    async () => ({ stdout: 'not json: private output', status: 1 }),
    async () => ({ stdout: JSON.stringify({ ok: false, error: { code: 'capability_unavailable', message: 'private output' } }), status: 1 }),
    async () => ({ stdout: JSON.stringify({ ok: true, data: { evidence_id: 'fake', operation: 'inspect_electron_fuses' } }), status: 0 }),
    async () => { throw new Error('private output'); },
  ];
  for (const runner of runners) {
    const result = await inspectWithRea(report, 'binary', runner);
    assert.equal(result.status, 'unavailable');
    assert.doesNotMatch(JSON.stringify(result), /private output/);
  }
});

test('missing artifacts do not invoke REA', async t => {
  const { base, version } = await installation(t);
  await rm(path.join(version, 'resources', 'app.asar'));
  const report = await diagnoseClient('stable', base);
  let called = false;
  const result = await inspectWithRea(report, 'asar', async () => { called = true; return { stdout: '', status: 0 }; });
  assert.equal(result.status, 'unavailable');
  assert.equal(called, false);
});

test('ASAR evidence must match the requested operation', async t => {
  const { base } = await installation(t);
  const report = await diagnoseClient('stable', base);
  const mismatched = await inspectWithRea(report, 'asar', async () => ({ stdout: evidence(), status: 0 }));
  assert.equal(mismatched.status, 'unavailable');
  const matched = await inspectWithRea(report, 'asar', async () => ({ stdout: evidence('analyze_javascript_application'), status: 0 }));
  assert.equal(matched.status, 'observed');
});
