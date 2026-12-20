import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/wasm_release_notes.sh', import.meta.url));

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'wasm-notes-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'wasm'));
  return dir;
}

test('table lists the size and SHA-256 of each WASM and the sums file verifies', (t) => {
  const dir = tempDir(t);
  const wasm = join(dir, 'wasm');
  const sums = join(dir, 'SHA256SUMS');
  const files = {
    'bulk_payment_v0.0.1.wasm': Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]),
    'orgusd_v0.0.1.wasm': Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 10, 13, 0xff]),
  };
  for (const [name, bytes] of Object.entries(files)) writeFileSync(join(wasm, name), bytes);
  writeFileSync(join(wasm, 'notes.txt'), 'not a contract');

  const output = execFileSync('bash', [script, wasm, sums], { encoding: 'utf8' });
  assert.match(output, /\| Artifact \| Size \(bytes\) \| SHA-256 \|\n\|---\|---:\|---\|\n/);
  for (const [name, bytes] of Object.entries(files)) {
    const hash = createHash('sha256').update(bytes).digest('hex');
    assert.ok(output.includes(`| \`${name}\` | ${bytes.length} | \`${hash}\` |`));
  }
  assert.doesNotMatch(output, /notes\.txt/);

  execFileSync('sha256sum', ['--check', '--strict', sums], { cwd: wasm, stdio: 'pipe' });
});

test('missing or empty WASM files fail instead of producing partial notes', (t) => {
  const dir = tempDir(t);
  const wasm = join(dir, 'wasm');
  assert.equal(spawnSync('bash', [script, wasm]).status, 1);
  writeFileSync(join(wasm, 'orgusd.wasm'), '');
  assert.equal(spawnSync('bash', [script, wasm]).status, 1);
});

test('the release workflow builds and checksums every production contract', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const workflow = read('../.github/workflows/contract-release.yml');
  const expected = read('../scripts/verify_contract.sh')
    .match(/ALL_CONTRACTS=\(([^)]*)\)/)[1]
    .trim()
    .split(/\s+/)
    .sort();

  const matrix = workflow.match(/package:\n((?:\s+- \w+\n)+)/)[1].match(/\w+/g).sort();
  const packages = workflow.match(/PACKAGES: >-\n([\s\S]*?)\n\s+run:/)[1].trim().split(/\s+/).sort();
  assert.deepEqual(matrix, expected);
  assert.deepEqual(packages, expected);
});
