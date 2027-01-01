import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { classifyStartupLog, compareVersions, containsPath, decodeWindowsExitCode, diagnoseClient, regularFileWithin } from './diagnostics';
import { installation } from './test-support';

test('reports missing release metadata and ICU data without exposing logs', async t => {
  const { base, root, version } = await installation(t);
  await rm(path.join(root, 'packages', 'RELEASES'));
  await rm(path.join(version, 'icudtl.dat'));
  await writeFile(path.join(root, 'SquirrelSetup.log'), '42> now> Program: Starting Squirrel Updater: --processStart Discord.exe\n42> DirectoryNotFoundException: missing C:\\Discord\\packages\\RELEASES\nprivate-token-do-not-emit');
  await writeFile(path.join(version, 'debug.log'), 'Invalid file descriptor to ICU data received. private-message-do-not-emit');
  const report = await diagnoseClient('stable', base);
  assert.equal(report.status, 'inspected');
  const codes = report.findings.map(f => f.code);
  for (const code of ['RELEASE_MANIFEST_MISSING', 'ICU_DATA_MISSING', 'UPDATER_RELEASES_NOT_FOUND', 'ICU_DATA_UNAVAILABLE']) assert.ok(codes.includes(code));
  assert.doesNotMatch(JSON.stringify(report), /private-token|private-message/);
});

test('complete fixture has no missing-file findings, without claiming runtime health', async t => {
  const { base } = await installation(t);
  const report = await diagnoseClient('stable', base);
  assert.equal(report.status, 'inspected');
  assert.deepEqual(report.findings, []);
  assert.ok(report.limitations.some(value => value.includes('No processes')));
  assert.equal((await diagnoseClient('ptb', base)).status, 'not-installed');
});

test('version selection is numeric and excludes non-version directories', async t => {
  const { base, root } = await installation(t);
  await mkdir(path.join(root, 'app-1.0.9'));
  await mkdir(path.join(root, 'app-cache'));
  assert.equal((await diagnoseClient('stable', base)).version, '1.0.10');
  assert.ok(compareVersions('app-1.0.10', 'app-1.0.9') > 0);
});

test('each channel uses its own installation executable and logs', async t => {
  const { base } = await installation(t, 'canary');
  const report = await diagnoseClient('canary', base);
  assert.equal(report.client, 'canary');
  assert.deepEqual(report.findings, []);
  assert.equal((await diagnoseClient('stable', base)).status, 'not-installed');
});

test('updater markers from an older launch are not attributed to a newer launch', () => {
  const old = '1> old> Program: Starting Squirrel Updater: --processStart Discord.exe\n1> DirectoryNotFoundException: C:\\Discord\\packages\\RELEASES\n';
  const current = '2> new> Program: Starting Squirrel Updater: --processStart Discord.exe\n2> Launch successful';
  assert.deepEqual(classifyStartupLog(old, 'updater'), ['UPDATER_RELEASES_NOT_FOUND']);
  assert.deepEqual(classifyStartupLog(old + current, 'updater'), []);
});

test('bounded log reads disclose truncation and never emit raw content', async t => {
  const { base, version } = await installation(t);
  await writeFile(path.join(version, 'debug.log'), 'private-data'.repeat(20000) + '\nInvalid file descriptor to ICU data received.');
  const report = await diagnoseClient('stable', base);
  assert.ok(report.findings.some(f => f.code === 'ICU_DATA_UNAVAILABLE'));
  assert.ok(report.limitations.some(value => value.includes('128 KiB')));
  assert.doesNotMatch(JSON.stringify(report), /private-data/);
});

test('installation artifacts may not escape through directory junctions', async t => {
  const { base, root, version } = await installation(t);
  const external = path.join(base, 'external');
  await mkdir(external);
  await writeFile(path.join(external, 'app.asar'), 'not an installation artifact');
  await rm(path.join(version, 'resources'), { recursive: true });
  await symlink(external, path.join(version, 'resources'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(await regularFileWithin(root, path.join(version, 'resources', 'app.asar')), false);
  assert.ok((await diagnoseClient('stable', base)).findings.some(f => f.code === 'APP_ASAR_MISSING'));
  assert.equal(containsPath(root, external), false);
});

test('decodes signed Windows failures without treating an exit code as a root cause', () => {
  assert.equal(decodeWindowsExitCode(-2147483645).hex, '0x80000003');
  assert.equal(decodeWindowsExitCode(-2147483645).name, 'STATUS_BREAKPOINT');
  assert.match(decodeWindowsExitCode(-2147483645).interpretation, /not a diagnosis/);
  assert.equal(decodeWindowsExitCode(-1).name, 'LAUNCHER_FAILURE');
  assert.equal(decodeWindowsExitCode(0xc0000005).name, 'STATUS_ACCESS_VIOLATION');
  assert.throws(() => decodeWindowsExitCode(1.5));
  assert.throws(() => decodeWindowsExitCode(4294967296));
});
