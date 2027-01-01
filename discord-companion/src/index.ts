import { parseArgs } from 'node:util';
import { clients, Client, diagnoseClient, decodeWindowsExitCode } from './diagnostics';
import { Artifact, inspectWithRea } from './rea';

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { client: { type: 'string', default: 'all' }, artifact: { type: 'string', default: 'binary' }, 'source-path': { type: 'string' }, 'exit-code': { type: 'string' }, help: { type: 'boolean', short: 'h' } },
  });
  if (values.help) {
    console.log('discord-companion: read-only Windows Discord diagnostics\n\nCommands:\n  diagnose [--client stable|canary|ptb|all]\n  inspect --client stable|canary|ptb [--artifact binary|asar] [--source-path exact/member.js]\n  explain --exit-code <signed decimal or hexadecimal Windows exit code>\n\nNo credentials, profile storage, chat data, process injection, or automatic repair.\nREA inspection uses the pinned local rea-agents CLI and does not execute Discord.');
    return;
  }
  const command = positionals[0] ?? 'diagnose';
  if (positionals.length > 1 || !['diagnose', 'inspect', 'explain'].includes(command)) throw new Error('Use diagnose, inspect, or explain. See --help.');
  if (command === 'explain') {
    if (!values['exit-code'] || !/^(?:-?\d+|0x[\da-f]{1,8})$/i.test(values['exit-code'])) throw new Error('Provide --exit-code as a signed decimal or hexadecimal 32-bit value.');
    console.log(JSON.stringify({ suppliedExitCode: values['exit-code'], ...decodeWindowsExitCode(Number(values['exit-code'])), evidence: 'Caller-supplied code, not a captured launch.' }, null, 2));
    return;
  }
  if (process.platform !== 'win32') throw new Error('Installed-client discovery currently supports Windows only. No profile or process was changed.');
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) throw new Error('LOCALAPPDATA is not available; no installation roots were guessed.');
  const selected = values.client!;
  if (selected !== 'all' && !Object.hasOwn(clients, selected)) throw new Error('Client must be stable, canary, ptb, or all.');
  if (!['binary', 'asar'].includes(values.artifact!)) throw new Error('Artifact must be binary or asar.');
  if (command === 'inspect' && selected === 'all') throw new Error('Select exactly one client for REA inspection.');
  const names = selected === 'all' ? Object.keys(clients) as Client[] : [selected as Client];
  const reports = [];
  for (const name of names) {
    const report = await diagnoseClient(name, localAppData);
    reports.push(command === 'inspect' ? { ...report, rea: await inspectWithRea(report, values.artifact as Artifact, undefined, values['source-path']) } : report);
  }
  console.log(JSON.stringify({ schemaVersion: 1, observedAt: new Date().toISOString(), reports }, null, 2));
  if (reports.some(report => report.status === 'unavailable' || report.findings.some(f => f.severity === 'error') || 'rea' in report && report.rea.status === 'unavailable')) process.exitCode = 1;
}

main().catch(() => {
  console.error('Discord companion could not complete the requested operation. Check arguments with --help, installation access, Node version, and the pinned REA dependency. No raw log or credential data was emitted.');
  process.exitCode = 1;
});
