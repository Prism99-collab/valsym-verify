// Shared helpers for the Valsym verification loop. Node 18+, no dependencies, Windows-safe.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';

export const VALSYM_DIR = '.valsym';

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

// Tree hash of the code, ignoring the .valsym folder.
// worktree=false: the committed HEAD. worktree=true: HEAD plus every uncommitted and untracked change.
// The two match when the working tree is committed as is, so a ship stamp made before the commit
// still opens the gate for that exact code, and any other change closes it.
export function contentTree(root, { worktree }) {
  const index = join(tmpdir(), `valsym-index-${randomBytes(6).toString('hex')}`);
  const env = { GIT_INDEX_FILE: index };
  try {
    const hasHead = tryGit(root, ['rev-parse', '--verify', '--quiet', 'HEAD']);
    if (hasHead) git(root, ['read-tree', 'HEAD'], env);
    if (worktree) git(root, ['add', '-A', '--', '.', `:(exclude)${VALSYM_DIR}`], env);
    git(root, ['rm', '-r', '--cached', '-q', '--ignore-unmatch', '--', VALSYM_DIR], env);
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

export function valsymPath(root, ...parts) {
  return join(root, VALSYM_DIR, ...parts);
}

export function exists(path) { return existsSync(path); }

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
  '.git', '.valsym', 'node_modules', 'bin', 'obj', 'dist', 'build', 'out', '.next', '.nuxt',
  'target', '.venv', 'venv', '__pycache__', '.idea', '.vs', '.vscode', 'coverage', 'packages',
]);
