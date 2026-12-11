#!/usr/bin/env node
// Valsym ship gate (PreToolUse hook on Bash and PowerShell).
// Blocks `git push` to the default branch and `gh release create` until the code being pushed
// has a ship stamp from `/valsym ship` (or a logged `/valsym skip`). Everything else passes.
// Fails open: if anything goes wrong, the command is allowed, so the gate can never brick a repo.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const allow = () => process.exit(0);
const block = (msg) => { process.stderr.write(msg + '\n'); process.exit(2); };

// Split a shell line into simple commands, then into words (quotes respected, enough for git/gh).
function commands(line) {
  return line.split(/&&|\|\||;|\||\n/).map((part) => {
    const words = [];
    const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
    let m;
    while ((m = re.exec(part))) words.push(m[1] ?? m[2] ?? m[3]);
    while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) words.shift(); // VAR=x prefixes
    if (words[0] === '&') words.shift(); // PowerShell call operator: & git push
    if (words.length) words[0] = words[0].replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase(); // git.exe, C:\...\git.exe
    return words;
  });
}

// For `git ... push ...` return the list of destination branches, or ['@current'] when implicit.
function pushTargets(words) {
  if (words[0] !== 'git') return null;
  let i = 1;
  while (i < words.length && words[i].startsWith('-')) i += words[i] === '-C' || words[i] === '-c' ? 2 : 1;
  if (words[i] !== 'push') return null;
  const rest = words.slice(i + 1).filter((w) => !w.startsWith('-'));
  if (words.slice(i + 1).some((w) => w === '--all' || w === '--mirror')) return ['@all'];
  if (rest.length <= 1) return ['@current'];
  return rest.slice(1).map((spec) => {
    const dst = spec.replace(/^\+/, '').split(':').pop();
    return dst.replace(/^refs\/heads\//, '') || '@current';
  });
}

try {
  const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
  if (input.tool_name && !['Bash', 'PowerShell'].includes(input.tool_name)) allow();
  const line = String(input.tool_input?.command ?? '');
  if (!/\bgit\b[\s\S]*\bpush\b|\bgh\s+release\s+create\b/.test(line)) allow();

  const here = dirname(fileURLToPath(import.meta.url));
  const lib = await import(pathToFileURL(join(here, '..', 'skills', 'valsym-verify', 'scripts', 'lib.mjs')).href);
  const root = lib.repoRoot(input.cwd || process.cwd());
  if (!root) allow();
  const cfg = lib.readJson(lib.valsymPath(root, 'config.json'));
  if (!cfg || cfg.shipGate === false) allow();

  const def = cfg.defaultBranch || lib.defaultBranch(root);
  const current = lib.tryGit(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
  let gated = false;
  let what = '';
  for (const words of commands(line)) {
    if (words[0] === 'gh' && words[1] === 'release' && words[2] === 'create') { gated = true; what = 'a GitHub release'; }
    const targets = pushTargets(words);
    if (!targets) continue;
    for (const t of targets) {
      const branch = t === '@current' ? current : t === 'HEAD' ? current : t;
      if (t === '@all' || branch === def) { gated = true; what = `a push to ${def}`; }
    }
  }
  if (!gated) allow();

  const stamp = lib.readJson(lib.valsymPath(root, 'last-pass.json'));
  const tree = lib.contentTree(root, { worktree: false });
  if (stamp && stamp.tree === tree && (stamp.mode === 'ship' || stamp.skipped)) allow();

  const why = !stamp ? 'no ship check has passed in this repo yet'
    : stamp.tree !== tree ? 'the code changed since the last passing check'
    : `the last pass was a ${stamp.mode} run, not a ship run`;
  block(`Valsym ship gate: ${what} is blocked because ${why}. Run /valsym ship first, or /valsym skip "<reason>" to override (logged). Only pushes to ${def} and releases are gated.`);
} catch {
  allow();
}
