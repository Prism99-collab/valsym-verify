#!/usr/bin/env node
// Safe live probe of a site the user owns: GET and HEAD only, about 40 requests, no attack payloads.
// Checks the HTTPS redirect, security headers, cookie flags, CORS, exposed files and leaky error pages.
// Usage: node probe.mjs <url> [--owned]
//   --owned is required for anything but localhost, 127.0.0.1, *.local, *.test or *.localhost,
//   and may only be passed after the user confirmed the site is theirs (saved as live.siteUrl).
// On a local dev server, header findings are notes only: the host or CDN sets them in production.
const args = process.argv.slice(2);
const target = args.find((a) => !a.startsWith('--'));
const owned = args.includes('--owned');
const out = (o, code) => { console.log(JSON.stringify(o, null, 2)); process.exit(code); };
if (!target) out({ ok: false, error: 'usage: node probe.mjs <url> [--owned]' }, 2);
let base;
try { base = new URL(target); } catch { out({ ok: false, error: 'invalid URL' }, 2); }
const local = /^(localhost|127\.0\.0\.1|\[::1\]|.+\.local|.+\.test|.+\.localhost)$/i.test(base.hostname);
if (!local && !owned) out({ ok: false, error: 'Not a local URL. Ask the user to confirm they own this site, then re-run with --owned.' }, 2);

const findings = [];
const HEADER_RULES = new Set(['hsts-missing', 'hsts-short', 'csp-missing', 'csp-unsafe-inline', 'csp-unsafe-eval', 'clickjacking', 'nosniff-missing', 'referrer-policy-missing', 'permissions-policy-missing', 'version-leak']);
const add = (rule, severity, message, evidence = '') => findings.push({
  rule, severity: local && HEADER_RULES.has(rule) ? 'NOTE' : severity, message, evidence,
});

async function req(url, opts = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 10000);
  try {
    return await fetch(url, { redirect: 'manual', ...opts, headers: { 'User-Agent': 'gbd-loop-probe/1.0 (owner-run check)', ...(opts.headers || {}) }, signal: ctl.signal });
  } catch (e) { return { error: String(e.cause?.code || e.message) }; } finally { clearTimeout(t); }
}
const body = async (r) => { try { return (await r.text()).slice(0, 4000); } catch { return ''; } };

const main = await req(base.href, { redirect: 'follow' });
if (main.error) out({ ok: false, error: `could not reach ${base.href}: ${main.error}` }, 2);
const h = main.headers;
const finalUrl = new URL(main.url || base.href);
const https = finalUrl.protocol === 'https:';

// 1. HTTPS
if (!local) {
  if (!https) add('no-https', 'BLOCKER', 'site is served over plain HTTP');
  const httpUrl = new URL(finalUrl.href); httpUrl.protocol = 'http:';
  const r = await req(httpUrl.href);
  if (!r.error && !(r.status >= 300 && r.status < 400 && (r.headers.get('location') || '').startsWith('https:'))) {
    add('no-https-redirect', 'BLOCKER', 'HTTP does not redirect to HTTPS', `${httpUrl.href} -> ${r.status}`);
  }
}

// 2. Security headers
const hsts = h.get('strict-transport-security');
if (https && !hsts) add('hsts-missing', 'MAJOR', 'Strict-Transport-Security missing');
else if (hsts && Number(/max-age=(\d+)/.exec(hsts)?.[1] || 0) < 15552000) add('hsts-short', 'MINOR', 'HSTS max-age under 180 days', hsts);
const csp = h.get('content-security-policy');
if (!csp) add('csp-missing', 'MAJOR', 'Content-Security-Policy missing');
else {
  const script = /script-src([^;]*)/.exec(csp)?.[1] ?? /default-src([^;]*)/.exec(csp)?.[1] ?? '';
  if (/'unsafe-inline'/.test(script) && !/'nonce-|'sha(256|384|512)-|'strict-dynamic'/.test(script)) add('csp-unsafe-inline', 'MAJOR', "CSP allows 'unsafe-inline' scripts", csp.slice(0, 200));
  if (/'unsafe-eval'/.test(script)) add('csp-unsafe-eval', 'MINOR', "CSP allows 'unsafe-eval'");
}
if (!/frame-ancestors/.test(csp || '') && !h.get('x-frame-options')) add('clickjacking', 'MAJOR', 'no frame-ancestors or X-Frame-Options: the page can be framed');
if ((h.get('x-content-type-options') || '').toLowerCase() !== 'nosniff') add('nosniff-missing', 'MINOR', 'X-Content-Type-Options: nosniff missing');
if (!h.get('referrer-policy')) add('referrer-policy-missing', 'MINOR', 'Referrer-Policy missing');
if (!h.get('permissions-policy')) add('permissions-policy-missing', 'MINOR', 'Permissions-Policy missing');
for (const k of ['x-powered-by', 'server', 'x-aspnet-version', 'x-aspnetmvc-version']) {
  const v = h.get(k);
  if (v && (k !== 'server' || /\d/.test(v))) add('version-leak', 'MINOR', `${k} header reveals the software`, `${k}: ${v}`);
}

// 3. Cookies
const cookies = typeof h.getSetCookie === 'function' ? h.getSetCookie() : (h.get('set-cookie') ? [h.get('set-cookie')] : []);
for (const c of cookies) {
  const name = c.split('=')[0];
  const lc = c.toLowerCase();
  const miss = [!/;\s*httponly/.test(lc) && 'HttpOnly', https && !/;\s*secure/.test(lc) && 'Secure', !/;\s*samesite=/.test(lc) && 'SameSite'].filter(Boolean);
  if (miss.length) add('cookie-flags', /sess|auth|token|jwt|sid|login/i.test(name) ? 'BLOCKER' : 'MINOR', `cookie "${name}" missing ${miss.join(', ')}`);
}

// 4. CORS
const evil = 'https://evil.example';
const cors = await req(finalUrl.href, { headers: { Origin: evil } });
if (!cors.error) {
  const acao = cors.headers.get('access-control-allow-origin');
  const creds = cors.headers.get('access-control-allow-credentials') === 'true';
  if (acao === evil) add('cors-reflects-origin', creds ? 'BLOCKER' : 'MAJOR', 'CORS reflects any Origin' + (creds ? ' with credentials' : ''), `ACAO: ${acao}`);
  else if (acao === '*' && creds) add('cors-star-credentials', 'BLOCKER', 'CORS * with credentials');
  else if (acao === '*') add('cors-star', 'NOTE', 'CORS allows any origin: fine only for public content without sign-in');
  const n = await req(finalUrl.href, { headers: { Origin: 'null' } });
  if (!n.error && n.headers.get('access-control-allow-origin') === 'null') add('cors-null-origin', 'BLOCKER', 'CORS allows the "null" origin');
}

// 5. Exposed files (GET only). A single-page app answers every path with its shell, so compare with a random path.
const origin = finalUrl.origin;
const soft = await req(`${origin}/gbd-should-not-exist-${Date.now()}`);
const softLen = soft.error ? -1 : (await body(soft)).length;
const PROBES = [
  ['/.env', /^[A-Z0-9_]+=.+/m, 'BLOCKER'], ['/.env.local', /^[A-Z0-9_]+=.+/m, 'BLOCKER'], ['/.env.production', /^[A-Z0-9_]+=.+/m, 'BLOCKER'],
  ['/.git/config', /\[core\]|\[remote/, 'BLOCKER'], ['/.git/HEAD', /^ref: refs\//, 'BLOCKER'],
  ['/.DS_Store', /Bud1/, 'MINOR'], ['/config.json', /"(?:password|secret|apiKey|api_key|token)"/i, 'BLOCKER'],
  ['/docker-compose.yml', /services:/, 'MAJOR'], ['/backup.zip', null, 'BLOCKER'], ['/backup.sql', /INSERT INTO|CREATE TABLE/i, 'BLOCKER'],
  ['/db.sqlite', /SQLite format/, 'BLOCKER'], ['/database.sql', /INSERT INTO|CREATE TABLE/i, 'BLOCKER'],
  ['/phpinfo.php', /phpinfo\(\)|PHP Version/, 'BLOCKER'], ['/server-status', /Apache Server Status/, 'MAJOR'],
  ['/actuator/env', /propertySources|activeProfiles/, 'BLOCKER'], ['/actuator', /_links/, 'MAJOR'],
  ['/debug', /traceback|stack|debug/i, 'MAJOR'], ['/_profiler', /Symfony Profiler/i, 'BLOCKER'],
  ['/wp-config.php.bak', /DB_PASSWORD/, 'BLOCKER'], ['/.npmrc', /_authToken/, 'BLOCKER'],
  ['/swagger.json', /"(?:swagger|openapi)"/, 'NOTE'], ['/openapi.json', /"openapi"/, 'NOTE'], ['/api-docs', /swagger|openapi/i, 'NOTE'],
  ['/graphql?query=%7B__schema%7Btypes%7Bname%7D%7D%7D', /"__schema"/, 'MINOR'],
  ['/uploads/', /Index of \//, 'MAJOR'], ['/.well-known/security.txt', /Contact:/i, 'GOOD'],
];
let securityTxt = false;
for (const [path, sig, sev] of PROBES) {
  const r = await req(origin + path);
  if (r.error || r.status !== 200) continue;
  const text = await body(r);
  if (softLen >= 0 && Math.abs(text.length - softLen) < 20 && !(sig && sig.test(text))) continue;
  const ct = r.headers.get('content-type') || '';
  if (sig ? sig.test(text) : !/text\/html/.test(ct)) {
    if (sev === 'GOOD') { securityTxt = true; continue; }
    add('exposed-file', sev, `${path} is publicly readable`, `${r.status} ${ct}`.trim());
  }
}
if (!securityTxt && !local) add('security-txt-missing', 'NOTE', 'no /.well-known/security.txt telling researchers how to report a problem');

// 6. Error leakage, source maps, mixed content, scripts without SRI
const bad = await req(`${origin}/%ff%fe'%22%3C%3E`);
if (!bad.error && /Traceback \(most recent call last\)|at [\w.$<>]+ \(.*:\d+:\d+\)|Exception in|stack trace|SQLSTATE|ORA-\d{5}|Warning: .* on line \d+|Whitelabel Error Page|DEBUG = True/i.test(await body(bad))) {
  add('error-leak', local ? 'NOTE' : 'MAJOR', 'error page shows a stack trace or internal details', `${bad.status}`);
}
const html = await body(await req(finalUrl.href));
const scripts = [...html.matchAll(/<script[^>]+src=["']([^"']+\.js)["']/gi)].map((m) => new URL(m[1], finalUrl).href).filter((u) => u.startsWith(origin)).slice(0, 3);
for (const s of scripts) {
  const r = await req(s + '.map');
  if (!r.error && r.status === 200 && /"sources"/.test(await body(r))) { add('public-source-map', local ? 'NOTE' : 'MINOR', 'JavaScript source maps are public', s + '.map'); break; }
}
if (https && /src=["']http:\/\//i.test(html)) add('mixed-content', 'MAJOR', 'page loads resources over plain HTTP');
const ext = [...html.matchAll(/<script[^>]+src=["'](https?:\/\/[^"']+)["'][^>]*>/gi)].filter((m) => !m[0].includes('integrity=') && !m[1].startsWith(origin));
if (ext.length) add('no-sri', 'MINOR', `${ext.length} third-party script(s) without Subresource Integrity`, ext.slice(0, 3).map((m) => m[1]).join(' '));

const ORDER = { BLOCKER: 0, MAJOR: 1, MINOR: 2, NOTE: 3 };
findings.sort((a, b) => ORDER[a.severity] - ORDER[b.severity]);
const counts = Object.fromEntries(Object.keys(ORDER).map((k) => [k, findings.filter((f) => f.severity === k).length]));
out({ ok: counts.BLOCKER === 0, url: finalUrl.href, local, status: main.status, counts, findings }, counts.BLOCKER ? 1 : 0);
