import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, writeFileSync, symlinkSync, rmSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const run = (args, input, cwd) => spawnSync(process.execPath, [cli, ...args], { input, cwd, encoding: 'utf8' });
const bundle = segments => JSON.stringify({ version: 1, segments });
const report = output => JSON.parse(output.stdout);
const viaBundle = (command, segments, ...options) => run([command, '-', '--format', 'bundle', ...options], bundle(segments));
const literal = (id, text, required = true, priority = 0) => ({ id, text, required, priority });

function fixture(t) {
  const dir = mkdtempSync(join(realpathSync.native(tmpdir()), 'contextguard-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('token counts reflect exact text in both encodings and treat special spellings as text', () => {
  for (const name of ['o200k_base', 'cl100k_base', 'o200k_harmony']) {
    const out = run(['audit', '-', '--encoding', name, '--json'], 'hello world');
    assert.equal(out.status, 0, out.stderr);
    assert.equal(report(out).tokens, 2);
    assert.equal(report(out).encoding, name);
    assert.ok(report(run(['audit', '-', '--encoding', name, '--json'], '<|endoftext|>')).tokens > 1);
  }
  assert.notEqual(report(run(['audit', '-', '--encoding', 'cl100k_base', '--json'], 'こんにちは世界')).tokens,
    report(run(['audit', '-', '--encoding', 'o200k_base', '--json'], 'こんにちは世界')).tokens);
});

test('plain text audit ranks sections, ignores fenced headings, finds repeat lines, and hides text', () => {
  const secret = 'fixture content which must stay out of reports';
  const raw = '# First\r\n\r\n' + secret + '\r\n\r\n' +
    '~~~js\r\n## fenced heading\r\n~~~\r\n# Second\r\n\r\n' + secret + '\r\n';
  const out = run(['audit', '-', '--threshold', '1', '--json'], raw);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(report(out).segments.length, 2);
  assert.deepEqual(report(out).segments.map(s => s.lines), [[1, 7], [8, 10]]);
  assert.deepEqual(report(out).findings.repeatedParagraphs[0].startLines, [3, 10]);
  assert.equal(report(out).findings.oversized.length, 2);
  assert.ok(!out.stdout.includes(secret));
  const trim = run(['trim', '-', '--budget', '1000'], raw);
  assert.equal(trim.status, 0, trim.stderr);
  assert.equal(trim.stdout, raw);
});

test('plan uses priority and reserve, emits original order, and counts the whole result', () => {
  const first = 'Keep exactly: café.';
  const favored = 'use this';
  const last = 'Final requirement.';
  const expected = [first, favored, last].join('\n\n');
  const expectedTokens = report(run(['audit', '-', '--json'], expected)).tokens;
  const segments = [
    { id: 'first', text: first }, literal('less-useful', 'another item', false, 1),
    literal('favored', favored, false, 100), literal('large', 'Noise. '.repeat(400), false, 99),
    literal('last', last)
  ];
  const options = ['--budget', String(expectedTokens + 12), '--reserve', '12'];
  const output = viaBundle('plan', segments, ...options, '--json');
  assert.equal(output.status, 0, output.stderr);
  assert.deepEqual(report(output).segments.map(s => s.decision), ['required', 'budget', 'optional-kept', 'budget', 'required']);
  assert.equal(report(output).outputTokens, expectedTokens);
  assert.ok(report(output).savedTokens > 0);
  assert.equal(viaBundle('trim', segments, ...options).stdout, expected);
  assert.equal(viaBundle('plan', segments, ...options, '--json').stdout, output.stdout);
});

test('dedupe is opt-in and does not remove any required repeats', () => {
  const a = literal('a', 'identical required text');
  const b = literal('b', a.text);
  const c = literal('c', a.text, false);
  const d = literal('d', 'optional repeat', false, 2);
  const e = literal('e', d.text, false, 5);
  const X = [a,b,c,d,e];
  const options = ['--budget', '1000'];
  assert.equal(viaBundle('trim', X, ...options).stdout, X.map(s => s.text).join('\n\n'));
  const r = report(viaBundle('plan', X, ...options, '--dedupe', '--json'));
  assert.deepEqual(r.findings.exactRepeats.map(g => g.ids), [['a','b','c'],['d','e']]);
  assert.deepEqual(r.segments.map(s => s.decision), ['required','required','exact-repeat','exact-repeat','optional-kept']);
  assert.equal(viaBundle('trim', X, ...options, '--dedupe').stdout, [a,b,e].map(s => s.text).join('\n\n'));
});

test('budget failures give predictable exit codes and trim emits no partial prompt', () => {
  const segments = [literal('protected', 'REQUIRED '.repeat(30)), literal('optional', 'short', false)];
  const args = ['--budget', '2'];
  const plan = viaBundle('plan', segments, ...args, '--json');
  assert.equal(plan.status, 2);
  assert.equal(report(plan).possible, false);
  assert.equal(report(plan).outputTokens, null);
  const trim = viaBundle('trim', segments, ...args);
  assert.equal(trim.status, 2);
  assert.equal(trim.stdout, '');
  assert.match(trim.stderr, /Required context needs/);
  const audit = viaBundle('audit', segments, ...args, '--json');
  assert.equal(audit.status, 2);
  assert.equal(report(audit).overBudget, true);
});

test('valid resources are read relative to a disk bundle, not the current directory', t => {
  const dir = fixture(t);
  const content = 'Required content from disk.\r\n';
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'assets', 'notes.md'), content);
  const file = join(dir, 'context.json');
  writeFileSync(file, bundle([{ id: 'notes', file: 'assets/notes.md' }]));
  const result = run(['trim', file, '--budget', '1000']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, content);
});

test('rejects unsafe resource references and linked files', t => {
  const dir = fixture(t);
  const file = join(dir, 'context.json');
  for (const unsafe of ['../away.txt', './here.txt', '/etc/passwd', 'C:/secret.txt', 'x\\y', '.env', 'NUL.txt']) {
    writeFileSync(file, bundle([{ id: 'notes', file: unsafe }]));
    const out = run(['audit', file]);
    assert.equal(out.status, 1);
    assert.match(out.stderr, /relative, portable path/);
  }
  writeFileSync(join(dir, 'real.txt'), 'protected fixture');
  if (process.platform === 'win32') {
    mkdirSync(join(dir, 'real'));
    writeFileSync(join(dir, 'real', 'notes.txt'), 'protected fixture');
    symlinkSync(join(dir, 'real'), join(dir, 'alias'), 'junction');
    writeFileSync(file, bundle([{ id: 'notes', file: 'alias/notes.txt' }]));
  } else {
    symlinkSync(join(dir, 'real.txt'), join(dir, 'alias.txt'));
    writeFileSync(file, bundle([{ id: 'notes', file: 'alias.txt' }]));
  }
  const link = run(['audit', file]);
  assert.equal(link.status, 1);
  assert.match(link.stderr, /must not cross links/);
});

test('invalid inputs are rejected without echoing private text', () => {
  const cases = [
    ['audit', 'LEAK ME {'],
    ['audit', bundle([{ id: 'x', text: 'a', required: 'false' }])],
    ['audit', bundle([literal('X', 'a'), literal('x', 'b')])],
    ['audit', bundle([{ id: 'x', text: 'a', priority: 101 }])],
    ['audit', bundle([{ id: 'x', text: '\uD800' }])],
    ['audit', bundle([{ id: 'x', file: 'x.txt' }])],
    ['audit', bundle([{ id: 'x', text: 'x'.repeat(262145) }])],
    ['audit', Buffer.from([255, 254, 255])]
  ];
  for (const [command, input] of cases) {
    const out = run([command, '-', '--format', 'bundle'], input);
    assert.equal(out.status, 1, out.stderr);
    assert.equal(out.stdout, '');
    assert.ok(!out.stderr.includes('LEAK ME'));
  }
  assert.equal(run(['audit', '-', '--fake', 'LEAK ME'], 'text').status, 1);
  assert.equal(run(['plan', '-'], 'text').status, 1);
  assert.equal(run(['audit', '-', '--reserve', '12', '--budget', '12'], 'text').status, 1);
  assert.equal(run(['--help']).status, 0);
});
