#!/usr/bin/env node
// Works out what to verify: the files changed since the last verified commit, plus uncommitted and untracked work.
// Usage: node scope.mjs [--base <ref>] [--mode quick|full|ship]
// Output: {root, base, head, files: [{path, status}], docsOnly, manifestChanged, hasConfig, firstRun, migrated,
//          checklists: {live: [...], review: [...]}}   (absolute paths: the live checks to run and what the reviewer applies)
import { readFileSync, statSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as lib from './lib.mjs';

const args = lib.parseArgs(process.argv.slice(2));
const root = lib.repoRoot();
if (!root) { console.log(JSON.stringify({ ok: false, error: 'not a git repository' })); process.exit(1); }

// A repo verified by the old /valsym keeps its settings: copy .valsym/config.json over once.
let migrated = false;
const legacy = join(root, '.valsym', 'config.json');
if (!lib.exists(lib.gbdPath(root, 'config.json')) && lib.exists(legacy)) {
  lib.ensureGitignore(root);
  copyFileSync(legacy, lib.gbdPath(root, 'config.json'));
  migrated = true;
}

const head = lib.tryGit(root, ['rev-parse', '--verify', '--quiet', 'HEAD']);
const lastRun = lib.readJson(lib.gbdPath(root, 'last-run.json'));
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
    if (!/^\.(gbd|valsym)\//.test(path)) files.set(path, status[0]);
  }
};
if (base) add(lib.tryGit(root, ['diff', '--name-status', '-M', base, '--']));
else add(lib.tryGit(root, ['diff', '--name-status', '--cached', '--']));
for (const p of (lib.tryGit(root, ['ls-files', '--others', '--exclude-standard']) || '').split('\n')) {
  if (p.trim() && !/^\.(gbd|valsym)\//.test(p)) files.set(p.replaceAll('\\', '/'), 'A');
}

const list = [...files].map(([path, status]) => ({ path, status }));
const DOCS = /\.(md|mdx|txt|rst|png|jpe?g|gif|svg|webp|ico)$|(^|\/)(LICENSE|CHANGELOG|AUTHORS)(\.\w+)?$/i;
const MANIFEST = /(^|\/)(package\.json|pyproject\.toml|requirements[^/]*\.txt|Cargo\.toml|go\.mod|[^/]+\.csproj|[^/]+\.sln|tauri\.conf\.json)$/i;

// Pick the checklists: live checks by project type; security detail by what the change touches.
const mode = typeof args.mode === 'string' ? args.mode : 'full';
const types = lib.readJson(lib.gbdPath(root, 'config.json'), {})?.types || [];
const manifestChanged = list.some((f) => MANIFEST.test(f.path));
const paths = list.map((f) => f.path).join('\n');
const CODE = /\.(m?[jt]sx?|cjs|vue|svelte|astro|py|rb|php|go|rs|java|kt|swift|dart|cs|cshtml|razor|sql|prisma|rules)$/i;
const text = list.filter((f) => f.status !== 'D' && CODE.test(f.path)).map((f) => {
  try { const p = join(root, f.path); return statSync(p).size < 300_000 ? readFileSync(p, 'utf8') : ''; } catch { return ''; }
}).join('\n');
const DETAIL = {
  'web-frontend': types.includes('web') || /\.(html?|[jt]sx|vue|svelte|astro)$/im.test(paths) || /\b(document\.|window\.|innerHTML|localStorage)/.test(text),
  'api-backend': /(^|\/)(api|routes?|server|controllers?|handlers?|middleware|graphql|webhooks?|functions|endpoints?)(\/|\.)/im.test(paths)
    || /\b(express\(|fastify|(app|router)\.(get|post|put|patch|delete)\(|NextResponse|export (async )?function (GET|POST|PUT|PATCH|DELETE)\b|@app\.(route|get|post)|FastAPI\(|\[Http(Get|Post|Put|Delete)\]|Map(Get|Post|Put|Delete)\()/.test(text),
  auth: /(^|[\/._-])(auth\w*|login|logout|sessions?|passwords?|oauth|jwt|sign-?in|sign-?up|mfa|otp|permissions?|roles?)([\/._-]|$)/im.test(paths)
    || /\b(jsonwebtoken|jwt\.|bcrypt|argon2|passport|next-auth|@auth\/|clerk|supabase\.auth|signIn\(|getSession\(|getServerSession|setCookie|httpOnly)/.test(text),
  data: /(^|\/)(db|database|migrations?|prisma|schema|models?|supabase|firebase|sql)(\/|\.)|\.(sql|prisma|rules)$/im.test(paths)
    || /\b(SELECT\s.+\sFROM|INSERT INTO|prisma\.|supabase|firestore|mongoose|knex|sequelize|drizzle|sqlite|createPool|\.query\()/i.test(text),
  infra: /(^|\/)(Dockerfile|docker-compose[^/]*\.ya?ml|\.github\/workflows\/|[^/]+\.tf|vercel\.json|netlify\.toml|fly\.toml|wrangler\.toml|nginx[^/]*\.conf|\.gitlab-ci\.yml|azure-pipelines\.yml)/im.test(paths),
  'supply-chain': mode === 'ship' || manifestChanged,
  mobile: /(^|\/)(android|ios)\/|\.(kt|swift|dart)$|(^|\/)(pubspec\.yaml|eas\.json)$/im.test(paths) || /\b(react-native|expo-\w)/.test(text),
  desktop: types.includes('windows-desktop') || /\b(BrowserWindow|ipcMain|contextBridge|tauri::)/.test(text),
  'ai-mcp': types.includes('mcp-server') || /(@anthropic-ai|\banthropic\.|\bopenai\b|@ai-sdk|langchain|llamaindex|ollama|@modelcontextprotocol|ModelContextProtocol|fastmcp|messages\.create|chat\.completions|generateText|streamText)/i.test(text),
};
const CK = join(dirname(fileURLToPath(import.meta.url)), '..', 'checklists').replaceAll('\\', '/');
const review = [`${CK}/security.md`, `${CK}/slop-and-design.md`, ...Object.keys(DETAIL).filter((k) => DETAIL[k]).map((k) => `${CK}/security/${k}.md`)];
if (mode === 'ship') review.push(`${CK}/release.md`);

console.log(JSON.stringify({
  ok: true,
  root,
  base,
  head,
  files: list,
  docsOnly: list.length > 0 && list.every((f) => DOCS.test(f.path)),
  manifestChanged,
  hasConfig: lib.exists(lib.gbdPath(root, 'config.json')),
  firstRun: !lastRun,
  migrated,
  checklists: { live: mode === 'quick' ? [] : types.map((t) => `${CK}/${t}.md`), review },
}, null, 2));
