#!/usr/bin/env node
// Fallback secrets scan when gitleaks is not installed. Scans the files in scope (or the paths given).
// Never prints a secret: only its first 4 characters.
// Usage: node secrets.mjs [path ...]
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as lib from './lib.mjs';

const root = lib.repoRoot() || process.cwd();
let paths = process.argv.slice(2);
if (!paths.length) {
  const scope = JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL('./scope.mjs', import.meta.url))], { cwd: root, encoding: 'utf8' }));
  paths = scope.files.filter((f) => f.status !== 'D').map((f) => f.path);
}

const RULES = [
  ['private-key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/],
  ['aws-access-key', /\b(AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['github-token', /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{60,}\b/],
  ['anthropic-key', /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ['openai-key', /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}/],
  ['slack-token', /\bxox[abposr]-[A-Za-z0-9-]{10,}/],
  ['google-api-key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['stripe-key', /\b(sk|rk)_live_[0-9A-Za-z]{20,}\b/],
  ['generic-secret', /(?:api[_-]?key|secret|token|passw(?:or)?d|client[_-]?secret)["']?\s*[:=]\s*["']([^"'\s]{12,})["']/i],
];
const PLACEHOLDER = /(x{6,}|\*{4,}|your[_-]|example|changeme|dummy|<[^>]+>|\$\{|process\.env|os\.environ|Environment\.GetEnvironmentVariable)/i;

const findings = [];
for (const p of paths) {
  const full = join(root, p);
  let text;
  try {
    if (statSync(full).size > 1_000_000) continue;
    text = readFileSync(full, 'utf8');
  } catch { continue; }
  if (/(^|\/)\.env(\.[\w-]+)?$/.test(p) && !/\.(example|sample|template)$/.test(p)) {
    findings.push({ rule: 'env-file-in-repo', path: p, line: 1, preview: '' });
  }
  if (text.includes('\u0000')) continue; // binary
  text.split(/\r?\n/).forEach((line, i) => {
    for (const [rule, re] of RULES) {
      const m = re.exec(line);
      if (!m) continue;
      const value = m[1] && rule === 'generic-secret' ? m[1] : m[0];
      if (PLACEHOLDER.test(line)) continue;
      findings.push({ rule, path: p, line: i + 1, preview: value.slice(0, 4) + '…' });
      break;
    }
  });
}
console.log(JSON.stringify({ ok: findings.length === 0, scanned: paths.length, findings }, null, 2));
process.exit(findings.length ? 1 : 0);
