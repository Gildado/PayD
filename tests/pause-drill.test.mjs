import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/pause_drill.sh', import.meta.url));
const bulk = `C${'A'.repeat(55)}`;
const split = `C${'B'.repeat(55)}`;
const both = ['--contract', `bulk_payment=${bulk}`, '--contract', `revenue_split=${split}`];

// Stand-in for the Stellar CLI: keeps each contract's paused flag in a file and
// logs every call. FAIL_SET=<id>:<bool> makes that transaction fail without any
// effect; TIMEOUT_SET does the same but the transaction still lands.
const fakeStellar = `#!/usr/bin/env bash
echo "$*" >> "$STATE_DIR/calls.log"
args=("$@")
for ((i = 0; i < $#; i++)); do
  [[ "\${args[$i]}" == --id ]] && id="\${args[$((i + 1))]}"
done
last="\${args[-1]}"
if [[ "$*" == *" set_paused "* ]]; then
  [[ "\${FAIL_SET:-}" == "$id:$last" ]] && exit 1
  echo "$last" > "$STATE_DIR/$id"
  [[ "\${TIMEOUT_SET:-}" == "$id:$last" ]] && exit 1
else
  # FLAKY_READ=1 makes the very first read fail, like an overloaded RPC node.
  if [[ -n "\${FLAKY_READ:-}" && ! -e "$STATE_DIR/flaked" ]]; then touch "$STATE_DIR/flaked"; exit 1; fi
  cat "$STATE_DIR/$id" 2>/dev/null || echo false
fi
exit 0
`;

function run(t, args, { env = {}, paused = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pause-drill-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'stellar'), fakeStellar);
  chmodSync(join(dir, 'stellar'), 0o755);
  for (const id of paused) writeFileSync(join(dir, id), 'true\n');

  const result = spawnSync('bash', [script, '--source-account', 'drill-admin', ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${dir}${delimiter}${process.env.PATH}`,
      STATE_DIR: dir,
      PAUSE_DRILL_READ_ATTEMPTS: '2',
      PAUSE_DRILL_READ_DELAY: '0',
      ...env,
    },
  });
  const read = (name) =>
    existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8').trim() : '';
  return { ...result, dir, read };
}

test('dry-run prints every command and never calls the Stellar CLI', (t) => {
  const result = run(t, [...both, '--dry-run']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.read('calls.log'), '');
  for (const id of [bulk, split]) {
    for (const paused of ['true', 'false']) {
      assert.ok(
        result.stderr.includes(`--id ${id} --send yes -- set_paused --paused ${paused}`),
        `missing set_paused ${paused} for ${id}`
      );
    }
  }
});

test('drill pauses then unpauses every contract and reports each step', (t) => {
  const result = run(t, both);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.read(bulk), 'false');
  assert.equal(result.read(split), 'false');
  assert.equal(result.stdout.match(/\| PASS \|/g)?.length, 4);

  const writes = result
    .read('calls.log')
    .split('\n')
    .filter((line) => line.includes('set_paused'))
    .map((line) => line.split(' ').at(-1));
  assert.deepEqual(writes, ['true', 'true', 'false', 'false']);
});

test('drill refuses to run over a contract that is already paused', (t) => {
  const result = run(t, both, { paused: [split] });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /revenue_split is already paused/);
  assert.doesNotMatch(result.read('calls.log'), /set_paused/);
});

test('a failed pause is reported and the other contracts are still drilled', (t) => {
  const result = run(t, both, { env: { FAIL_SET: `${bulk}:true` } });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /bulk_payment.*\| pause \| FAIL \|/);
  assert.match(result.stdout, /revenue_split.*\| pause \| PASS/);
  assert.equal(result.read(split), 'false');
  assert.doesNotMatch(result.stderr, /may still be PAUSED/);
});

test('a transaction that times out but lands counts as paused', (t) => {
  const result = run(t, both, { env: { TIMEOUT_SET: `${bulk}:true` } });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /transaction not confirmed, checking is_paused/);
  assert.match(result.stdout, /bulk_payment.*\| pause \| PASS \|/);
});

test('status retries a read that fails once', (t) => {
  const result = run(t, ['--action', 'status', ...both], { env: { FLAKY_READ: '1' } });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.match(/paused=false/g)?.length, 2);
});

test('a contract left paused is called out with the argument needed to recover it', (t) => {
  const result = run(t, both, { env: { FAIL_SET: `${split}:false` } });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /may still be PAUSED/);
  assert.ok(result.stderr.includes(`--contract revenue_split=${split}`));
  assert.ok(!result.stderr.split('PAUSED')[1].includes(bulk));
});

test('contracts file, status action and report file work together', (t) => {
  const setup = mkdtempSync(join(tmpdir(), 'pause-drill-config-'));
  t.after(() => rmSync(setup, { recursive: true, force: true }));
  const file = join(setup, 'contracts.env');
  const report = join(setup, 'report.md');
  writeFileSync(file, `# testnet\nbulk_payment=${bulk}\n\nrevenue_split=${split} # splits`);

  const result = run(
    t,
    ['--action', 'status', '--contracts-file', file, '--report', report],
    { paused: [split] }
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /bulk_payment.*paused=false/);
  assert.match(result.stdout, /revenue_split.*paused=true/);
  assert.equal(readFileSync(report, 'utf8'), result.stdout);
});

test('unsafe or invalid arguments are rejected before any call is made', (t) => {
  const cases = [
    [[...both, '--network', 'mainnet'], /not a test network/],
    [[...both, '--source-account', `S${'A'.repeat(55)}`], /not a secret key/],
    [['--contract', `orgusd=${bulk}`], /'orgusd' has no set_paused entrypoint/],
    [['--contract', 'bulk_payment=CABC123'], /not a valid contract ID/],
    [[...both, ...both], /listed twice/],
    [[], /no contracts given/],
  ];
  for (const [args, message] of cases) {
    const result = run(t, args);
    assert.equal(result.status, 2, args.join(' '));
    assert.match(result.stderr, message);
    assert.equal(result.read('calls.log'), '');
  }
});

test('the pausable list matches the contracts that expose set_paused', () => {
  const list = readFileSync(script, 'utf8').match(/PAUSABLE_CONTRACTS=\(([^)]*)\)/)[1];
  const listed = list.trim().split(/\s+/);
  const verify = readFileSync(new URL('../scripts/verify_contract.sh', import.meta.url), 'utf8');
  const all = verify.match(/ALL_CONTRACTS=\(([^)]*)\)/)[1].trim().split(/\s+/);
  const pausable = all.filter((name) =>
    /pub fn set_paused\(/.test(
      readFileSync(new URL(`../contracts/${name}/src/lib.rs`, import.meta.url), 'utf8')
    )
  );
  assert.deepEqual(listed.sort(), pausable.sort());
});
