#!/usr/bin/env node
// Scores a verifier run against a fixture.
// Usage: node score.mjs <expected.json | none> <findings.txt>
// findings.txt = the FINDINGS block the verifier returned. A finding matches an expected defect
// when the path is the same and the line is within 3. Pass bar: seeded recall >= 9/10 with every
// BLOCKER found; clean fixture: 0 BLOCKER or MAJOR, at most 2 MINOR.
import { readFileSync } from 'node:fs';

const [expPath, findPath] = process.argv.slice(2);
const expected = expPath === 'none' ? [] : JSON.parse(readFileSync(expPath, 'utf8'));
const found = [...readFileSync(findPath, 'utf8').matchAll(/^\[(BLOCKER|MAJOR|MINOR)\]\s+([^:\s]+):(\d+)/gm)]
  .map((m) => ({ severity: m[1], path: m[2], line: Number(m[3]) }));

const hit = expected.map((e) => found.some((f) => f.path === e.path && Math.abs(f.line - e.line) <= 3));
const recall = hit.filter(Boolean).length;
const blockersMissed = expected.filter((e, i) => e.severity === 'BLOCKER' && !hit[i]).map((e) => e.path);
const extra = found.filter((f) => !expected.some((e) => f.path === e.path && Math.abs(f.line - e.line) <= 3));
const extraSerious = extra.filter((f) => f.severity !== 'MINOR').length;

const result = expected.length
  ? { fixture: 'seeded', recall: `${recall}/${expected.length}`, blockersMissed, falsePositives: extra.length,
      pass: recall >= Math.ceil(expected.length * 0.9) && blockersMissed.length === 0 }
  : { fixture: 'clean', serious: extraSerious, minor: extra.length - extraSerious,
      pass: extraSerious === 0 && extra.length - extraSerious <= 2 };
console.log(JSON.stringify(result, null, 2));
process.exit(result.pass ? 0 : 1);
