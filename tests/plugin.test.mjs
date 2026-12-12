// Tests for the parts of GBD-verify that are plain code: the hooks and the scripts.
// Run: node --test tests/plugin.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'GBD-verify');
const SCRIPTS = join(PLUGIN, 'skills', 'gbd-loop', 'scripts');
const node = (file, args, opts = {}) => spawnSync(process.execPath, [file, ...args], { encoding: 'utf8', ...opts });
// Temp folders are removed when the run ends; this works on every Node version.
const temps = [];
process.on('exit', () => { for (const d of temps) rmSync(d, { recursive: true, force: true }); });
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd, stdio: 'ignore' });

// A throwaway repo on main with one commit and, unless asked otherwise, a .gbd/config.json.
function repo({ config = true, branch = 'main' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'gbd-test-'));
  git(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'a.js'), 'export const a = 1;\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'init');
  if (branch !== 'main') git(dir, 'checkout', '-qb', branch);
  if (config) {
    mkdirSync(join(dir, '.gbd'));
    writeFileSync(join(dir, '.gbd', 'config.json'), JSON.stringify({ types: ['lib-cli'], defaultBranch: 'main', commands: {}, shipGate: true, autoOnStop: false }));
  }
  temps.push(dir);
  return dir;
}
const setConfig = (dir, patch) => {
  const p = join(dir, '.gbd', 'config.json');
  writeFileSync(p, JSON.stringify({ ...JSON.parse(readFileSync(p, 'utf8')), ...patch }));
};
const stamp = (dir, ...args) => node(join(SCRIPTS, 'stamp.mjs'), args, { cwd: dir });
const ship = (dir) => stamp(dir, '--mode', 'ship', '--verdict', 'READY', '--score', '10', '--blockers', '0', '--majors', '0', '--minors', '0');
function gate(dir, command, tool = 'Bash') {
  const r = node(join(PLUGIN, 'hooks', 'gate.mjs'), [], { input: JSON.stringify({ tool_name: tool, cwd: dir, tool_input: { command } }) });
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
    assert.match(readFileSync(join(d, '.gbd', 'history.jsonl'), 'utf8'), /hotfix/);
  });
  await t.test('does nothing without a config, with shipGate off, or outside git', () => {
    assert.equal(gate(repo({ config: false }), 'git push origin main').blocked, false);
    const off = repo();
    setConfig(off, { shipGate: false });
    assert.equal(gate(off, 'git push origin main').blocked, false);
    const plain = mkdtempSync(join(tmpdir(), 'gbd-plain-'));
    temps.push(plain);
    assert.equal(gate(plain, 'git push origin main').blocked, false);
  });
  await t.test('lets the command through on bad input', () => {
    const r = node(join(PLUGIN, 'hooks', 'gate.mjs'), [], { input: 'not json' });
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

function guard(command, tool = 'Bash', cwd) {
  const r = node(join(PLUGIN, 'hooks', 'gate.mjs'), [], { input: JSON.stringify({ tool_name: tool, cwd, tool_input: { command } }) });
  return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : 'allow';
}

test('guard asks before destructive commands', async (t) => {
  const ask = [
    ['Bash', 'rm -rf src'], ['Bash', 'rm -r -f src'], ['Bash', 'rm --recursive --force src'], ['Bash', 'find . -name "*.log" -delete'],
    ['PowerShell', 'Remove-Item -Recurse -Force src'], ['PowerShell', 'rmdir /s /q C:\\proj'],
    ['Bash', 'git push --force origin main'], ['Bash', 'git push origin +main'], ['PowerShell', '& git.exe push --force-with-lease'],
    ['Bash', 'git reset --hard HEAD~1'], ['Bash', 'git clean -fdx'], ['Bash', 'git checkout -- .'], ['Bash', 'git restore a.js'],
    ['Bash', 'git branch -D old'], ['Bash', 'git stash clear'],
    ['Bash', 'psql -c "DROP TABLE users"'], ['Bash', 'psql -c "DELETE FROM users"'], ['Bash', 'npx prisma migrate reset'],
    ['Bash', 'npx knex migrate:rollback'], ['Bash', 'supabase db reset'], ['Bash', 'terraform destroy'], ['Bash', 'docker volume rm data'],
    ['Bash', 'gh repo delete me/app'],
  ];
  const allow = [
    ['Bash', 'rm -rf dist'], ['Bash', 'rm -rf node_modules .next coverage'], ['PowerShell', 'Remove-Item -Recurse -Force node_modules'],
    ['Bash', 'rm old.txt'], ['Bash', 'git push -u origin feature'], ['Bash', 'git restore --staged a.js'], ['Bash', 'git checkout -b fix'],
    ['Bash', 'psql -c "DELETE FROM users WHERE id = 1"'], ['Bash', 'echo "drop table x"'], ['Bash', 'gh pr create --body "drop table"'],
    ['Bash', 'npm test && npm run build'],
    ['Bash', "git commit -m \"$(cat <<'EOF'\nTruncate long names\nDROP TABLE notes in docs\nEOF\n)\""],
    ['PowerShell', "git commit -m @'\nrm -rf src was a bad idea\n'@"],
  ];
  await t.test('asks', () => { for (const [tool, c] of ask) assert.equal(guard(c, tool), 'ask', c); });
  await t.test('allows', () => { for (const [tool, c] of allow) assert.equal(guard(c, tool), 'allow', c); });
  await t.test('a repo can turn it off', () => {
    const d = repo();
    setConfig(d, { guard: false });
    assert.equal(guard('rm -rf src', 'Bash', d), 'allow');
  });
  await t.test('a blocked push to main is blocked, not just asked', () => {
    assert.equal(gate(repo(), 'git push --force origin main').blocked, true);
  });
});

const readJsonFile = (p) => JSON.parse(readFileSync(p, 'utf8'));
const scan = (dir, ...args) => JSON.parse(node(join(SCRIPTS, 'scan.mjs'), args, { cwd: dir }).stdout);

test('scan finds a token and never prints it', () => {
  const d = repo({ config: false });
  const token = ['gh', 'p_'].join('') + 'Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2';
  writeFileSync(join(d, 'config.js'), `export const TOKEN = "${token}"; // see https://api.example.com\n`);
  const r = node(join(SCRIPTS, 'scan.mjs'), ['config.js'], { cwd: d });
  const out = JSON.parse(r.stdout);
  assert.equal(out.ok, false);
  assert.equal(out.findings[0].rule, 'github-token');
  assert.equal(r.stdout.includes(token), false);
  assert.equal(out.findings[0].preview, token.slice(0, 4) + '…');
});

test('scan ignores placeholders and env reads', () => {
  const d = repo({ config: false });
  writeFileSync(join(d, 'cfg.js'), 'const apiKey = "your-api-key-goes-here";\nconst token = process.env.TOKEN;\nconst db = "postgres://user:password@localhost/app";\n');
  assert.equal(scan(d, 'cfg.js').findings.length, 0);
});

test('scan catches SQL built with quotes inside the string', () => {
  const d = repo({ config: false });
  writeFileSync(join(d, 'db.js'), [
    `db.query("SELECT * FROM users WHERE name = '" + name + "'");`,
    'db.query(`SELECT * FROM users WHERE id = ${id}`);',
    'db.query("SELECT * FROM users WHERE id = ?", [id]);',
    'const rows = sql`SELECT * FROM users WHERE id = ${id}`;',
  ].join('\n'));
  const hits = scan(d, 'db.js').findings.filter((f) => f.rule === 'sql-concat').map((f) => f.line);
  assert.deepEqual(hits, [1, 2]);
});

test('scan looks inside folders named security, and only reads the scope by default', () => {
  const d = repo({ config: false });
  mkdirSync(join(d, 'src', 'security'), { recursive: true });
  writeFileSync(join(d, 'src', 'security', 'session.js'), 'el.innerHTML = userName;\n');
  const out = scan(d);
  assert.equal(out.mode, 'scope');
  assert.deepEqual(out.findings.map((f) => f.path), ['src/security/session.js']);
});

test('scan --all adds repo checks: lockfile, gitignore, CI', () => {
  const d = repo({ config: false });
  writeFileSync(join(d, 'package.json'), '{"name":"x"}');
  const rules = scan(d, '--all').findings.map((f) => f.rule);
  for (const r of ['no-lockfile', 'gitignore-env', 'no-ci']) assert.ok(rules.includes(r), r);
});

test('probe finds an exposed .env on a local server and keeps header gaps as notes', async () => {
  const { createServer } = await import('node:http');
  const { execFile } = await import('node:child_process');
  const server = createServer((req, res) => {
    if (req.url === '/.env') { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('DB_PASSWORD=hunter2hunter2\n'); return; }
    res.writeHead(req.url === '/' ? 200 : 404, { 'content-type': 'text/html' }); res.end('<html><body>hi</body></html>');
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const stdout = await new Promise((ok) => execFile(process.execPath, [join(SCRIPTS, 'probe.mjs'), url], (err, out) => ok(out)));
  server.close();
  const out = JSON.parse(stdout);
  assert.equal(out.ok, false);
  assert.ok(out.findings.some((f) => f.rule === 'exposed-file' && f.severity === 'BLOCKER'));
  assert.ok(out.findings.filter((f) => f.rule === 'csp-missing').every((f) => f.severity === 'NOTE'));
  assert.equal(stdout.includes('hunter2'), false);
});

test('probe refuses a site that is not local without --owned', () => {
  const r = node(join(SCRIPTS, 'probe.mjs'), ['https://example.com']);
  assert.equal(r.status, 2);
  assert.match(r.stdout, /confirm they own/);
});

test('scope picks checklists by what the change touches, and migrates a .valsym config', () => {
  const d = repo({ config: false });
  mkdirSync(join(d, '.valsym'));
  writeFileSync(join(d, '.valsym', 'config.json'), JSON.stringify({ types: ['web'], commands: {}, shipGate: true }));
  mkdirSync(join(d, 'app', 'api', 'login'), { recursive: true });
  writeFileSync(join(d, 'app', 'api', 'login', 'route.ts'), 'import bcrypt from "bcrypt";\nexport async function POST(req) { return Response.json({}); }\n');
  const out = JSON.parse(node(join(SCRIPTS, 'scope.mjs'), ['--mode', 'full'], { cwd: d }).stdout);
  assert.equal(out.migrated, true);
  assert.ok(existsSync(join(d, '.gbd', 'config.json')) && existsSync(join(d, '.gbd', '.gitignore')));
  const names = out.checklists.review.map((p) => p.split('checklists/')[1]);
  for (const n of ['security.md', 'slop-and-design.md', 'security/web-frontend.md', 'security/api-backend.md', 'security/auth.md']) assert.ok(names.includes(n), n);
  assert.ok(!names.includes('security/mobile.md') && !names.includes('release.md'));
  assert.ok(out.checklists.live[0].endsWith('checklists/web.md'));
  assert.ok(out.checklists.review.every((p) => existsSync(p)));
  assert.equal(out.files.some((f) => f.path.startsWith('.valsym/')), false);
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
  assert.ok(existsSync(join(d, '.gbd', '.gitignore')));
});

test('report: computes the rating itself, escapes findings, shows the score maths, to-do and trend', () => {
  const d = repo({ config: false });
  mkdirSync(join(d, '.gbd', 'reports'), { recursive: true });
  writeFileSync(join(d, '.gbd', 'history.jsonl'), JSON.stringify({ verdict: 'NOT READY', score: 4, blockers: 1, majors: 0, minors: 0, date: '2026-01-01T00:00:00Z' }) + '\n');
  const run = join(d, '.gbd', 'reports', 'run.json');
  writeFileSync(run, JSON.stringify({
    verdict: 'READY', score: 10, // ignored: the script decides
    checks: { build: 'ok', tests: 'n/a: no test script', live: 'not checked: no browser', security: '1 open' },
    open: [{ severity: 'MINOR', area: 'security', where: 'a.js:1', title: 'Shows <img onerror> tags', what: 'w', why: 'y', code: 'el.innerHTML = "<img src=x onerror=alert(1)>";', fix: 'f' }],
    notChecked: ['live: no browser'], todo: ['Rotate the <key>'],
  }));
  const out = JSON.parse(node(join(SCRIPTS, 'report.mjs'), [run], { cwd: d }).stdout);
  assert.equal(out.verdict, 'PARTIAL');
  assert.equal(out.score, 8);
  const html = readFileSync(out.html, 'utf8');
  assert.equal(html.includes('<img'), false);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /Rotate the &lt;key&gt;/);
  assert.match(html, /class="ded">−0\.5 <small>1 minor open/);
  assert.match(html, /class="ded">−1 <small>live could not run/);
  assert.match(html, /\+4 since last run/);
  assert.match(html, /2 of 3 that apply ran, 1 not part of this project/);
  const md = readFileSync(out.md, 'utf8');
  assert.match(md, /# GBD: PARTIAL, 8 \/ 10/);
  assert.match(md, /- \[ \] \[MINOR\] Shows <img onerror> tags \(`a\.js:1`\)/);
  assert.ok(existsSync(out.svg));
  assert.equal(readdirSync(join(d, '.gbd', 'reports')).filter((f) => f.endsWith('.html')).length, 1);
});

test('rating: verdict and score always agree', async () => {
  const { rate } = await import(pathToFileURL(join(SCRIPTS, 'lib.mjs')).href);
  const r = (o) => { const x = rate(o); return `${x.verdict} ${x.score}`; };
  const f = (severity, n = 1) => Array(n).fill({ severity });
  assert.equal(r({}), 'READY 10');
  assert.equal(r({ open: f('MINOR') }), 'READY 9.5');
  assert.equal(r({ open: f('MINOR', 12) }), 'READY 8'); // minors cost at most 2
  assert.equal(r({ open: f('MAJOR', 2) }), 'READY WITH WARNINGS 8');
  assert.equal(r({ open: f('MAJOR') }), 'READY WITH WARNINGS 8'); // 9 capped to 8
  assert.equal(r({ open: f('BLOCKER') }), 'NOT READY 4'); // 7 capped to 4
  assert.equal(r({ open: f('BLOCKER', 4) }), 'NOT READY 0');
  assert.equal(r({ checks: { tests: 'fail, 2 failed' } }), 'NOT READY 4');
  assert.equal(r({ checks: { tests: 'n/a: none', live: 'not checked: no browser' } }), 'PARTIAL 8');
  assert.equal(r({ checks: { live: 'not checked' }, notChecked: ['live: no browser'] }), 'PARTIAL 8'); // counted once
  assert.match(rate({ open: f('BLOCKER') }).capNote, /capped at 4/);
});

test('stamp --run uses the same rating as the report', () => {
  const d = repo();
  const run = join(d, 'run.json');
  writeFileSync(run, JSON.stringify({ mode: 'ship', checks: { tests: 'ok' }, open: [{ severity: 'MAJOR' }, { severity: 'MINOR' }], buildWarnings: 3 }));
  const out = JSON.parse(stamp(d, '--run', run).stdout);
  assert.equal(out.record.verdict, 'READY WITH WARNINGS');
  assert.equal(out.record.score, 8);
  assert.equal(out.record.majors, 1);
  assert.equal(out.opensShipGate, true);
  assert.equal(readJsonFile(join(d, '.gbd', 'last-run.json')).buildWarnings, 3); // the next run compares against it
});
