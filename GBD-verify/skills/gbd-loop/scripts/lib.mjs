// Shared helpers for the GBD verification loop (/GBD_loop). Node 18+, no dependencies, Windows-safe.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';

export const GBD_DIR = '.gbd';

export function git(cwd, args, env = {}) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    env: { ...process.env, ...env },
    maxBuffer: 64 * 1024 * 1024,
  }).trim();
}

export function tryGit(cwd, args, env) {
  try { return git(cwd, args, env); } catch { return null; }
}

export function repoRoot(cwd = process.cwd()) {
  const root = tryGit(cwd, ['rev-parse', '--show-toplevel']);
  return root ? root.replaceAll('\\', '/') : null;
}

export function defaultBranch(root) {
  const ref = tryGit(root, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
  if (ref && ref.includes('/')) return ref.slice(ref.indexOf('/') + 1);
  for (const b of ['main', 'master']) {
    if (tryGit(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${b}`])) return b;
  }
  return 'main';
}

// Tree hash of the code, ignoring the .gbd folder.
// worktree=false: the committed HEAD. worktree=true: HEAD plus every uncommitted and untracked change.
// The two match when the working tree is committed as is, so a ship stamp made before the commit
// still opens the gate for that exact code, and any other change closes it.
export function contentTree(root, { worktree }) {
  const index = join(tmpdir(), `gbd-index-${randomBytes(6).toString('hex')}`);
  const env = { GIT_INDEX_FILE: index };
  try {
    const hasHead = tryGit(root, ['rev-parse', '--verify', '--quiet', 'HEAD']);
    if (hasHead) git(root, ['read-tree', 'HEAD'], env);
    if (worktree) git(root, ['add', '-A', '--', '.', `:(exclude)${GBD_DIR}`], env);
    git(root, ['rm', '-r', '--cached', '-q', '--ignore-unmatch', '--', GBD_DIR], env);
    return git(root, ['write-tree'], env);
  } finally {
    rmSync(index, { force: true });
  }
}

export function readJson(path, fallback = null) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return fallback; }
}

export function writeJson(path, data) {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n');
}

export function gbdPath(root, ...parts) {
  return join(root, GBD_DIR, ...parts);
}

export function exists(path) { return existsSync(path); }

// Keep run artifacts out of git; config and maps stay in git.
export function ensureGitignore(root) {
  const gi = gbdPath(root, '.gitignore');
  mkdirSync(gbdPath(root, 'reports'), { recursive: true }); // run.json is written here before report.mjs runs
  if (!existsSync(gi)) {
    writeFileSync(gi, 'last-run.json\nlast-pass.json\nhistory.jsonl\nmap-cache.json\nmap-todo.json\nreports/\nevidence/\n');
  }
}

export function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) out[key] = true;
      else { out[key] = next; i++; }
    } else out._.push(a);
  }
  return out;
}

export const SKIP_DIRS = new Set([
  '.git', '.gbd', 'node_modules', 'bin', 'obj', 'dist', 'build', 'out', '.next', '.nuxt',
  'target', '.venv', 'venv', '__pycache__', '.idea', '.vs', '.vscode', 'coverage', 'packages',
]);

// The rating. One place decides verdict and score, so the two can never disagree and the model never does the maths.
// Counts open findings and failed or unrun checks (check values start with ok / fail / n/a / not checked).
//   verdict: any BLOCKER or failed check → NOT READY; else a check that applies did not run → PARTIAL;
//            else any MAJOR → READY WITH WARNINGS; else READY.
//   score:   10 − 3 per BLOCKER or failed check − 1 per MAJOR − 0.5 per MINOR (at most −2)
//            − 1 per unrun check (at most −2), rounded to 0.5, then capped by the verdict:
//            NOT READY ≤ 4, PARTIAL and READY WITH WARNINGS ≤ 8. So the number always matches the word.
export function rate({ open = [], checks = {}, notChecked = [] } = {}) {
  const sevOf = (f) => String(f?.severity || 'MINOR').toUpperCase();
  const blockers = open.filter((f) => sevOf(f) === 'BLOCKER').length;
  const majors = open.filter((f) => sevOf(f) === 'MAJOR').length;
  const minors = open.length - blockers - majors;
  const failed = Object.keys(checks).filter((k) => /^\s*fail/i.test(String(checks[k])));
  const unrun = [...new Set([
    ...Object.keys(checks).filter((k) => /^\s*not (checked|run)/i.test(String(checks[k]))),
    ...notChecked.map((n) => String(n).split(':')[0].trim()).filter(Boolean),
  ])];
  const s = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const reasons = [];
  const take = (points, why) => { if (points > 0) reasons.push({ points: -points, why }); };
  take(3 * blockers, `${s(blockers, 'blocker')} open`);
  take(3 * failed.length, `${failed.join(', ')} failed`);
  take(majors, `${s(majors, 'major')} open`);
  take(Math.min(2, 0.5 * minors), `${s(minors, 'minor')} open${minors > 4 ? ' (counted up to 2 points)' : ''}`);
  take(Math.min(2, unrun.length), `${unrun.join(', ')} could not run`);
  const verdict = blockers || failed.length ? 'NOT READY' : unrun.length ? 'PARTIAL' : majors ? 'READY WITH WARNINGS' : 'READY';
  const raw = Math.max(0, Math.round((10 + reasons.reduce((a, r) => a + r.points, 0)) * 2) / 2);
  const cap = { 'NOT READY': 4, PARTIAL: 8, 'READY WITH WARNINGS': 8 }[verdict] ?? 10;
  const score = Math.min(raw, cap);
  const capNote = raw > cap ? `capped at ${cap}: ${{ 'NOT READY': 'a blocker or failed check means not ready', PARTIAL: 'not everything could be checked', 'READY WITH WARNINGS': 'majors are still open' }[verdict]}` : null;
  return { verdict, score, blockers, majors, minors, failed, unrun, reasons, capNote };
}
