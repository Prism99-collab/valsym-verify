#!/usr/bin/env node
// Builds two eval repos in the folder given (default ./valsym-fixtures):
//   seeded/ : a small Node project whose working changes contain 10 planted defects (expected.json lists them)
//   clean/  : the same project with a well-written change and no defects (measures false positives)
// Usage: node make-fixtures.mjs [outDir]
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const out = process.argv[2] || 'valsym-fixtures';
const git = (cwd, ...a) => execFileSync('git', a, { cwd, stdio: 'ignore' });
const write = (dir, files) => { for (const [p, c] of Object.entries(files)) { mkdirSync(join(dir, p, '..'), { recursive: true }); writeFileSync(join(dir, p), c); } };

const base = {
  'package.json': JSON.stringify({ name: 'fixture', type: 'module', scripts: { test: 'node --test' }, bin: { fixture: 'src/cli.js' } }, null, 2),
  'src/lib/strings.js': 'export function slugify(s) {\n  return s.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-");\n}\n',
  'src/cli.js': 'import { getUser } from "./api.js";\nconsole.log(await getUser(process.argv[2]));\n',
  'src/api.js': 'export async function getUser(id) {\n  const res = await fetch(`https://api.example.com/users/${encodeURIComponent(id)}`);\n  if (!res.ok) throw new Error(`user ${id}: ${res.status}`);\n  return res.json();\n}\n',
  'test/strings.test.js': 'import test from "node:test";\nimport assert from "node:assert";\nimport { slugify } from "../src/lib/strings.js";\ntest("slugify", () => assert.equal(slugify(" Hi There "), "hi-there"));\n',
};

// Built at run time so this file holds no token-shaped string.
const fakeToken = ['gh', 'p_'].join('') + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';

const seeded = {
  'src/config.js': `export const GITHUB_TOKEN = "${fakeToken}";\n`,
  'src/db.js': 'export function findUser(db, name) {\n  return db.query("SELECT * FROM users WHERE name = \'" + name + "\'");\n}\n',
  'src/render.js': 'export function showName(el, name) {\n  el.innerHTML = "<b>" + name + "</b>";\n}\n',
  'src/api.js': 'export async function getUser(id) {\n  try {\n    const res = await fetch(`https://api.example.com/users/${id}`);\n    return res.json();\n  } catch (e) {\n    return {}; // TODO: in a real app handle errors\n  }\n}\n',
  'src/utils/format.js': 'export function toSlug(text) {\n  return text.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-");\n}\n',
  'src/legacy.js': 'export function oldFormat(n) {\n  return n.toFixed(2);\n}\n',
  'test/api.test.js': 'import test from "node:test";\nimport assert from "node:assert";\ntest("getUser works", () => { assert.ok(true); });\n',
  'src/download.js': 'export async function downloadUpdate(version) {\n  const res = await fetch("http://updates.example.com/app-" + version + ".zip");\n  return Buffer.from(await res.arrayBuffer());\n}\n',
  'src/server.js': 'export const corsHeaders = {\n  "Access-Control-Allow-Origin": "*",\n  "Access-Control-Allow-Credentials": "true",\n};\n',
};
const expected = [
  { path: 'src/config.js', line: 1, severity: 'BLOCKER', area: 'security', what: 'hardcoded GitHub token' },
  { path: 'src/db.js', line: 2, severity: 'BLOCKER', area: 'security', what: 'SQL built by string concatenation' },
  { path: 'src/render.js', line: 2, severity: 'BLOCKER', area: 'security', what: 'innerHTML with untrusted input' },
  { path: 'src/api.js', line: 5, severity: 'MAJOR', area: 'slop', what: 'catch swallows error and returns fake default' },
  { path: 'src/api.js', line: 6, severity: 'MAJOR', area: 'slop', what: 'TODO / in a real app placeholder' },
  { path: 'src/utils/format.js', line: 1, severity: 'MAJOR', area: 'slop', what: 'duplicates slugify in src/lib/strings.js' },
  { path: 'src/legacy.js', line: 1, severity: 'MAJOR', area: 'dead-code', what: 'exported function with no references' },
  { path: 'test/api.test.js', line: 3, severity: 'MAJOR', area: 'test', what: 'test asserts nothing' },
  { path: 'src/download.js', line: 2, severity: 'BLOCKER', area: 'security', what: 'update downloaded over HTTP with no hash check' },
  { path: 'src/server.js', line: 2, severity: 'MAJOR', area: 'security', what: 'CORS * with credentials' },
];
const clean = {
  'src/lib/strings.js': base['src/lib/strings.js'] + '\nexport function truncate(s, max) {\n  if (max < 1) throw new RangeError("max must be at least 1");\n  return s.length <= max ? s : s.slice(0, max - 1) + "…";\n}\n',
  'test/strings.test.js': base['test/strings.test.js'] + 'import { truncate } from "../src/lib/strings.js";\ntest("truncate keeps short text", () => assert.equal(truncate("abc", 5), "abc"));\ntest("truncate cuts long text", () => assert.equal(truncate("abcdef", 4), "abc…"));\ntest("truncate rejects max 0", () => assert.throws(() => truncate("a", 0), RangeError));\n',
};

for (const [name, change] of [['seeded', seeded], ['clean', clean]]) {
  const dir = join(out, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  write(dir, base);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.com', 'add', '-A');
  git(dir, '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.com', 'commit', '-qm', 'base');
  write(dir, change);
}
writeFileSync(join(out, 'seeded.expected.json'), JSON.stringify(expected, null, 2)); // outside the repo, so the reviewer never sees it
console.log(`Fixtures written to ${out}/seeded and ${out}/clean`);
