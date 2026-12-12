#!/usr/bin/env node
// Static security scan with no dependencies. Never prints a secret: only its first 4 characters.
// Usage: node scan.mjs            -> the files in scope (what changed), via scope.mjs
//        node scan.mjs --all      -> every tracked and untracked file, plus build output (ship mode)
//        node scan.mjs <path ...> -> only those files or folders
// Hits are leads, not verdicts: the loop confirms each one by reading the code before it counts.
import { readFileSync, statSync, readdirSync, existsSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as lib from './lib.mjs';

const args = lib.parseArgs(process.argv.slice(2));
const isGit = Boolean(lib.repoRoot());
const root = lib.repoRoot() || process.cwd().replaceAll('\\', '/');
const slash = (p) => p.replaceAll('\\', '/');
const SKIP = new Set(['node_modules', '.git', lib.GBD_DIR, '.valsym', 'vendor', '.venv', 'venv', '__pycache__', 'Pods']);
const BUILD_DIRS = ['dist', 'build', 'out', '.next/static', '.output/public', 'public/build'];
const TEXT = /\.(m?[jt]sx?|cjs|vue|svelte|astro|py|rb|php|go|rs|java|kt|swift|dart|cs|cshtml|razor|html?|json|ya?ml|toml|ini|cfg|conf|env|xml|plist|gradle|properties|sql|sh|ps1|tf|md|txt|map|rules|prisma)$|(^|\/)(Dockerfile|Procfile|\.env[\w.-]*)$/i;

function walk(dir, out = []) {
  let entries;
  try { entries = readdirSync(join(root, dir), { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) { if (!SKIP.has(e.name)) walk(rel, out); } else out.push(rel);
  }
  return out;
}

let files;
let mode;
if (args._.length) {
  mode = 'paths';
  files = args._.flatMap((p) => {
    const rel = slash(relative(root, resolve(p)));
    try { return statSync(join(root, rel)).isDirectory() ? walk(rel) : [rel]; } catch { return []; }
  });
} else if (args.all) {
  mode = 'all';
  files = isGit ? (lib.tryGit(root, ['ls-files', '-co', '--exclude-standard']) || '').split('\n') : walk('');
} else {
  mode = 'scope';
  const scope = JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL('./scope.mjs', import.meta.url))], { cwd: root, encoding: 'utf8' }));
  files = (scope.files || []).filter((f) => f.status !== 'D').map((f) => f.path);
}
files = [...new Set(files.map(slash).filter(Boolean))].filter((f) => !f.split('/').some((s) => SKIP.has(s)));
const inBuild = (f) => BUILD_DIRS.some((d) => f.startsWith(d + '/'));
const buildFiles = mode === 'all' ? BUILD_DIRS.filter((d) => existsSync(join(root, d))).flatMap((d) => walk(d)) : [];
if (mode === 'all') files = files.filter((f) => !inBuild(f)); // build output is scanned once, as client code

// Severity if the hit is real: BLOCKER, MAJOR, MINOR or NOTE.
const SECRET_RULES = [
  ['private-key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP |ENCRYPTED )?PRIVATE KEY-----/],
  ['aws-access-key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['github-token', /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{60,}\b/],
  ['anthropic-key', /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ['openai-key', /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}/],
  ['stripe-secret', /\b(?:sk|rk)_live_[0-9A-Za-z]{20,}\b/],
  ['slack-token', /\bxox[abposr]-[A-Za-z0-9-]{10,}/],
  ['google-api-key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['sendgrid-key', /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/],
  ['twilio-key', /\bSK[0-9a-f]{32}\b/],
  ['supabase-service-role', /service_role["']?\s*[:=]\s*["'](eyJ[A-Za-z0-9_-]{20,})/i],
  ['db-url-with-password', /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^:\s"'/]+:([^@\s"']{4,})@/i],
  ['generic-secret', /(?:api[_-]?key|secret|token|passw(?:or)?d|client[_-]?secret|private[_-]?key)["']?\s*[:=]\s*["']([^"'\s]{12,})["']/i],
];
// Checked against the value only, so a real key on a line that also mentions "example.com" still counts.
const PLACEHOLDER = /x{6,}|\*{4,}|your[_-]|example|changeme|dummy|placeholder|<[^>]+>|\$\{|^(?:pass(?:word)?|postgres|root|admin|secret|test)$/i;

const SQL_CALL = /\b(?:query|execute|exec|raw|prepare|\$?queryRawUnsafe|\$?executeRawUnsafe)\s*\(/;
const SQL_TEXT = /\b(?:SELECT\b.*\bFROM|INSERT\s+INTO|UPDATE\s+[\w."`]+\s+SET|DELETE\s+FROM)\b/i;
const SQL_DYNAMIC = /["']\s*\+|\+\s*["']|\(\s*`[^`]*\$\{|=\s*`[^`]*\$\{|\bf["'][^"']*\{|\.format\(|["']\s*%\s*[\w(]/;

const CODE_RULES = [
  ['client-env-secret', 'BLOCKER', /\b(?:NEXT_PUBLIC|VITE|REACT_APP|EXPO_PUBLIC|PUBLIC|NUXT_PUBLIC|GATSBY)_[A-Z0-9_]*(?:SECRET|PRIVATE|SERVICE_ROLE|PASSWORD|ADMIN)[A-Z0-9_]*/, 'secret-looking value exposed to the client through a public env prefix'],
  ['command-exec', 'BLOCKER', /\bspawn(?:Sync)?\s*\([^)]*shell\s*:\s*true|subprocess\.\w+\([^)]*shell\s*=\s*True|\bos\.system\s*\(|(?:^|[^\w.]|child_process\.)exec(?:Sync)?\s*\(\s*(?:`[^`]*\$\{|[^,)]*\+)|Process\.Start\s*\([^)]*(?:\+|\$")|Runtime\.getRuntime\(\)\.exec/, 'shell command built from strings: possible command injection'],
  ['eval', 'BLOCKER', /\beval\s*\(|\bnew\s+Function\s*\(|setTimeout\s*\(\s*["'`]/, 'dynamic code execution'],
  ['xss-sink', 'BLOCKER', /dangerouslySetInnerHTML|\.innerHTML\s*=|\.outerHTML\s*=|insertAdjacentHTML\s*\(|document\.write\s*\(|v-html=|\[innerHTML\]|bypassSecurityTrust/, 'HTML sink: only safe if the input is trusted or sanitized (DOMPurify)'],
  ['cors-wildcard', 'MAJOR', /Access-Control-Allow-Origin["']?\s*[,:=]\s*["']\*|\borigin\s*:\s*(?:["']\*["']|true)\b|AllowAnyOrigin\(\)|CORS_ORIGIN_ALLOW_ALL\s*=\s*True|allow_origins\s*=\s*\[\s*["']\*/, 'CORS allows any origin (BLOCKER if credentials are allowed too)'],
  ['tls-disabled', 'BLOCKER', /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*["']?0|\bverify\s*=\s*False|InsecureSkipVerify\s*:\s*true|ServerCertificateValidationCallback\s*=|onReceivedSslError|NSAllowsArbitraryLoads|usesCleartextTraffic="true"/, 'TLS certificate checks off, or cleartext allowed'],
  ['plain-http', 'MAJOR', /\b(?:fetch|axios\.\w+|got|http\.get|urlopen|requests\.\w+|DownloadFile\w*|GetAsync|GetStringAsync)\s*\(\s*["'`]http:\/\/(?!localhost|127\.|0\.0\.0\.0|\[::1\])/, 'request over plain HTTP: anyone on the network can read or swap it (BLOCKER for updates and downloads)'],
  ['debug-on', 'MAJOR', /\bDEBUG\s*=\s*(?:True|true|1)\b|app\.run\([^)]*debug\s*=\s*True|app\.debug\s*=\s*True|UseDeveloperExceptionPage\(\)|android:debuggable="true"|display_errors\s*=\s*On/i, 'debug mode on: make sure it is off in production'],
  ['weak-hash', 'BLOCKER', /\b(?:md5|sha1)\b[^\n]{0,40}passw|passw[^\n]{0,40}\b(?:md5|sha1|sha256)\b|createHash\(\s*["'](?:md5|sha1)["']\s*\)[^\n]*pass/i, 'weak password hashing: use Argon2id or bcrypt'],
  ['jwt-insecure', 'BLOCKER', /algorithms?\s*[:=]\s*\[?\s*["']none["']|jwt\.decode\([^)]*verify\s*=\s*False|verify_signature["']?\s*:\s*False|ignoreExpiration\s*:\s*true/i, 'JWT not fully verified'],
  ['hardcoded-signing-secret', 'BLOCKER', /(?:jwt|session|cookie)[_-]?secret["']?\s*[:=]\s*["'][^"']+["']|\|\|\s*["'](?:secret|devsecret|changeme|supersecret)["']/i, 'hard-coded or fallback signing secret'],
  ['cookie-flags', 'MAJOR', /httpOnly\s*:\s*false|secure\s*:\s*false|SESSION_COOKIE_SECURE\s*=\s*False|HttpOnly\s*=\s*false/i, 'cookie without HttpOnly or Secure'],
  ['unsafe-deserialize', 'BLOCKER', /pickle\.loads?\(|yaml\.load\((?![^)]*SafeLoader)|BinaryFormatter|ObjectInputStream|node-serialize|\bunserialize\(/, 'unsafe deserialization'],
  ['token-in-storage', 'MAJOR', /localStorage\.setItem\(\s*["'][^"']*(?:token|jwt|session|auth)[^"']*["']/i, 'auth token in localStorage, readable by any XSS'],
  ['open-redirect', 'MAJOR', /res\.redirect\(\s*req\.(?:query|body|params)|redirect\(\s*request\.(?:args|GET|form)/, 'redirect to a user-supplied URL'],
  ['firebase-open-rules', 'BLOCKER', /allow\s+read\s*,\s*write\s*:\s*if\s+true|allow\s+(?:read|write)\s*:\s*if\s+true/, 'Firebase rules open to everyone', /\.rules$/],
  ['rls-disabled', 'BLOCKER', /disable\s+row\s+level\s+security/i, 'Row Level Security turned off', /\.sql$/],
  ['postmessage-star', 'MAJOR', /postMessage\([^)]*,\s*["']\*["']\s*\)/, 'postMessage to any origin'],
  ['electron-unsafe', 'BLOCKER', /nodeIntegration\s*:\s*true|contextIsolation\s*:\s*false|webSecurity\s*:\s*false|sandbox\s*:\s*false/, 'unsafe Electron window setting'],
];

const findings = [];
const add = (rule, severity, path, line, message, preview = '') => findings.push({ rule, severity, path, line, message, preview });
const tracked = (f) => isGit && lib.tryGit(root, ['ls-files', '--error-unmatch', '--', f]) !== null;

function scanText(file, text, built) {
  if (text.includes('\u0000')) return; // binary
  const isTest = /(^|\/)(tests?|__tests__|spec|fixtures?|mocks?)(\/|$)|\.(test|spec)\./i.test(file);
  const isDoc = /\.(md|txt)$/i.test(file);
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.length > 5000 ? raw.slice(0, 5000) : raw;
    for (const [rule, re] of SECRET_RULES) {
      const m = re.exec(line);
      if (!m) continue;
      const value = m[1] || m[0];
      if (PLACEHOLDER.test(value)) continue;
      add(rule, built ? 'BLOCKER' : isTest || isDoc ? 'MAJOR' : 'BLOCKER', file, i + 1,
        built ? 'secret in built client output' : 'possible secret in source', value.slice(0, 4) + '…');
      break;
    }
    if (built || isDoc) return;
    if (SQL_TEXT.test(line) && SQL_DYNAMIC.test(line)) {
      add('sql-concat', isTest ? 'MINOR' : SQL_CALL.test(line) ? 'BLOCKER' : 'MAJOR', file, i + 1, 'SQL built from strings: use parameters', line.trim().slice(0, 120));
    }
    for (const [rule, sev, re, msg, only] of CODE_RULES) {
      if (only && !only.test(file)) continue;
      if (re.test(line)) add(rule, isTest ? 'MINOR' : sev, file, i + 1, msg, line.trim().slice(0, 120));
    }
  });
}

function readSmall(file) {
  try {
    const full = join(root, file);
    return statSync(full).size > 2_000_000 ? null : readFileSync(full, 'utf8');
  } catch { return null; }
}

for (const f of files) {
  const name = f.split('/').pop();
  if (/^\.env(\.[\w-]+)?$/.test(name) && !/\.(example|sample|template|defaults?)$/.test(name)) {
    const t = tracked(f);
    add('env-file', t ? 'BLOCKER' : 'NOTE', f, 1, t ? '.env file committed to git: rotate every secret in it' : '.env file present, not tracked: keep it in .gitignore');
  }
  if (/\.(pem|key|p12|pfx|keystore|jks|sqlite3?|db|sql\.gz|dump|bak)$/i.test(name) && tracked(f)) {
    add('sensitive-file-tracked', 'BLOCKER', f, 1, 'key, keystore, database or backup file committed to git');
  }
  if (!TEXT.test(f)) continue;
  const text = readSmall(f);
  if (text != null) scanText(f, text, false);
}
for (const f of buildFiles) {
  if (!/\.(m?js|html?|json|map|css)$/i.test(f)) continue;
  const text = readSmall(f);
  if (text != null) scanText(f, text, true);
}

// Repo-level checks, ship mode only: they describe the project, not the change.
const checks = {};
if (mode === 'all') {
  const has = (p) => existsSync(join(root, p));
  const gi = has('.gitignore') ? readFileSync(join(root, '.gitignore'), 'utf8') : '';
  checks.gitignoreCoversEnv = /(^|\n)\s*\/?\.env/.test(gi);
  if (!checks.gitignoreCoversEnv) add('gitignore-env', files.some((f) => /(^|\/)\.env/.test(f)) ? 'MAJOR' : 'NOTE', '.gitignore', 1, '.env is not in .gitignore');
  const manifests = { 'package.json': ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'bun.lock'], 'pyproject.toml': ['poetry.lock', 'uv.lock', 'pdm.lock'], Pipfile: ['Pipfile.lock'], Gemfile: ['Gemfile.lock'], 'Cargo.toml': ['Cargo.lock'], 'go.mod': ['go.sum'], 'composer.json': ['composer.lock'] };
  for (const [m, locks] of Object.entries(manifests)) {
    if (has(m) && !locks.some(has)) add('no-lockfile', 'MAJOR', m, 1, `no lockfile next to ${m}: installs are not reproducible`);
  }
  const pkg = lib.readJson(join(root, 'package.json'));
  for (const [k, v] of Object.entries(pkg?.scripts || {})) {
    if (/^(pre|post)?install$/.test(k)) add('install-script', 'NOTE', 'package.json', 1, `install script "${k}": ${String(v).slice(0, 80)}`);
  }
  checks.ci = ['.github/workflows', '.gitlab-ci.yml', 'azure-pipelines.yml', '.circleci', 'bitbucket-pipelines.yml'].some(has);
  if (!checks.ci) add('no-ci', 'NOTE', '.', 1, 'no CI config: checks only run when someone remembers to');
}

const ORDER = { BLOCKER: 0, MAJOR: 1, MINOR: 2, NOTE: 3 };
findings.sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || a.path.localeCompare(b.path) || a.line - b.line);
const counts = Object.fromEntries(Object.keys(ORDER).map((k) => [k, findings.filter((f) => f.severity === k).length]));
const LIMIT = 40;
console.log(JSON.stringify({
  ok: counts.BLOCKER === 0,
  mode, scanned: files.length, buildFilesScanned: buildFiles.length, counts, checks,
  findings: findings.slice(0, LIMIT),
  more: Math.max(0, findings.length - LIMIT),
}, null, 2));
process.exit(counts.BLOCKER ? 1 : 0);
