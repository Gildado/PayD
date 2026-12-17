import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

for (const name of ['orgusd', 'cross_asset_payment']) {
  const read = (path) =>
    readFileSync(new URL(`../contracts/${name}/${path}`, import.meta.url), 'utf8');
  const section = read('README.md').split('## Invariants & Threat Model')[1].split('\n## ')[0];
  const part = (heading) => section.split(`### ${heading}\n`)[1].split('\n### ')[0];
  const rows = (text) => text.split('\n').filter((line) => /^\| (?!#|Role |-)/.test(line) && !line.startsWith('|---'));

  test(`${name}: roles table lists exactly the contract's entry points`, () => {
    const contract = read('src/lib.rs').split('#[contractimpl]')[1].split('\n}\n')[0];
    const actual = [...contract.matchAll(/^ {4}pub fn (\w+)/gm)].map((m) => m[1]).sort();
    const listed = rows(part('Roles'))
      .flatMap((row) => [...row.split(' | ')[1].matchAll(/`(\w+)`/g)].map((m) => m[1]))
      .sort();
    assert.ok(actual.length > 0);
    assert.deepEqual(listed, actual);
  });

  test(`${name}: every invariant links to an existing test or is marked untested`, () => {
    const invariants = rows(part('Invariants'));
    assert.ok(invariants.length > 0);
    for (const row of invariants) {
      const links = [...row.matchAll(/\[`(test_\w+)`\]\((src\/\w+\.rs)\)/g)];
      assert.ok(links.length > 0 || row.includes('*Untested*'), row);
      for (const [, fn, file] of links) {
        assert.ok(read(file).includes(`fn ${fn}(`), `${file} has no ${fn}`);
      }
    }
  });
}
