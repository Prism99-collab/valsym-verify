#!/usr/bin/env node
// Valsym session-end check (Stop hook). Off unless .valsym/config.json has "autoOnStop": true.
// When on, and the code changed since the last /valsym run, it asks Claude once to run /valsym quick.
// It never fires twice in a row (stop_hook_active) and fails open on any error.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const done = () => process.exit(0);

try {
  const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
  if (input.stop_hook_active) done();

  const here = dirname(fileURLToPath(import.meta.url));
  const lib = await import(pathToFileURL(join(here, '..', 'skills', 'valsym-verify', 'scripts', 'lib.mjs')).href);
  const root = lib.repoRoot(input.cwd || process.cwd());
  if (!root) done();
  const cfg = lib.readJson(lib.valsymPath(root, 'config.json'));
  if (!cfg || cfg.autoOnStop !== true) done();

  const lastRun = lib.readJson(lib.valsymPath(root, 'last-run.json'));
  const tree = lib.contentTree(root, { worktree: true });
  if (lastRun && lastRun.tree === tree) done();
  // Nothing changed since the last commit and no run recorded yet: nothing new to check.
  if (!lastRun && tree === lib.contentTree(root, { worktree: false })) done();

  process.stdout.write(JSON.stringify({
    decision: 'block',
    reason: 'Valsym: code changed since the last verification. Run the valsym-verify skill in quick mode, give its short report, then finish.',
  }));
  done();
} catch {
  done();
}
