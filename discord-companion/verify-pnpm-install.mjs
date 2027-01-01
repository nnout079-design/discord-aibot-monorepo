import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const groups = ['dependencies', 'devDependencies'];
const remediation = 'Run the pinned pnpm install --frozen-lockfile --ignore-scripts, then retry.';
const readJson = async path => JSON.parse(await readFile(path, 'utf8'));

export function pnpmDependencyInstallProblems(manifest, rootLock, installedLock, projection, actual) {
  const problems = [];
  if (String(rootLock?.lockfileVersion) !== '9.0') problems.push('unsupported pnpm lockfile dialect');
  if (installedLock?.lockfileVersion !== rootLock?.lockfileVersion) problems.push('installed lockfile dialect differs');
  for (const field of ['settings', 'overrides']) {
    if (!isDeepStrictEqual(rootLock?.[field], installedLock?.[field])) problems.push(`installed ${field} differ from the frozen lock`);
  }
  const expectedImporter = rootLock?.importers?.['.'];
  const installedImporter = installedLock?.importers?.['.'];
  if (!expectedImporter || !installedImporter) return [...problems, 'missing root pnpm importer'];
  for (const group of groups) {
    for (const [name, specifier] of Object.entries(manifest[group] ?? {}).sort()) {
      const expected = expectedImporter[group]?.[name];
      if (expected?.specifier !== specifier) problems.push(`${name}: manifest specifier differs from the lock`);
      if (!expected || !isDeepStrictEqual(expected, installedImporter[group]?.[name])) problems.push(`${name}: installed snapshot differs from the lock`);
      const version = projection?.[group]?.[name]?.version;
      if (typeof version !== 'string') problems.push(`${name}: missing parsed locked version from pnpm`);
      else if (actual[name]?.version !== version) problems.push(`${name}: installed ${actual[name]?.version ?? 'unreadable'}, expected ${version}`);
    }
  }
  return problems;
}

export async function main(root = process.cwd()) {
  try {
    const manifest = await readJson(resolve(root, 'package.json'));
    const version = manifest.packageManager?.match(/^pnpm@([0-9]+\.[0-9]+\.[0-9]+)$/)?.[1];
    if (!version || !process.env.npm_config_user_agent?.startsWith(`pnpm/${version} `) || !process.env.npm_execpath) {
      throw new Error('Invoke this verifier through the source package’s pinned pnpm runtime.');
    }
    const requireFromRoot = createRequire(resolve(root, 'package.json'));
    const { parse } = requireFromRoot('yaml');
    const [rootLock, installedLock] = await Promise.all([
      readFile(resolve(root, 'pnpm-lock.yaml'), 'utf8').then(parse),
      readFile(resolve(root, 'node_modules/.pnpm/lock.yaml'), 'utf8').then(parse),
    ]);
    const { parse: parseDependencyPath, refToRelative } = requireFromRoot('@pnpm/dependency-path');
    const projection = {};
    for (const group of groups) {
      projection[group] = {};
      for (const name of Object.keys(manifest[group] ?? {})) {
        const reference = rootLock?.importers?.['.']?.[group]?.[name]?.version;
        const relative = typeof reference === 'string' ? refToRelative(reference, name) : null;
        projection[group][name] = relative === null ? {} : parseDependencyPath(relative);
      }
    }
    const names = [...new Set(groups.flatMap(group => Object.keys(manifest[group] ?? {})))];
    const actual = Object.fromEntries(await Promise.all(names.map(async name => [name,
      await readJson(resolve(root, 'node_modules', name, 'package.json')).catch(() => null),
    ])));
    const problems = pnpmDependencyInstallProblems(manifest, rootLock, installedLock, projection, actual);
    if (problems.length) throw new Error(problems.join('\n'));
  } catch (error) {
    process.stderr.write(`Could not verify the pnpm installation: ${error.message}\n${remediation}\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
