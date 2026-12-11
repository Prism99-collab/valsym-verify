#!/usr/bin/env node
// Works out what to verify: the files changed since the last verified commit, plus uncommitted and untracked work.
// Usage: node scope.mjs [--base <ref>]
// Output: {root, base, head, files: [{path, status}], docsOnly, manifestChanged, hasConfig, firstRun}
import * as lib from './lib.mjs';

const args = lib.parseArgs(process.argv.slice(2));
const root = lib.repoRoot();
if (!root) { console.log(JSON.stringify({ ok: false, error: 'not a git repository' })); process.exit(1); }

const head = lib.tryGit(root, ['rev-parse', '--verify', '--quiet', 'HEAD']);
const lastRun = lib.readJson(lib.valsymPath(root, 'last-run.json'));
const isAncestor = (ref) => ref && head && lib.tryGit(root, ['merge-base', '--is-ancestor', ref, head]) !== null;

let base = typeof args.base === 'string' ? args.base : null;
if (!base && lastRun?.head && isAncestor(lastRun.head)) base = lastRun.head;
if (!base && head) {
  const def = lib.defaultBranch(root);
  const current = lib.tryGit(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const mb = current !== def ? lib.tryGit(root, ['merge-base', head, def]) : null;
  base = mb || lib.tryGit(root, ['rev-parse', '--verify', '--quiet', 'HEAD~1']) || head;
}

const files = new Map();
const add = (out) => {
  for (const line of (out || '').split('\n')) {
    if (!line.trim()) continue;
    const [status, ...rest] = line.split('\t');
    const path = rest.pop().replaceAll('\\', '/');
    if (!path.startsWith(`${lib.VALSYM_DIR}/`)) files.set(path, status[0]);
  }
};
if (base) add(lib.tryGit(root, ['diff', '--name-status', '-M', base, '--']));
else add(lib.tryGit(root, ['diff', '--name-status', '--cached', '--']));
for (const p of (lib.tryGit(root, ['ls-files', '--others', '--exclude-standard']) || '').split('\n')) {
  if (p.trim() && !p.startsWith(`${lib.VALSYM_DIR}/`)) files.set(p.replaceAll('\\', '/'), 'A');
}

const list = [...files].map(([path, status]) => ({ path, status }));
const DOCS = /\.(md|mdx|txt|rst|png|jpe?g|gif|svg|webp|ico)$|(^|\/)(LICENSE|CHANGELOG|AUTHORS)(\.\w+)?$/i;
const MANIFEST = /(^|\/)(package\.json|pyproject\.toml|requirements[^/]*\.txt|Cargo\.toml|go\.mod|[^/]+\.csproj|[^/]+\.sln|tauri\.conf\.json)$/i;

console.log(JSON.stringify({
  ok: true,
  root,
  base,
  head,
  files: list,
  docsOnly: list.length > 0 && list.every((f) => DOCS.test(f.path)),
  manifestChanged: list.some((f) => MANIFEST.test(f.path)),
  hasConfig: lib.exists(lib.valsymPath(root, 'config.json')),
  firstRun: !lastRun,
}, null, 2));
