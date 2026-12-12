#!/usr/bin/env node
// GBD hook on Bash and PowerShell commands (PreToolUse). Two jobs, one process:
// 1. Ship gate: blocks `git push` to the default branch and `gh release create` until the code being pushed
//    has a ship stamp from `/GBD_loop ship` (or a logged `/GBD_loop skip`). Needs .gbd/config.json; "shipGate": false turns it off.
// 2. Guard: asks the user before destructive commands (recursive deletes outside build folders, force push,
//    hard reset, dropped tables, migration resets...). Works in every folder; "guard": false in .gbd/config.json turns it off.
// Fails open: if anything goes wrong, the command is allowed, so the hook can never brick a session.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

let askReason = null;
const finish = () => {
  if (askReason) {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask',
      permissionDecisionReason: `GBD guard: ${askReason}. Check it targets the right thing and that a backup exists.` } }));
  }
  process.exit(0);
};
const block = (msg) => { process.stderr.write(msg + '\n'); process.exit(2); };

// Split a shell line into simple commands, then into words (quotes respected, enough for these checks).
// Heredocs fed to cat and PowerShell here-strings are data (commit messages, file contents), so they are dropped first.
function commands(line) {
  const clean = line
    .replace(/\bcat\s+(?:>\s*\S+\s+)?<<-?\s*['"]?(\w+)['"]?[^\n]*\n[\s\S]*?\n\s*\1\b/g, 'cat')
    .replace(/@'[\s\S]*?'@|@"[\s\S]*?"@/g, "''");
  return clean.split(/&&|\|\||;|\||\n/).map((part) => {
    const words = [];
    const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
    let m;
    while ((m = re.exec(part))) words.push(m[1] ?? m[2] ?? m[3]);
    while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) words.shift(); // VAR=x prefixes
    while (words[0] === '&' || words[0] === 'sudo') words.shift(); // PowerShell call operator, sudo
    if (words.length) words[0] = words[0].replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase(); // git.exe, C:\...\git.exe
    return words;
  }).filter((w) => w.length);
}

// Folders that are safe to wipe: they are rebuilt or reinstalled.
const SAFE_TARGET = /^(?:\.\/)?(?:[\w.-]+\/)*(?:node_modules|dist|build|out|\.next|\.nuxt|\.turbo|\.cache|\.parcel-cache|\.svelte-kit|coverage|target|bin|obj|__pycache__|\.pytest_cache|\.mypy_cache|\.gbd\/(?:evidence|reports))\/?$/i;
const SQL_DESTRUCTIVE = [
  [/\bdrop\s+(?:table|database|schema|column|index|view|collection)\b/i, 'it drops a database object'],
  [/\btruncate\s+(?:table\s+)?[\w."`[\]]+/i, 'it truncates a table or file'],
  [/\bdelete\s+from\s+[\w."`[\]]+(?![^;]*\bwhere\b)/i, 'it deletes rows with no WHERE'],
  [/\balter\s+table\b[^;]*\bdrop\b/i, 'it drops a column or constraint'],
  [/\.(?:drop|dropDatabase)\(\s*\)/, 'it drops a collection or database'],
];
const TOOL_DESTRUCTIVE = [
  [/\b(?:migrate|migration)[:\s]+(?:reset|fresh|refresh|rollback)\b/i, 'it resets or rolls back migrations'],
  [/\bprisma\s+(?:migrate\s+reset|db\s+push\b.*--(?:force-reset|accept-data-loss))/i, 'it resets the database'],
  [/\bsupabase\s+db\s+reset\b/i, 'it resets the database'],
  [/\b(?:rails|rake)\s+db:(?:drop|reset|schema:load)\b/i, 'it drops or reloads the database'],
  [/\bmanage\.py\s+(?:flush|reset_db)\b/i, 'it empties the database'],
  [/\bdropdb\b/i, 'it drops a database'],
  [/\bterraform\s+(?:destroy|apply\b.*-destroy)/i, 'it destroys infrastructure'],
  [/\bkubectl\s+delete\b/i, 'it deletes cluster resources'],
  [/\bdocker\s+(?:system|volume|image|container)\s+prune\b|\bdocker\s+volume\s+rm\b|\bdocker[\s-]compose\s+down\b.*(?:\s-v\b|--volumes)/i, 'it deletes Docker data'],
  [/\bgh\s+(?:repo|release)\s+delete\b/i, 'it deletes a GitHub repo or release'],
  [/\bnpm\s+unpublish\b/i, 'it unpublishes a package'],
  [/\bvercel\s+(?:rm|remove)\b|\bheroku\s+(?:apps:destroy|pg:reset)\b/i, 'it deletes a deployment or database'],
  [/\baws\s+s3\s+(?:rm\b.*--recursive|rb\b)/i, 'it deletes S3 data'],
  [/\bmkfs(?:\.\w+)?\b|\bdd\b.*\bof=\/dev\/|\bformat\s+[a-z]:|\b(?:Clear-Disk|Format-Volume|diskpart)\b/i, 'it erases a disk'],
];
const MESSAGE_ONLY = new Set(['echo', 'printf', 'write-output', 'write-host', 'cat', 'grep', 'rg', 'findstr', 'select-string']);

function destructive(w) {
  const [c, ...a] = w;
  const flags = a.filter((x) => x.startsWith('-') || /^\/[a-z]$/i.test(x));
  const targets = a.filter((x) => !x.startsWith('-') && !/^\/[a-z]$/i.test(x));
  const onlySafe = targets.length > 0 && targets.every((t) => SAFE_TARGET.test(t.replaceAll('\\', '/')));

  // Recursive deletes: rm -rf, rm -r -f, rm --recursive, Remove-Item -Recurse, rmdir /s, del /s, find -delete.
  const recursive = flags.some((x) => (/^-[a-zA-Z]{0,3}[rR][a-zA-Z]{0,3}$/.test(x) && x.length <= 5) || /^--?recurs/i.test(x) || /^\/s$/i.test(x));
  if (['rm', 'remove-item', 'ri', 'del', 'erase', 'rmdir', 'rd'].includes(c) && recursive && !onlySafe) return 'it deletes a folder and everything in it';
  if (c === 'find' && a.includes('-delete')) return 'it deletes every file find matches';

  if (c === 'git') {
    let i = 0;
    while (i < a.length && a[i].startsWith('-')) i += a[i] === '-C' || a[i] === '-c' ? 2 : 1;
    const sub = a[i];
    const rest = a.slice(i + 1);
    if (['commit', 'tag', 'notes', 'log', 'show', 'diff', 'grep'].includes(sub)) return null;
    if (sub === 'push' && rest.some((x) => /^(--force(-with-lease)?(=.*)?|-f|--mirror|--delete|-d|--prune)$/.test(x) || /^\+/.test(x) || /^:/.test(x))) return 'it force-pushes or deletes remote history';
    if (sub === 'reset' && rest.includes('--hard')) return 'it throws away uncommitted work';
    if (sub === 'clean' && rest.some((x) => /^-[a-zA-Z]*f|^--force$/.test(x))) return 'it deletes untracked files';
    if (sub === 'branch' && rest.some((x) => x === '-D' || x === '--delete' && rest.includes('--force'))) return 'it deletes a branch that may not be merged';
    if (sub === 'checkout' && (rest.includes('--') || rest.includes('.'))) return 'it throws away uncommitted changes';
    if (sub === 'restore' && (!rest.includes('--staged') || rest.includes('--worktree'))) return 'it throws away uncommitted changes';
    if (sub === 'stash' && ['drop', 'clear'].includes(rest[0])) return 'it deletes stashed work';
    if (['filter-branch', 'filter-repo'].includes(sub)) return 'it rewrites git history';
    return null;
  }
  if (MESSAGE_ONLY.has(c)) return null;
  const text = w.join(' ');
  if (c !== 'gh') for (const [re, why] of SQL_DESTRUCTIVE) if (re.test(text)) return why;
  for (const [re, why] of TOOL_DESTRUCTIVE) if (re.test(text)) return why;
  return null;
}

// For `git ... push ...` return the destination branches, or ['@current'] when implicit.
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
  if (input.tool_name && !['Bash', 'PowerShell'].includes(input.tool_name)) finish();
  const line = String(input.tool_input?.command ?? '');
  const cmds = commands(line);
  for (const w of cmds) { askReason = destructive(w); if (askReason) break; }
  const pushy = /\bgit\b[\s\S]*\bpush\b|\bgh\s+release\s+create\b/.test(line);
  if (!askReason && !pushy) finish(); // the common case: no git call, no file read

  const here = dirname(fileURLToPath(import.meta.url));
  const lib = await import(pathToFileURL(join(here, '..', 'skills', 'gbd-loop', 'scripts', 'lib.mjs')).href);
  const root = lib.repoRoot(input.cwd || process.cwd());
  const cfg = root ? lib.readJson(lib.gbdPath(root, 'config.json')) : null;
  if (cfg?.guard === false) askReason = null;
  if (!pushy || !root || !cfg || cfg.shipGate === false) finish();

  const def = cfg.defaultBranch || lib.defaultBranch(root);
  const current = lib.tryGit(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
  let what = '';
  for (const words of cmds) {
    if (words[0] === 'gh' && words[1] === 'release' && words[2] === 'create') what = 'a GitHub release';
    for (const t of pushTargets(words) || []) {
      const branch = t === '@current' || t === 'HEAD' ? current : t;
      if (t === '@all' || branch === def) what = `a push to ${def}`;
    }
  }
  if (!what) finish();

  const stamp = lib.readJson(lib.gbdPath(root, 'last-pass.json'));
  const tree = lib.contentTree(root, { worktree: false });
  if (stamp && stamp.tree === tree && (stamp.mode === 'ship' || stamp.skipped)) finish();

  const why = !stamp ? 'no ship check has passed in this repo yet'
    : stamp.tree !== tree ? 'the code changed since the last passing check'
    : `the last pass was a ${stamp.mode} run, not a ship run`;
  block(`GBD ship gate: ${what} is blocked because ${why}. Run /GBD_loop ship first, or /GBD_loop skip "<reason>" to override (logged). Only pushes to ${def} and releases are gated.`);
} catch {
  finish();
}
