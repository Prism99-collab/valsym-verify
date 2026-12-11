// Tests for the parts of the plugin that are plain code: the hooks and the scripts.
// Run: node --test tests/plugin.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'valsym-verify');
const SCRIPTS = join(PLUGIN, 'skills', 'valsym-verify', 'scripts');
const node = (file, args, opts = {}) => spawnSync(process.execPath, [file, ...args], { encoding: 'utf8', ...opts });
// Temp folders are removed when the run ends; this works on every Node version.
const temps = [];
process.on('exit', () => { for (const d of temps) rmSync(d, { recursive: true, force: true }); });
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd, stdio: 'ignore' });

// A throwaway repo on main with one commit and, unless asked otherwise, a .valsym/config.json.
function repo({ config = true, branch = 'main' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'valsym-test-'));
  git(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'a.js'), 'export const a = 1;\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'init');
  if (branch !== 'main') git(dir, 'checkout', '-qb', branch);
  if (config) {
    mkdirSync(join(dir, '.valsym'));
    writeFileSync(join(dir, '.valsym', 'config.json'), JSON.stringify({ types: ['lib-cli'], defaultBranch: 'main', commands: {}, shipGate: true, autoOnStop: false }));
  }
  temps.push(dir);
  return dir;
}
const setConfig = (dir, patch) => {
  const p = join(dir, '.valsym', 'config.json');
  writeFileSync(p, JSON.stringify({ ...JSON.parse(readFileSync(p, 'utf8')), ...patch }));
};
const stamp = (dir, ...args) => node(join(SCRIPTS, 'stamp.mjs'), args, { cwd: dir });
const ship = (dir) => stamp(dir, '--mode', 'ship', '--verdict', 'READY', '--score', '10', '--blockers', '0', '--majors', '0', '--minors', '0');
function gate(dir, command, tool = 'Bash') {
  const r = node(join(PLUGIN, 'hooks', 'ship-gate.mjs'), [], { input: JSON.stringify({ tool_name: tool, cwd: dir, tool_input: { command } }) });
  return { blocked: r.status === 2, message: r.stderr };
}
function stop(dir, active = false) {
  const r = node(join(PLUGIN, 'hooks', 'on-stop.mjs'), [], { input: JSON.stringify({ cwd: dir, stop_hook_active: active }) });
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
}

test('ship gate', async (t) => {
  await t.test('blocks a push to main before any ship run', () => {
    const d = repo();
    assert.equal(gate(d, 'git push origin main').blocked, true);
    assert.equal(gate(d, 'git push').blocked, true);
    assert.equal(gate(d, 'npm test && git push origin HEAD:main').blocked, true);
  });
  await t.test('blocks the same push through PowerShell, including git.exe', () => {
    const d = repo();
    assert.equal(gate(d, 'git push origin main', 'PowerShell').blocked, true);
    assert.equal(gate(d, '& git.exe push origin main', 'PowerShell').blocked, true);
  });
  await t.test('blocks gh release create', () => assert.equal(gate(repo(), 'gh release create v1.0').blocked, true));
  await t.test('allows other commands and feature branches', () => {
    const d = repo();
    assert.equal(gate(d, 'ls -la').blocked, false);
    assert.equal(gate(d, 'git push -u origin feature').blocked, false);
  });
  await t.test('on a feature branch: plain push allowed, push into main blocked', () => {
    const d = repo({ branch: 'feature' });
    assert.equal(gate(d, 'git push').blocked, false);
    assert.equal(gate(d, 'git push origin feature:main').blocked, true);
  });
  await t.test('a ship stamp opens the gate for that code, even once committed', () => {
    const d = repo();
    writeFileSync(join(d, 'a.js'), 'export const a = 2;\n');
    assert.equal(ship(d).status, 0);
    git(d, 'commit', '-qam', 'change');
    assert.equal(gate(d, 'git push origin main').blocked, false);
    assert.equal(gate(d, 'gh release create v1.0').blocked, false);
  });
  await t.test('changing the code after the stamp closes it again', () => {
    const d = repo();
    ship(d);
    writeFileSync(join(d, 'a.js'), 'export const a = 3;\n');
    git(d, 'commit', '-qam', 'later');
    const r = gate(d, 'git push origin main');
    assert.equal(r.blocked, true);
    assert.match(r.message, /code changed/);
  });
  await t.test('a full run never opens it', () => {
    const d = repo();
    stamp(d, '--mode', 'full', '--verdict', 'READY', '--score', '10', '--blockers', '0', '--majors', '0', '--minors', '0');
    const r = gate(d, 'git push origin main');
    assert.equal(r.blocked, true);
    assert.match(r.message, /not a ship run/);
  });
  await t.test('a ship run with a blocker left does not open it', () => {
    const d = repo();
    stamp(d, '--mode', 'ship', '--verdict', 'NOT READY', '--score', '7', '--blockers', '1', '--majors', '0', '--minors', '0');
    assert.equal(gate(d, 'git push origin main').blocked, true);
  });
  await t.test('skip opens it and is logged', () => {
    const d = repo();
    assert.equal(stamp(d, '--skip', 'hotfix').status, 0);
    assert.equal(gate(d, 'git push origin main').blocked, false);
    assert.match(readFileSync(join(d, '.valsym', 'history.jsonl'), 'utf8'), /hotfix/);
  });
  await t.test('does nothing without a config, with shipGate off, or outside git', () => {
    assert.equal(gate(repo({ config: false }), 'git push origin main').blocked, false);
    const off = repo();
    setConfig(off, { shipGate: false });
    assert.equal(gate(off, 'git push origin main').blocked, false);
    const plain = mkdtempSync(join(tmpdir(), 'valsym-plain-'));
    temps.push(plain);
    assert.equal(gate(plain, 'git push origin main').blocked, false);
  });
  await t.test('lets the command through on bad input', () => {
    const r = node(join(PLUGIN, 'hooks', 'ship-gate.mjs'), [], { input: 'not json' });
    assert.equal(r.status, 0);
  });
});

test('stop hook', async (t) => {
  await t.test('stays quiet while autoOnStop is off', () => {
    const d = repo();
    writeFileSync(join(d, 'a.js'), 'changed\n');
    assert.equal(stop(d), null);
  });
  await t.test('asks once for a quick run when code changed, never twice in a row', () => {
    const d = repo();
    setConfig(d, { autoOnStop: true });
    writeFileSync(join(d, 'a.js'), 'changed\n');
    assert.equal(stop(d)?.decision, 'block');
    assert.equal(stop(d, true), null);
  });
  await t.test('stays quiet when the last run matches the code', () => {
    const d = repo();
    setConfig(d, { autoOnStop: true });
    writeFileSync(join(d, 'a.js'), 'changed\n');
    stamp(d, '--mode', 'quick', '--verdict', 'READY', '--score', '10', '--blockers', '0', '--majors', '0', '--minors', '0');
    assert.equal(stop(d), null);
  });
});

test('secrets scan finds a token and never prints it', () => {
  const d = repo({ config: false });
  const token = ['gh', 'p_'].join('') + 'Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2';
  writeFileSync(join(d, 'config.js'), `export const TOKEN = "${token}";\nexport const URL = "https://api.example.com";\n`);
  const r = node(join(SCRIPTS, 'secrets.mjs'), ['config.js'], { cwd: d });
  const out = JSON.parse(r.stdout);
  assert.equal(out.ok, false);
  assert.equal(out.findings[0].rule, 'github-token');
  assert.equal(out.findings[0].line, 1);
  assert.equal(r.stdout.includes(token), false);
  assert.equal(out.findings[0].preview, token.slice(0, 4) + '…');
});

test('secrets scan ignores placeholders', () => {
  const d = repo({ config: false });
  writeFileSync(join(d, 'cfg.js'), 'const apiKey = "your-api-key-goes-here";\nconst token = process.env.TOKEN;\n');
  assert.equal(JSON.parse(node(join(SCRIPTS, 'secrets.mjs'), ['cfg.js'], { cwd: d }).stdout).ok, true);
});

test('scope lists what changed', () => {
  const d = repo({ config: false });
  writeFileSync(join(d, 'a.js'), 'export const a = 9;\n');
  writeFileSync(join(d, 'README.md'), '# hi\n');
  const out = JSON.parse(node(join(SCRIPTS, 'scope.mjs'), [], { cwd: d }).stdout);
  assert.deepEqual(out.files.map((f) => f.path).sort(), ['README.md', 'a.js']);
  assert.equal(out.docsOnly, false);
});

test('detect recognises a web app and its scripts', () => {
  const d = repo({ config: false });
  writeFileSync(join(d, 'package.json'), JSON.stringify({ scripts: { build: 'next build', dev: 'next dev', lint: 'eslint .' }, dependencies: { next: '15.0.0' } }));
  const out = JSON.parse(node(join(SCRIPTS, 'detect.mjs'), [], { cwd: d }).stdout);
  assert.ok(out.config.types.includes('web'));
  assert.match(out.config.commands.build, /build/);
  assert.ok(existsSync(join(d, '.valsym', '.gitignore')));
});

test('report: diagram, detail cards, escaping and the PARTIAL cap', () => {
  const d = repo({ config: false });
  mkdirSync(join(d, '.valsym', 'reports'), { recursive: true });
  const run = join(d, '.valsym', 'reports', 'run.json');
  writeFileSync(run, JSON.stringify({
    verdict: 'PARTIAL', score: 10, checks: { build: 'ok', tests: 'n/a: no test script', live: 'not checked: no browser' },
    open: [{ severity: 'MINOR', where: 'a.js:1', title: 'Shows <script> tags', what: 'w', why: 'y', code: 'el.innerHTML = "<script>";', fix: 'f' }],
    notChecked: ['live: no browser'],
  }));
  const out = JSON.parse(node(join(SCRIPTS, 'report.mjs'), [run], { cwd: d }).stdout);
  const html = readFileSync(out.html, 'utf8');
  assert.match(html, /PARTIAL {2}· {2}9 \/ 10/);
  assert.equal(html.includes('<script>'), false);
  assert.match(html, /&lt;script&gt;/);
  assert.ok(existsSync(out.svg) && existsSync(out.md));
  assert.equal(readdirSync(join(d, '.valsym', 'reports')).filter((f) => f.endsWith('.html')).length, 1);
});
