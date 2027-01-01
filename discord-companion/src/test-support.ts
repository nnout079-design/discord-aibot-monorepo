import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { TestContext } from 'node:test';
import { Client, clients } from './diagnostics';

export async function installation(t: TestContext, client: Client = 'stable') {
  const base = await mkdtemp(path.join(tmpdir(), 'discord-companion-test-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = path.join(base, clients[client].folder);
  const version = path.join(root, 'app-1.0.10');
  await mkdir(path.join(version, 'resources'), { recursive: true });
  await mkdir(path.join(root, 'packages'));
  for (const file of [path.join(version, clients[client].executable), path.join(version, 'icudtl.dat'), path.join(version, 'resources', 'app.asar'), path.join(root, 'Update.exe'), path.join(root, 'packages', 'RELEASES')]) await writeFile(file, 'fixture');
  return { base, root, version };
}
