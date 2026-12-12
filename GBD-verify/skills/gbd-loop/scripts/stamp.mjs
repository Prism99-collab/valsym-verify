#!/usr/bin/env node
// Records a verification run. Always writes .gbd/last-run.json and appends .gbd/history.jsonl.
// Writes .gbd/last-pass.json (which the ship gate reads) only when the run passed:
//   0 BLOCKER and verdict READY or READY WITH WARNINGS (PARTIAL needs --accept-partial),
//   or a logged skip.
// Usage: node stamp.mjs --run .gbd/reports/run.json        (verdict, score and counts from lib.rate, same as the report)
//        node stamp.mjs --mode ship --verdict READY --score 9.5 --blockers 0 --majors 0 --minors 1
//        node stamp.mjs --skip "hotfix, verified by hand"
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import * as lib from './lib.mjs';

const args = lib.parseArgs(process.argv.slice(2));
const root = lib.repoRoot();
if (!root) { console.log(JSON.stringify({ ok: false, error: 'not a git repository' })); process.exit(1); }

const skipped = typeof args.skip === 'string' ? args.skip : null;
if (args.skip === true) { console.log(JSON.stringify({ ok: false, error: 'skip needs a reason' })); process.exit(1); }

const num = (v) => (v === undefined || v === true ? 0 : Number(v));
if (typeof args.run === 'string') {
  const run = JSON.parse(readFileSync(args.run, 'utf8'));
  const list = (x) => (Array.isArray(x) ? x : []);
  const rt = lib.rate({ open: list(run.open), checks: run.checks || {}, notChecked: list(run.notChecked) });
  Object.assign(args, { mode: args.mode || run.mode, verdict: rt.verdict, score: rt.score, blockers: rt.blockers, majors: rt.majors, minors: rt.minors, 'build-warnings': run.buildWarnings });
}
const record = {
  tree: lib.contentTree(root, { worktree: true }),
  head: lib.tryGit(root, ['rev-parse', 'HEAD']),
  mode: skipped ? 'skip' : String(args.mode || 'full'),
  verdict: skipped ? 'SKIPPED' : String(args.verdict || 'NOT READY').toUpperCase(),
  score: skipped ? null : num(args.score),
  blockers: num(args.blockers),
  majors: num(args.majors),
  minors: num(args.minors),
  // The next run compares its build warnings with this count.
  buildWarnings: args['build-warnings'] === undefined || args['build-warnings'] === true ? null : Number(args['build-warnings']),
  skipped,
  date: new Date().toISOString(),
};

mkdirSync(lib.gbdPath(root), { recursive: true });
lib.writeJson(lib.gbdPath(root, 'last-run.json'), record);
appendFileSync(lib.gbdPath(root, 'history.jsonl'), JSON.stringify(record) + '\n');

const passed = skipped
  || (record.blockers === 0 && (record.verdict === 'READY' || record.verdict === 'READY WITH WARNINGS'
    || (record.verdict === 'PARTIAL' && args['accept-partial'] === true)));
if (passed) lib.writeJson(lib.gbdPath(root, 'last-pass.json'), record);

console.log(JSON.stringify({ ok: true, passed: Boolean(passed), opensShipGate: Boolean(passed) && (record.mode === 'ship' || Boolean(skipped)), record }));
