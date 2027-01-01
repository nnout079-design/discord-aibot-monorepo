import { execFile } from 'node:child_process';
import * as path from 'node:path';
import { ClientReport, clients, regularFileWithin } from './diagnostics';

export type Artifact = 'binary' | 'asar';
export interface RunResult {
  stdout: string;
  status: number | null;
  failure?: 'timeout' | 'output-limit' | 'unavailable';
}
export type ReaRunner = (args: string[]) => Promise<RunResult>;
export interface ReaInspection {
  status: 'observed' | 'unavailable';
  artifact: Artifact;
  sourcePath?: string;
  evidenceId?: string;
  operation?: string;
  sha256?: string;
  inspectorFlags?: 'not_honored' | 'honored' | 'unknown';
  reason?: string;
  limitations: string[];
}

export function reaArguments(artifact: Artifact, target: string, sourcePath?: string): string[] {
  if (sourcePath !== undefined && (artifact !== 'asar' || !/^[a-zA-Z0-9_][a-zA-Z0-9_./-]{0,255}$/.test(sourcePath) || sourcePath.split('/').includes('..'))) throw new Error('Source path must be an exact relative ASAR member.');
  const command = artifact === 'binary' ? 'inspect-electron-fuses' : 'analyze-javascript-application';
  const limits = artifact === 'asar' ? ['--analysis-timeout-ms', sourcePath ? '30000' : '15000', '--max-heap-mb', '256', '--max-semantic-nodes', '10000'] : [];
  const source = sourcePath ? ['--source-path', sourcePath] : [];
  return [command, target, ...limits, ...source, '--format', 'json', '--full-output', '--filter-output', 'evidence_id,operation,subject.digest.sha256,confidence,normalized_result.runtime_implications,limitations'];
}

export const runRea: ReaRunner = async args => {
  let script: string;
  try { script = path.join(path.dirname(require.resolve('rea-agents/package.json')), 'scripts', 'rea.mjs'); }
  catch { return { stdout: '', status: null, failure: 'unavailable' }; }
  return new Promise(resolve => {
    execFile(process.execPath, [script, ...args], { timeout: 90000, maxBuffer: 524288, windowsHide: true, encoding: 'utf8' }, (error, stdout) => {
      const failure = error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? 'output-limit' : error?.killed ? 'timeout' : undefined;
      resolve({ stdout: failure ? '' : stdout, status: error ? 1 : 0, failure });
    });
  });
};

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

export async function inspectWithRea(report: ClientReport, artifact: Artifact, runner: ReaRunner = runRea, sourcePath?: string): Promise<ReaInspection> {
  const limitations = ['Static inspection only; this does not observe execution or prove the cause of a crash.', 'No debugger attachment, process capture, fuse changes, or client injection is performed.'];
  const unavailable = (reason: string): ReaInspection => ({ status: 'unavailable', artifact, reason, limitations });
  if (report.status !== 'inspected' || !report.directory) return unavailable('No admitted installation version is available.');
  const target = path.join(report.directory, artifact === 'binary' ? clients[report.client].executable : 'resources/app.asar');
  try {
    if (!await regularFileWithin(report.root, target)) return unavailable('The requested artifact is missing or outside the admitted installation.');
    const result = await runner(reaArguments(artifact, target, sourcePath));
    if (result.failure) return unavailable(`REA ${result.failure}; no raw process output is retained.`);
    let envelope: unknown;
    try { envelope = JSON.parse(result.stdout); }
    catch { return unavailable('REA returned no valid JSON evidence.'); }
    if (!record(envelope)) return unavailable('REA returned an invalid evidence envelope.');
    if (envelope.ok !== true || result.status !== 0 || !record(envelope.data)) {
      const error = record(envelope.error) ? envelope.error : {};
      const code = typeof error.code === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(error.code) ? error.code : 'unknown_failure';
      return unavailable(`REA reported ${code}; no raw error payload is retained.`);
    }
    const data = envelope.data;
    const operation = artifact === 'binary' ? 'inspect_electron_fuses' : 'analyze_javascript_application';
    if (typeof data.evidence_id !== 'string' || !/^ev_[a-f0-9]{64}$/.test(data.evidence_id) || data.operation !== operation) return unavailable('REA evidence identity or operation did not match the request.');
    const digest = record(data.subject) && record(data.subject.digest) ? data.subject.digest.sha256 : undefined;
    if (typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) return unavailable('REA did not return an admitted artifact digest.');
    if (Array.isArray(data.limitations)) {
      limitations.push(...data.limitations.filter((item): item is string => typeof item === 'string').slice(0, 20).map(item => item.slice(0, 1000)));
      if (data.limitations.length > 20) limitations.push('Provider limitation list truncated to 20 entries.');
    }
    const normalized = record(data.normalized_result) ? data.normalized_result : {};
    const implications = Array.isArray(normalized.runtime_implications) ? normalized.runtime_implications : [];
    const inspector = implications.find(item => record(item) && item.subject === 'node_cli_inspect_arguments');
    const inspectorFlags = record(inspector) && ['not_honored', 'honored'].includes(String(inspector.outcome)) ? inspector.outcome as 'not_honored' | 'honored' : 'unknown';
    if (artifact === 'asar') limitations.push('Only identity and evidence metadata are projected. Full source analysis requires rerunning REA directly; the companion does not persist full Evidence.');
    return { status: 'observed', artifact, sourcePath, evidenceId: data.evidence_id, operation, sha256: digest, inspectorFlags: artifact === 'binary' ? inspectorFlags : undefined, limitations };
  } catch {
    return unavailable('REA or filesystem inspection failed; no sensitive process output is retained.');
  }
}
