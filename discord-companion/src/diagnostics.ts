import { lstat, open, readdir, realpath } from 'node:fs/promises';
import * as path from 'node:path';

export const clients = {
  stable: { folder: 'Discord', executable: 'Discord.exe' },
  canary: { folder: 'DiscordCanary', executable: 'DiscordCanary.exe' },
  ptb: { folder: 'DiscordPTB', executable: 'DiscordPTB.exe' },
} as const;
export type Client = keyof typeof clients;
export interface Finding {
  code: string;
  severity: 'error' | 'warning';
  summary: string;
  evidence: string;
  recommendation: string;
}
export interface ClientReport {
  client: Client;
  status: 'inspected' | 'not-installed' | 'unavailable';
  root: string;
  version: string | null;
  directory: string | null;
  findings: Finding[];
  limitations: string[];
}

export function containsPath(root: string, file: string): boolean {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

export async function regularFileWithin(root: string, file: string): Promise<boolean> {
  if (!containsPath(root, file)) return false;
  try {
    if (!(await lstat(file)).isFile()) return false;
    return containsPath(await realpath(root), await realpath(file));
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return false;
    throw error;
  }
}

export function compareVersions(a: string, b: string): number {
  const left = a.replace(/^app-/, '').split('.').map(Number);
  const right = b.replace(/^app-/, '').split('.').map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

export function classifyStartupLog(text: string, source: 'updater' | 'electron'): string[] {
  const latest = source === 'updater' ? text.split(/(?=\d+>[^\r\n]*Program: Starting Squirrel Updater:)/).at(-1)! : text;
  const codes: string[] = [];
  if (/DirectoryNotFoundException[^\r\n]*packages[\\/]RELEASES/i.test(latest)) codes.push('UPDATER_RELEASES_NOT_FOUND');
  if (/Invalid file descriptor to ICU data received|Could not mmap icu data file/i.test(latest)) codes.push('ICU_DATA_UNAVAILABLE');
  if (/Failed to (?:load|deserialize)[^\r\n]*(?:V8 )?snapshot/i.test(latest)) codes.push('V8_SNAPSHOT_UNAVAILABLE');
  if (/GPU process isn.t usable|GPU process exited unexpectedly/i.test(latest)) codes.push('GPU_PROCESS_FAILURE');
  return codes;
}

async function logCodes(root: string, file: string, source: 'updater' | 'electron'): Promise<{ codes: string[]; truncated: boolean }> {
  if (!await regularFileWithin(root, file)) return { codes: [], truncated: false };
  const handle = await open(file, 'r');
  try {
    const size = (await handle.stat()).size;
    const length = Math.min(size, 131072);
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, size - length);
    return { codes: classifyStartupLog(buffer.subarray(0, bytesRead).toString('utf8'), source), truncated: size > length };
  } finally {
    await handle.close();
  }
}

export async function diagnoseClient(client: Client, localAppData: string): Promise<ClientReport> {
  const root = path.resolve(localAppData, clients[client].folder);
  const report: ClientReport = {
    client, root, status: 'inspected', version: null, directory: null, findings: [],
    limitations: [
      'Read-only installation checks; no Discord profile, cookies, messages, tokens, or session storage are inspected.',
      'The highest numeric app-* directory is inspected; this does not prove which release a shortcut or running process selected.',
      'Historical startup-log markers are not proof of the current launch cause. Filesystem findings describe current state.',
      'No processes are launched, stopped, hooked, or modified.',
    ],
  };
  try {
    let entries;
    try { entries = await readdir(root, { withFileTypes: true }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') { report.status = 'not-installed'; return report; }
      throw error;
    }
    const versions = entries.filter(e => e.isDirectory() && /^app-\d+(?:\.\d+)*$/.test(e.name)).map(e => e.name).sort(compareVersions);
    const selected = versions.at(-1);
    if (!selected) {
      report.findings.push({ code: 'NO_VERSION_DIRECTORY', severity: 'error', summary: 'No standard Discord app-* installation directory found.', evidence: 'installation-directory inventory', recommendation: 'Repair using the official installer; do not delete the user profile.' });
      return report;
    }
    report.version = selected.slice(4);
    report.directory = path.join(root, selected);
    if (!containsPath(await realpath(root), await realpath(report.directory))) throw new Error('Installation directory escapes client root');
    const required = [
      [clients[client].executable, 'EXECUTABLE_MISSING', 'Discord executable is missing.'],
      ['icudtl.dat', 'ICU_DATA_MISSING', 'External ICU data is missing; this can prevent Electron from initializing before JavaScript runs.'],
      ['resources/app.asar', 'APP_ASAR_MISSING', 'Packaged application code is missing.'],
    ] as const;
    for (const [relative, code, summary] of required) {
      if (!await regularFileWithin(root, path.join(report.directory, relative))) report.findings.push({ code, severity: 'error', summary, evidence: `${selected}/${relative} is absent or not an admitted regular installation file`, recommendation: 'Repair this channel with the official Discord installer. Do not copy DLL/data files from another Discord version or clear authentication data.' });
    }
    if (await regularFileWithin(root, path.join(root, 'Update.exe')) && !await regularFileWithin(root, path.join(root, 'packages', 'RELEASES'))) {
      report.findings.push({ code: 'RELEASE_MANIFEST_MISSING', severity: 'error', summary: 'Squirrel release manifest is missing; the updater-based launch path may fail.', evidence: 'Update.exe exists but packages/RELEASES is absent or not an admitted regular file', recommendation: 'Repair the installation with the official installer so it regenerates matching release metadata.' });
    }
    for (const [file, source] of [[path.join(root, 'SquirrelSetup.log'), 'updater'], [path.join(report.directory, 'debug.log'), 'electron']] as const) {
      const log = await logCodes(root, file, source);
      for (const code of log.codes) report.findings.push({ code, severity: 'warning', summary: `Known startup marker: ${code}.`, evidence: `${path.relative(root, file)}: recognized marker only; raw log omitted`, recommendation: 'Correlate the marker with current missing-file findings and the latest launch time before selecting a repair.' });
      if (log.truncated) report.limitations.push(`${path.relative(root, file)}: inspected only the final 128 KiB.`);
    }
  } catch {
    report.status = 'unavailable';
    report.limitations.push('Part of the installation could not be inspected safely. Missing evidence must not be interpreted as a healthy client.');
  }
  return report;
}

export function decodeWindowsExitCode(value: number): { hex: string; name: string; interpretation: string } {
  if (!Number.isInteger(value) || value < -2147483648 || value > 4294967295) throw new Error('Exit code must be a signed or unsigned 32-bit integer.');
  const code = value >>> 0;
  const known: Record<number, [string, string]> = {
    0: ['SUCCESS', 'The observed process exited successfully; this alone does not establish that a window opened.'],
    0xffffffff: ['LAUNCHER_FAILURE', 'Generic launcher failure. Correlate with Squirrel startup logs; the code alone does not identify a cause.'],
    0x80000003: ['STATUS_BREAKPOINT', 'A breakpoint/fatal initialization exit. Correlate with native startup diagnostics such as ICU or snapshot errors; this is not a diagnosis by itself.'],
    0xc0000005: ['STATUS_ACCESS_VIOLATION', 'Native invalid-memory access. A faulting-module record or crash dump is needed for attribution.'],
    0xc0000135: ['STATUS_DLL_NOT_FOUND', 'A required runtime library could not be found. Verify the matching installation files.'],
    0xc000007b: ['STATUS_INVALID_IMAGE_FORMAT', 'An executable or dependency has an invalid or incompatible image format.'],
  };
  const [name, interpretation] = known[code] ?? ['UNKNOWN', 'No built-in interpretation; retain the exact exit code for further investigation.'];
  return { hex: `0x${code.toString(16).padStart(8, '0')}`, name, interpretation };
}
