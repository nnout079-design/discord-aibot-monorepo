import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { access, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const home = dirname(fileURLToPath(import.meta.url));
const cache = join(home, '.cache');
const source = join(cache, 'rea-pnpm-source');
const commit = 'fc6867c5145d81031fe7637a56b75e4b720f20c9';
const nodeVersion = '24.22.1';
const nodeSha256 = 'd702daa815eabbff763c7d3808e235cf031cf2ca70211b56847bc72f51e240e5';
const pnpmVersion = '11.29.0';
const crossSpawn = '7.1.2';
const minimatch = '11.0.10';
const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error('Run npm run build:rea --workspace discord-companion.');
if (process.argv.slice(2).some(arg => !['--refresh-lock', '--resume'].includes(arg))) throw new Error('Only --refresh-lock and --resume are supported.');
const refresh = process.argv.includes('--refresh-lock');
const resume = process.argv.includes('--resume');
if (refresh && resume) throw new Error('Choose either --refresh-lock or --resume.');
const env = { ...process.env };
delete env.npm_config_workspace;
delete env.npm_config_workspaces;
let node = process.execPath;
const run = (command, args, cwd = source) => {
  const result = spawnSync(command, args, { cwd, env, stdio: 'inherit', shell: false });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed with status ${result.status}.`);
};
await mkdir(cache, { recursive: true });
try {
  await access(source);
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  run('git', ['clone', '--depth', '1', '--branch', 'rea-agents-7.0.0', 'https://github.com/morluto/rea.git', source], cache);
}
const gitText = args => execFileSync('git', args, { cwd: source, encoding: 'utf8' });
if (gitText(['rev-parse', 'HEAD']).trim() !== commit) throw new Error('REA source does not match the admitted upstream commit.');
const unexpected = gitText(['diff', '--name-only']).trim().split(/\r?\n/).filter(name => name && !['package.json', 'scripts/check-dependency-install.mjs'].includes(name));
if (unexpected.length) throw new Error('REA checkout contains unrelated tracked changes; preserve and review them before building.');
if ((await readFile(join(source, '.nvmrc'), 'utf8')).trim() !== nodeVersion) throw new Error('Unexpected REA source Node pin.');
if (process.versions.node !== nodeVersion) {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error(`Run this builder under Node ${nodeVersion}; automatic isolated bootstrap supports Windows x64 only.`);
  node = join(cache, `node-v${nodeVersion}`, 'node.exe');
  await mkdir(dirname(node), { recursive: true });
  let bytes;
  try { bytes = await readFile(node); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (!bytes) {
    const response = await fetch(`https://nodejs.org/dist/v${nodeVersion}/win-x64/node.exe`);
    if (!response.ok) throw new Error(`Pinned Node download failed with HTTP ${response.status}.`);
    bytes = Buffer.from(await response.arrayBuffer());
    if (createHash('sha256').update(bytes).digest('hex') !== nodeSha256) throw new Error('Downloaded Node checksum does not match the official pinned checksum.');
    await writeFile(node, bytes, { flag: 'wx' });
  }
  if (createHash('sha256').update(bytes).digest('hex') !== nodeSha256) throw new Error('Cached Node checksum mismatch; no binary was executed.');
}
const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') ?? 'PATH';
env[pathKey] = `${dirname(node)}${delimiter}${env[pathKey] ?? ''}`;
env.npm_node_execpath = node;
const manifestPath = join(source, 'package.json');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
if (manifest.version !== '7.0.0' || !['7.0.6', crossSpawn].includes(manifest.dependencies['cross-spawn'])) throw new Error('Unexpected REA dependency baseline.');
manifest.private = true;
manifest.packageManager = `pnpm@${pnpmVersion}`;
manifest.discordCompanionBuild = { upstreamCommit: commit, nodeVersion, pnpmVersion, crossSpawn, fridaMinimatch: minimatch };
manifest.dependencies['cross-spawn'] = crossSpawn;
manifest.devDependencies['@pnpm/dependency-path'] = '1001.1.11';
const overrides = {};
for (const [owner, value] of Object.entries(manifest.overrides ?? {})) {
  const entries = typeof value === 'string' ? [[owner, value]] : Object.entries(value).map(([name, spec]) => [`${owner}>${name}`, spec]);
  for (const [selector, spec] of entries) {
    if (typeof spec !== 'string') throw new Error(`Unsupported override shape for ${selector}.`);
    overrides[selector] = selector === 'minimatch' || selector.endsWith('>minimatch') ? minimatch : spec;
  }
}
overrides['cross-spawn'] = crossSpawn;
overrides.minimatch = minimatch;
await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
await writeFile(join(source, 'pnpm-workspace.yaml'), `${JSON.stringify({ packages: [], pmOnFail: 'error', engineStrict: true, minimumReleaseAge: 10080, overrides }, null, 2)}\n`);
const checkerPath = join(source, 'scripts/check-dependency-install.mjs');
const original = gitText(['show', `${commit}:scripts/check-dependency-install.mjs`]).replace(/\r\n/g, '\n');
const entry = 'if (process.argv[1] === fileURLToPath(import.meta.url)) await main();';
if (!original.includes(entry)) throw new Error('Unexpected upstream dependency verifier entry point.');
const patched = original.replace(entry, `if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const manifest = await readJson(resolve(process.cwd(), "package.json"));
  if (manifest.packageManager?.startsWith("pnpm@")) {
    const { main: checkPnpm } = await import("./check-pnpm-dependency-install.mjs");
    await checkPnpm();
  } else await main();
}`);
const current = (await readFile(checkerPath, 'utf8')).replace(/\r\n/g, '\n');
if (current !== original && current !== patched) throw new Error('Upstream dependency verifier contains unrelated edits.');
await writeFile(checkerPath, patched);
await copyFile(join(home, 'verify-pnpm-install.mjs'), join(source, 'scripts/check-pnpm-dependency-install.mjs'));
const tools = join(cache, 'pnpm-toolchain');
await mkdir(tools, { recursive: true });
await writeFile(join(tools, 'package.json'), `${JSON.stringify({ name: 'rea-companion-build-tools', private: true, dependencies: { pnpm: pnpmVersion } }, null, 2)}\n`);
const pnpmCli = join(tools, 'node_modules/pnpm/bin/pnpm.mjs');
let installedVersion;
try { installedVersion = JSON.parse(await readFile(resolve(dirname(pnpmCli), '../package.json'), 'utf8')).version; }
catch (error) { if (error.code !== 'ENOENT') throw error; }
if (installedVersion !== pnpmVersion) run(node, [npmCli, 'install', '--prefix', tools, '--workspaces=false', '--ignore-scripts'], tools);
if (JSON.parse(await readFile(resolve(dirname(pnpmCli), '../package.json'), 'utf8')).version !== pnpmVersion) throw new Error('Unexpected pnpm CLI identity.');
env[pathKey] = `${join(tools, 'node_modules/.bin')}${delimiter}${env[pathKey]}`;
const pnpm = args => run(node, [pnpmCli, '--dir', source, ...args]);
const snapshot = join(home, 'rea-pnpm-lock.yaml');
let locked = false;
if (!refresh && !resume) {
  try { await copyFile(snapshot, join(source, 'pnpm-lock.yaml')); locked = true; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
if (refresh) {
  const backups = join(cache, 'lock-backups');
  await mkdir(backups, { recursive: true });
  try { await copyFile(join(source, 'pnpm-lock.yaml'), join(backups, `${randomUUID()}.yaml`)); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
if (!resume) {
  if (!locked) pnpm(['install', '--lockfile-only', '--ignore-scripts', '--no-frozen-lockfile']);
  pnpm(['install', '--frozen-lockfile', '--ignore-scripts']);
}
pnpm(['audit']);
if (process.platform === 'win32') {
  const nativeBuild = join(source, 'native/windows/build');
  let present = true;
  try { await access(join(nativeBuild, 'manifest.json')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; present = false; }
  if (!present) {
    const integrity = 'aIQx6EVG94lYF0B6CR9LZY0Su+rfhekljIgEdCrAvB/YwIeL9heJYgDDXvKn/2XIbuggNLAs512JmWmAodGMng==';
    const response = await fetch('https://registry.npmjs.org/-/npm/v1/attestations/rea-agents@7.0.0');
    if (!response.ok) throw new Error(`Could not establish native source provenance: HTTP ${response.status}.`);
    const attestations = await response.json();
    const statement = attestations.attestations?.filter(a => a.predicateType === 'https://slsa.dev/provenance/v1')
      .map(a => JSON.parse(Buffer.from(a.bundle.dsseEnvelope.payload, 'base64').toString()))
      .find(a => a.subject?.some(s => s.name === 'pkg:npm/rea-agents@7.0.0' && s.digest?.sha512 === Buffer.from(integrity, 'base64').toString('hex')));
    if (!statement?.predicate?.buildDefinition?.resolvedDependencies?.some(d => d.uri?.startsWith('git+https://github.com/morluto/rea@') && d.digest?.gitCommit === commit)) {
      throw new Error('Published native artifact source contract is not established for this commit.');
    }
    const upstream = join(cache, 'upstream-native-7.0.0');
    await mkdir(upstream, { recursive: true });
    run(node, [npmCli, 'pack', 'rea-agents@7.0.0', '--ignore-scripts', '--silent', '--pack-destination', upstream], tools);
    const archive = join(upstream, 'rea-agents-7.0.0.tgz');
    if (createHash('sha512').update(await readFile(archive)).digest('base64') !== integrity) throw new Error('Native donor archive integrity mismatch.');
    const members = ['manifest.json', 'rea-windows-x64.node'].map(name => `package/native/windows/build/${name}`);
    run('tar', ['-xzf', 'rea-agents-7.0.0.tgz', ...members], upstream);
    await mkdir(nativeBuild, { recursive: true });
    for (const name of ['manifest.json', 'rea-windows-x64.node']) await copyFile(join(upstream, 'package/native/windows/build', name), join(nativeBuild, name));
  }
  pnpm(['run', 'verify:windows-native:artifact']);
}
pnpm(['run', 'prepack']);
pnpm(['--ignore-scripts', 'pack', '--pack-destination', cache]);
await copyFile(join(source, 'pnpm-lock.yaml'), snapshot);
console.log(`Built patched REA from ${commit}: ${join(cache, 'rea-agents-7.0.0.tgz')}`);
