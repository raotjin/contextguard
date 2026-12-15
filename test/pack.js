import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const npm = process.env.npm_execpath;
assert.ok(npm, 'Run via npm run test:pack.');
const temp = mkdtempSync(join(realpathSync.native(tmpdir()), 'contextguard-pack-'));
function run(js, args, cwd) {
  const out = spawnSync(process.execPath, [js, ...args], { cwd, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr || String(out.error));
  return out.stdout;
}

try {
  const [packed] = JSON.parse(run(npm, ['pack', '--json', '--ignore-scripts', '--pack-destination', temp], root));
  const dependency = 'file:' + packed.filename;
  const name = packed.name;
  const manifest = { name: 'contextguard-consumer', version: '1.0.0', private: true, dependencies: { [name]: dependency } };
  const integrity = 'sha512-' + createHash('sha512').update(readFileSync(join(temp, packed.filename))).digest('base64');
  const sourceLock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
  const lock = {
    name: manifest.name, version: manifest.version, lockfileVersion: 3, requires: true,
    packages: {
      ...sourceLock.packages,
      '': { name: manifest.name, version: manifest.version, dependencies: manifest.dependencies },
      ['node_modules/' + name]: {
        ...sourceLock.packages[''], resolved: dependency, integrity
      }
    }
  };
  writeFileSync(join(temp, 'package.json'), JSON.stringify(manifest));
  writeFileSync(join(temp, 'package-lock.json'), JSON.stringify(lock));
  run(npm, ['ci', '--offline', '--ignore-scripts', '--no-audit', '--no-fund'], temp);
  const command = ['exec', '--offline', '--no', '--', 'contextguard'];
  assert.match(run(npm, [...command, '--version'], temp), /^0\.1\.0/);
  writeFileSync(join(temp, 'prompt.md'), 'hello world');
  assert.equal(JSON.parse(run(npm, [...command, 'audit', 'prompt.md', '--json'], temp)).tokens, 2);
  console.log('Packaged contextguard executable passed.');
} finally {
  rmSync(temp, { recursive: true, force: true });
}
