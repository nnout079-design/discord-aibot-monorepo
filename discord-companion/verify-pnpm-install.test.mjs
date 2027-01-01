import assert from 'node:assert/strict';
import test from 'node:test';
import { pnpmDependencyInstallProblems } from './verify-pnpm-install.mjs';

function fixture() {
  const manifest = { dependencies: { library: '1.2.3' }, devDependencies: { alias: 'npm:implementation@4.5.6' } };
  const lock = {
    lockfileVersion: '9.0', settings: { autoInstallPeers: true }, overrides: { minimatch: '11.0.10' },
    importers: { '.': {
      dependencies: { library: { specifier: '1.2.3', version: '1.2.3(peer@1.0.0)' } },
      devDependencies: { alias: { specifier: 'npm:implementation@4.5.6', version: 'implementation@4.5.6' } },
    } },
  };
  const installed = structuredClone(lock);
  const projection = { dependencies: { library: { version: '1.2.3' } }, devDependencies: { alias: { version: '4.5.6' } } };
  const actual = { library: { version: '1.2.3' }, alias: { version: '4.5.6' } };
  return { manifest, lock, installed, projection, actual };
}
const problems = f => pnpmDependencyInstallProblems(f.manifest, f.lock, f.installed, f.projection, f.actual);

test('accepts matching native snapshots and pnpm-parsed aliases and peer references', () => {
  assert.deepEqual(problems(fixture()), []);
});

test('rejects a manifest changed after locking', () => {
  const f = fixture(); f.manifest.dependencies.library = '2.0.0';
  assert.match(problems(f).join('\n'), /manifest specifier/);
});

test('rejects a stale installed snapshot', () => {
  const f = fixture(); f.installed.importers['.'].dependencies.library.version = '1.2.2';
  assert.match(problems(f).join('\n'), /installed snapshot/);
});

test('rejects actual package versions that disagree with matching lock metadata', () => {
  const f = fixture(); f.actual.library.version = '1.2.2';
  assert.match(problems(f).join('\n'), /installed 1.2.2, expected 1.2.3/);
});

test('rejects missing or unreadable packages and missing CLI projections', () => {
  const f = fixture(); f.actual.alias = null; delete f.projection.dependencies.library;
  assert.match(problems(f).join('\n'), /unreadable/);
  assert.match(problems(f).join('\n'), /missing parsed locked version/);
});

test('rejects changed override policy and unsupported or absent lock metadata', () => {
  const f = fixture(); f.installed.overrides.minimatch = '11.0.9'; f.lock.lockfileVersion = '10.0';
  assert.match(problems(f).join('\n'), /overrides differ/);
  assert.match(problems(f).join('\n'), /unsupported pnpm/);
  assert.match(pnpmDependencyInstallProblems(f.manifest, {}, {}, {}, {}).join('\n'), /missing root pnpm importer/);
});
