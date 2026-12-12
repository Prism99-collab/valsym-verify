#!/usr/bin/env node
// GBD report: turns one run's results (run.json) into a page the owner can read in a minute and track over time.
// Usage: node report.mjs <run.json>
// Writes .gbd/reports/<yyyy-mm-dd-hhmm>-<sha>.html (the report), .svg (summary diagram alone, for an inline widget)
// and .md (text record with a to-do list), then prints their paths as JSON.
// Time in the name: two runs on one commit never overwrite each other.
// The page has no outside requests: fonts, icons and charts are all inline, so it works offline and in a sandbox.
import { readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { dirname, resolve, join, basename } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as lib from './lib.mjs';

const src = process.argv[2];
if (!src) { console.log(JSON.stringify({ ok: false, error: 'usage: node report.mjs <run.json>' })); process.exit(1); }
const r = JSON.parse(readFileSync(src, 'utf8'));
const root = lib.repoRoot() || process.cwd();
const sha = r.sha || lib.tryGit(root, ['rev-parse', '--short', 'HEAD']) || 'nosha';
const branch = r.branch || lib.tryGit(root, ['rev-parse', '--abbrev-ref', 'HEAD']) || '';
const repo = r.repo || root.split('/').pop();
const list = (x) => (Array.isArray(x) ? x : []);
const SEV = ['BLOCKER', 'MAJOR', 'MINOR'];
const sev = (s) => (SEV.includes(String(s).toUpperCase()) ? String(s).toUpperCase() : 'MINOR');
const bySev = (a, b) => SEV.indexOf(sev(a.severity)) - SEV.indexOf(sev(b.severity));
const fixed = list(r.fixed).sort(bySev), open = list(r.open).sort(bySev), rejected = list(r.rejected);
const notChecked = list(r.notChecked), todo = list(r.todo);
const checks = r.checks || {};
// Verdict and score come from lib.rate, never from run.json, so they always follow the same rules.
const rating = lib.rate({ open, checks, notChecked });
const { verdict, score } = rating;
const openBy = Object.fromEntries(SEV.map((s) => [s, open.filter((f) => sev(f.severity) === s).length]));
const now = new Date();
const stamp = now.toISOString().slice(0, 16).replace('T', '-').replace(':', '');
const when = now.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const file = `${stamp}-${sha}`;

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cut = (s, n) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
// A check value starts with ok / fail / n/a / not checked, then the detail.
// Anything else ("2 open, 3 fixed") ran but found problems.
const state = (v) => { const s = String(v ?? '').trim().toLowerCase(); return /^(ok|pass)/.test(s) ? 'ok' : /^fail/.test(s) ? 'fail' : /^n\/a/.test(s) ? 'na' : /^not (checked|run)/.test(s) ? 'skip' : 'warn'; };
const detail = (v) => String(v ?? '').replace(/^\s*(ok|pass(ed)?|fail(ed)?|n\/a|not (checked|run))\s*[,:-]?\s*/i, '');

// ---- What the run covered: files and lines changed, and which checklists applied (from scope.mjs) ----
let scope = null;
try {
  const here = dirname(fileURLToPath(import.meta.url));
  const out = JSON.parse(execFileSync(process.execPath, [join(here, 'scope.mjs'), '--mode', r.mode || 'full', ...(r.base ? ['--base', r.base] : [])], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  let added = 0, removed = 0;
  for (const l of (out.base ? lib.tryGit(root, ['diff', '--numstat', out.base, '--']) || '' : '').split('\n')) {
    const [a, d] = l.split('\t'); if (/^\d+$/.test(a)) added += +a; if (/^\d+$/.test(d)) removed += +d;
  }
  for (const f of out.files.filter((x) => x.status === 'A')) { // untracked files are not in git diff
    if (lib.tryGit(root, ['ls-files', '--error-unmatch', '--', f.path]) !== null) continue;
    try { if (statSync(join(root, f.path)).size < 2_000_000) added += readFileSync(join(root, f.path), 'utf8').split('\n').length; } catch { /* unreadable */ }
  }
  const areas = out.checklists.review.map((p) => p.split('checklists/')[1].replace(/\.md$/, '').replace('security/', ''));
  scope = { files: out.files.length, added, removed, areas };
} catch { /* the report never fails for lack of scope */ }
const AREA = { security: 'Security basics', 'slop-and-design': 'Slop and design', 'web-frontend': 'Web front end', 'api-backend': 'API and server', auth: 'Sign-in and sessions', data: 'Database', infra: 'Hosting and CI', 'supply-chain': 'Dependencies', mobile: 'Mobile', desktop: 'Desktop app', 'ai-mcp': 'AI and MCP', release: 'Release' };

// ---- History: earlier runs from .gbd/history.jsonl, plus this one ----
const history = [];
try {
  for (const l of readFileSync(lib.gbdPath(root, 'history.jsonl'), 'utf8').split('\n')) {
    try { const h = JSON.parse(l); if (h && !h.skipped && h.score != null) history.push(h); } catch { /* skip bad line */ }
  }
} catch { /* first run */ }
const runs = [...history.slice(-9), { score: Number(score), verdict, blockers: openBy.BLOCKER, majors: openBy.MAJOR, minors: openBy.MINOR, date: now.toISOString(), current: true }];
const prev = history.at(-1);
const prevOpen = prev ? (prev.blockers || 0) + (prev.majors || 0) + (prev.minors || 0) : null;

// ---- Plain-words verdict ----
const tone = { READY: 'ok', 'READY WITH WARNINGS': 'warn', PARTIAL: 'warn' }[verdict] || 'bad';
const headline = {
  READY: 'Good to ship.',
  'READY WITH WARNINGS': `Can ship, but ${plural(openBy.MAJOR, 'problem')} should be fixed soon.`,
  PARTIAL: 'No blockers found, but some checks could not run.',
}[verdict] || `Do not ship yet: ${[openBy.BLOCKER ? plural(openBy.BLOCKER, 'blocking problem') + ' left' : '', rating.failed.length ? rating.failed.join(' and ') + ' failed' : ''].filter(Boolean).join(', ')}.`;
const maths = `<div class="maths" aria-label="How the score was made"><span class="m0">10</span>${rating.reasons.map((x) => `<span class="ded">${String(x.points).replace('-', '−')} <small>${esc(x.why)}</small></span>`).join('')}<span class="m0">= ${score}</span>${rating.capNote ? `<small class="cap">${esc(rating.capNote)}</small>` : ''}</div>`;
const ran = Object.values(checks).filter((v) => !['na', 'skip'].includes(state(v))).length;
const applies = Object.values(checks).filter((v) => state(v) !== 'na').length;
const gateOpen = /^open/i.test(r.shipGate || '');

// ---- Small inline SVG pieces ----
const ICON = {
  ok: '<path d="M4 8.5l2.5 2.5L12 5.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  fail: '<path d="M5 5l6 6M11 5l-6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  na: '<path d="M5 8h6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  warn: '<path d="M8 4.5v4.5M8 11.3v.2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  skip: '<circle cx="8" cy="8" r="4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-dasharray="2.2 2"/>',
};
const icon = (k) => `<svg class="ic ${k}" viewBox="0 0 16 16" aria-hidden="true">${ICON[k]}</svg>`;
const C = 2 * Math.PI * 34;
const ring = `<svg class="ring ${tone}" viewBox="0 0 80 80" role="img" aria-label="Score ${esc(score ?? '?')} of 10"><circle cx="40" cy="40" r="34" class="track"/><circle cx="40" cy="40" r="34" class="val" stroke-dasharray="${(Math.max(0, Math.min(10, Number(score) || 0)) / 10 * C).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 40 40)"/><text x="40" y="38" text-anchor="middle">${esc(score ?? '?')}</text><text x="40" y="54" text-anchor="middle" class="of">of 10</text></svg>`;
const vtone = (v) => ({ READY: 'ok', 'READY WITH WARNINGS': 'warn', PARTIAL: 'warn' }[v] || 'bad');
const trend = (() => {
  const bw = 26, gap = 10, H = 70, w = runs.length * (bw + gap);
  const bars = runs.map((h, i) => {
    const s = Math.max(0, Math.min(10, Number(h.score) || 0)), bh = Math.max(3, s / 10 * H), x = i * (bw + gap);
    const d = new Date(h.date), lbl = isNaN(d) ? '' : `${d.getDate()}/${d.getMonth() + 1}`;
    return `<g><title>${esc(`${lbl}: ${h.verdict}, ${s}/10, ${(h.blockers || 0) + (h.majors || 0) + (h.minors || 0)} open`)}</title>`
      + `<rect x="${x}" y="${H - bh + 14}" width="${bw}" height="${bh}" rx="4" class="bar ${vtone(h.verdict)}${h.current ? ' now' : ''}"/>`
      + `<text x="${x + bw / 2}" y="${H - bh + 9}" text-anchor="middle" class="bv">${s}</text>`
      + `<text x="${x + bw / 2}" y="${H + 30}" text-anchor="middle" class="bl">${h.current ? 'now' : lbl}</text></g>`;
  }).join('');
  return `<svg class="trend" viewBox="0 0 ${w} ${H + 36}" width="${w}" role="img" aria-label="Score of the last ${runs.length} runs">${bars}</svg>`;
})();

// ---- Building blocks ----
const block = (label, s, cls = '', where = '') => (s ? `<figure class="code ${cls}"><figcaption><span>${esc(label)}</span>${where ? `<code>${esc(where)}</code>` : ''}<button type="button" class="copy" data-copy>Copy</button></figcaption><pre><code>${esc(String(s).replace(/\s+$/, ''))}</code></pre></figure>` : '');
const tag = (s) => `<span class="sev ${s.toLowerCase()}">${s}</span>`;
function card(f, kind, i) {
  const s = sev(f.severity), id = `${kind}-${i}`;
  const body = kind === 'fixed'
    ? `<div class="pair">${block('Before', f.before || f.code, 'old')}${block('After', f.after || f.fixCode, 'new')}</div>${f.fix ? `<p class="fixline"><b>What changed:</b> ${esc(f.fix)}</p>` : ''}`
    : `${block('The code', f.code, '', f.where)}${f.fix ? `<p class="fixline"><b>How to fix:</b> ${esc(f.fix)}</p>` : ''}${block('Suggested change', f.fixCode, 'new')}`;
  return `<details class="card ${s.toLowerCase()} ${kind}" id="${id}" data-sev="${s}"${kind === 'open' ? ' open' : ''}>
<summary>${tag(s)}${f.area ? `<span class="area">${esc(f.area)}</span>` : ''}<span class="ttl">${esc(f.title || f.problem || '')}</span><code class="loc">${esc(f.where || '')}</code></summary>
<div class="cbody"><div class="ww">${f.what || f.problem ? `<div><h4>What is wrong</h4><p>${esc(f.what || f.problem)}</p></div>` : ''}${f.why ? `<div><h4>Why it matters</h4><p>${esc(f.why)}</p></div>` : ''}</div>${body}</div>
</details>`;
}
const rejCard = (f, i) => `<details class="card rejected" id="rejected-${i}"><summary><span class="sev gray">DROPPED</span><span class="ttl">${esc(f.claim || f.title || 'Reviewer claim')}</span><code class="loc">${esc(f.where || '')}</code></summary>
<div class="cbody"><p><b>Why it was dropped:</b> ${esc(f.why)}</p>${block('The code', f.code, '', f.where)}</div></details>`;

const todoItems = [
  ...open.map((f, i) => ({ id: `open-${i}`, html: `${tag(sev(f.severity))}<a href="#open-${i}">${esc(f.title || f.problem || '')}</a><code>${esc(f.where || '')}</code>` })),
  ...todo.map((t, i) => ({ id: `you-${i}`, html: `<span class="sev you">YOU</span><span>${esc(t)}</span>` })),
];
const checkTiles = Object.entries(checks).map(([k, v]) => `<li class="chk ${state(v)}">${icon(state(v))}<div><b>${esc(k)}</b><span>${esc(detail(v) || { ok: 'passed', fail: 'failed', na: 'not part of this project', skip: 'could not run', warn: 'found problems' }[state(v)])}</span></div></li>`).join('');
const delta = prev ? (() => {
  const ds = Number(score) - Number(prev.score), now = openBy.BLOCKER + openBy.MAJOR + openBy.MINOR;
  const sTxt = ds === 0 ? 'same score as last run' : `${ds > 0 ? '+' : ''}${Math.round(ds * 10) / 10} since last run`;
  return `<p class="delta ${ds > 0 ? 'up' : ds < 0 ? 'down' : ''}">${esc(sTxt)} · open problems ${prevOpen} → ${now}</p>`;
})() : '<p class="delta">First run in this repo. Later runs show the trend here.</p>';

const title = `GBD report: ${verdict}, score ${score ?? '?'} of 10`;
const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>
:root{color-scheme:light dark;--fg:#1d1d1b;--mut:#62615c;--bg:#f6f5f1;--card:#fff;--line:#e3e1d9;--code:#f3f2ed;
--ok:#2c6e2f;--okb:#e8f3e4;--warn:#8a5200;--warnb:#fcf0da;--bad:#a42424;--badb:#fcebea;--blue:#1d5a96;--blueb:#e6eff9;--gray:#5f5e5a;--grayb:#efede6;--acc:#3b4cca}
@media(prefers-color-scheme:dark){:root{--fg:#ecebe6;--mut:#a9a79f;--bg:#181817;--card:#222220;--line:#34332f;--code:#2a2a27;
--ok:#8fd18f;--okb:#1d3320;--warn:#f0b85a;--warnb:#3a2c12;--bad:#f39a96;--badb:#3d1c1b;--blue:#8ab9ee;--blueb:#18293d;--gray:#b4b2a9;--grayb:#2c2b28;--acc:#9aa6ff}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.wrap{max-width:900px;margin:0 auto;padding:20px 18px 40px}
a{color:var(--acc)}code,pre{font-family:ui-monospace,"Cascadia Code",Consolas,monospace}
h2{font-size:17px;font-weight:600;margin:30px 0 12px;display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 10px}h2 small{font-weight:400;color:var(--mut);font-size:13px}
h4{margin:0 0 2px;font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--mut);font-weight:600}
.top{display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center;color:var(--mut);font-size:13px;margin-bottom:12px}
.top b{color:var(--fg);font-weight:600;font-size:14px}.top code{font-size:12.5px}
.panel{background:var(--card);border:1px solid var(--line);border-radius:14px}
.hero{display:grid;grid-template-columns:auto 1fr;gap:20px;padding:20px 22px;align-items:center;border-left:6px solid var(--c)}
.hero.ok{--c:var(--ok);--cb:var(--okb)}.hero.warn{--c:var(--warn);--cb:var(--warnb)}.hero.bad{--c:var(--bad);--cb:var(--badb)}
.ring{width:92px;height:92px}.ring .track{fill:none;stroke:var(--line);stroke-width:8}.ring .val{fill:none;stroke-width:8;stroke-linecap:round}
.ring.ok .val{stroke:var(--ok)}.ring.warn .val{stroke:var(--warn)}.ring.bad .val{stroke:var(--bad)}
.ring text{fill:var(--fg);font:600 24px system-ui,sans-serif}.ring .of{font-size:10px;font-weight:400;fill:var(--mut)}
.verdict{display:inline-block;font-size:12px;font-weight:700;letter-spacing:.05em;color:var(--c);background:var(--cb);border-radius:6px;padding:3px 9px}
.headline{font-size:21px;font-weight:600;margin:6px 0 4px;line-height:1.3}.summary{margin:0;color:var(--mut)}
.maths{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:8px 0 6px;font-size:13px}
.maths .m0{font-weight:700;font-variant-numeric:tabular-nums}.ded{background:var(--grayb);border-radius:6px;padding:2px 8px;font-weight:600;font-variant-numeric:tabular-nums}
.ded small{font-weight:400;color:var(--mut);font-size:12.5px}.maths .cap{flex-basis:100%;color:var(--mut)}
.next{margin-top:12px;padding:10px 12px;border-radius:10px;background:var(--cb)}.next b{color:var(--c)}
.gate{display:inline-flex;gap:6px;align-items:center;font-size:12.5px;margin-top:10px;color:var(--mut)}.gate i{width:8px;height:8px;border-radius:50%;background:var(--gray)}.gate.open i{background:var(--ok)}
.stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-top:12px}
.stat{padding:12px 14px;text-decoration:none;color:inherit;display:block}.stat:hover{border-color:var(--acc)}
.stat strong{display:block;font-size:26px;font-weight:600;line-height:1.1}.stat span{font-size:13px;color:var(--mut)}
.stat.ok strong{color:var(--ok)}.stat.bad strong{color:var(--bad)}.stat.warn strong{color:var(--warn)}
.mini{display:flex;flex-wrap:wrap;gap:4px 6px;margin-top:4px}.mini .sev{font-size:10px}
.two{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:12px;margin-top:12px}
.box{padding:14px 16px}.box h3{margin:0 0 8px;font-size:14px;font-weight:600}
.trend{max-width:100%;height:auto;display:block}.bar.ok{fill:var(--ok)}.bar.warn{fill:var(--warn)}.bar.bad{fill:var(--bad)}.bar{opacity:.45}.bar.now{opacity:1}
.bv{font-size:10px;fill:var(--mut)}.bl{font-size:10px;fill:var(--mut)}.delta{margin:6px 0 0;font-size:13px;color:var(--mut)}.delta.up{color:var(--ok)}.delta.down{color:var(--bad)}
.scope p{margin:0 0 8px;font-size:14px}.chips{display:flex;flex-wrap:wrap;gap:6px}.chip{font-size:12px;padding:3px 9px;border-radius:999px;background:var(--grayb);color:var(--fg)}
.checks{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:8px}
.chk{display:flex;gap:10px;align-items:flex-start;padding:10px 12px;background:var(--card);border:1px solid var(--line);border-radius:10px}
.chk b{display:block;font-size:14px;text-transform:capitalize}.chk span{font-size:13px;color:var(--mut)}
.ic{flex:none;width:22px;height:22px;padding:3px;border-radius:50%}.ic.ok{color:var(--ok);background:var(--okb)}.ic.fail{color:var(--bad);background:var(--badb)}.ic.na{color:var(--gray);background:var(--grayb)}.ic.warn{color:var(--warn);background:var(--warnb)}.ic.skip{color:var(--gray);background:var(--grayb)}
.todo{list-style:none;margin:0;padding:6px 0}.todo li{display:flex;gap:10px;align-items:center;padding:8px 16px;border-top:1px solid var(--line);flex-wrap:wrap}.todo li:first-child{border-top:0}
.todo input{width:18px;height:18px;accent-color:var(--ok);flex:none}.todo li.done a,.todo li.done>span:not(.sev){text-decoration:line-through;color:var(--mut)}
.todo code{font-size:12px;color:var(--mut);margin-left:auto}.progress{font-weight:400;color:var(--mut);font-size:13px}
.empty{padding:14px 16px;color:var(--mut);margin:0}
.sev{font-size:11px;font-weight:700;letter-spacing:.04em;padding:2px 7px;border-radius:5px;white-space:nowrap}
.sev.blocker{color:var(--bad);background:var(--badb)}.sev.major{color:var(--warn);background:var(--warnb)}.sev.minor{color:var(--blue);background:var(--blueb)}.sev.gray{color:var(--gray);background:var(--grayb)}.sev.you{color:var(--acc);background:var(--grayb)}
.legend{font-size:13px;color:var(--mut);margin:-4px 0 10px;display:flex;flex-wrap:wrap;gap:4px 16px}
.filters{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px}.filters button{font:inherit;font-size:13px;padding:5px 12px;border-radius:999px;border:1px solid var(--line);background:var(--card);color:var(--fg);cursor:pointer}
.filters button[aria-pressed=true]{background:var(--fg);color:var(--bg);border-color:var(--fg)}
.card{background:var(--card);border:1px solid var(--line);border-left:5px solid var(--gray);border-radius:12px;margin:10px 0;overflow:hidden}
.card.blocker{border-left-color:var(--bad)}.card.major{border-left-color:var(--warn)}.card.minor{border-left-color:var(--blue)}.card.fixed{border-left-color:var(--ok)}
.card summary{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:12px 16px;cursor:pointer;list-style:none}.card summary::-webkit-details-marker{display:none}
.card summary::after{content:"+";margin-left:8px;color:var(--mut);font-size:18px;line-height:1}.card[open] summary::after{content:"−"}
.ttl{font-weight:600;flex:1 1 280px}.loc{font-size:12px;color:var(--mut)}.area{font-size:11px;color:var(--mut);border:1px solid var(--line);border-radius:5px;padding:1px 6px}
.cbody{padding:0 16px 14px}.ww{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px 20px;margin-bottom:6px}.ww p,.cbody p{margin:0 0 8px}
.code{margin:8px 0;border:1px solid var(--line);border-radius:10px;overflow:hidden}
.code figcaption{display:flex;gap:10px;align-items:center;padding:5px 10px;font-size:12px;color:var(--mut);background:var(--grayb)}.code figcaption code{font-size:11.5px}
.copy{margin-left:auto;font:inherit;font-size:11.5px;border:1px solid var(--line);background:var(--card);color:var(--fg);border-radius:6px;padding:2px 8px;cursor:pointer}
.code pre{margin:0;padding:10px 12px;background:var(--code);overflow-x:auto;font-size:12.5px;line-height:1.5}
.code.old pre{background:var(--badb)}.code.new pre{background:var(--okb)}
.pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:10px}
.fixline{margin:6px 0 0}ul.plain{margin:0;padding:10px 16px 10px 34px}ul.plain li{margin:4px 0}
footer{margin-top:30px;font-size:12.5px;color:var(--mut);display:grid;gap:3px}
button:focus-visible,a:focus-visible,summary:focus-visible,input:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
@media(max-width:700px){.hero{grid-template-columns:1fr}.stats{grid-template-columns:repeat(2,minmax(0,1fr))}.two{grid-template-columns:1fr}.todo code{margin-left:28px}}
@media print{body{background:#fff}.filters,.copy{display:none}details.card{break-inside:avoid}}
</style></head><body><div class="wrap">
<div class="top"><b>GBD report</b><span>${esc(repo)}</span>${branch ? `<span>branch <code>${esc(branch)}</code></span>` : ''}<span>commit <code>${esc(sha)}</code></span><span>${esc(r.mode || 'full')} mode · round ${esc(r.round ?? 1)} of ${esc(r.maxRounds ?? 3)}</span><span>${esc(when)}</span></div>

<section class="panel hero ${tone}" aria-label="Verdict">${ring}<div>
<span class="verdict">${esc(verdict)}</span>
<p class="headline">${esc(headline)}</p>
${maths}
${r.summary ? `<p class="summary">${esc(r.summary)}</p>` : ''}
${r.next ? `<div class="next"><b>Next step:</b> ${esc(r.next)}</div>` : ''}
<div class="gate${gateOpen ? ' open' : ''}"><i></i>Ship gate: ${esc(r.shipGate || 'closed, run /GBD_loop ship to open it')}</div>
</div></section>

<div class="stats">
<a class="panel stat ${openBy.BLOCKER ? 'bad' : open.length ? 'warn' : 'ok'}" href="#open"><strong>${open.length}</strong><span>to fix</span><div class="mini">${SEV.filter((s) => openBy[s]).map((s) => `<span class="sev ${s.toLowerCase()}">${openBy[s]} ${s}</span>`).join('')}</div></a>
<a class="panel stat ok" href="#fixed"><strong>${fixed.length}</strong><span>fixed in this run</span></a>
<a class="panel stat" href="#rejected"><strong>${rejected.length}</strong><span>false alarms dropped</span></a>
<a class="panel stat ${notChecked.length ? 'warn' : ''}" href="#notchecked"><strong>${notChecked.length}</strong><span>checks that could not run</span></a>
</div>

<div class="two">
<div class="panel box"><h3>Score over time</h3>${trend}${delta}</div>
<div class="panel box scope"><h3>What this run looked at</h3>${scope ? `<p>${plural(scope.files, 'file')} changed${scope.added || scope.removed ? `, <span style="color:var(--ok)">+${scope.added}</span> <span style="color:var(--bad)">−${scope.removed}</span> lines` : ''}.</p><div class="chips">${scope.areas.map((a) => `<span class="chip">${esc(AREA[a] || a)}</span>`).join('')}</div>` : '<p>Scope details unavailable.</p>'}
${r.tools ? `<p style="margin:10px 0 0;font-size:13px;color:var(--mut)">Tools: ${esc(r.tools)}</p>` : ''}</div>
</div>

<h2 id="todo">Your to-do <small class="progress" id="progress"></small></h2>
<div class="panel">${todoItems.length ? `<ul class="todo">${todoItems.map((t) => `<li data-id="${t.id}"><input type="checkbox" aria-label="Mark as done">${t.html}</li>`).join('')}</ul>` : '<p class="empty">Nothing to do. Every finding was fixed or dropped.</p>'}</div>

<h2>What was checked <small>${ran} of ${applies} that apply ran${applies < Object.keys(checks).length ? `, ${Object.keys(checks).length - applies} not part of this project` : ''}</small></h2>
<ul class="checks">${checkTiles}</ul>

<h2 id="open">To fix <small>${plural(open.length, 'problem')}</small></h2>
<div class="legend"><span>${tag('BLOCKER')} must be fixed before shipping</span><span>${tag('MAJOR')} should be fixed soon</span><span>${tag('MINOR')} small, fix when you can</span></div>
${open.length > 3 ? `<div class="filters" role="group" aria-label="Filter by severity"><button type="button" data-f="ALL" aria-pressed="true">All</button>${SEV.filter((s) => openBy[s]).map((s) => `<button type="button" data-f="${s}" aria-pressed="false">${s[0] + s.slice(1).toLowerCase()} (${openBy[s]})</button>`).join('')}</div>` : ''}
${open.length ? open.map((f, i) => card(f, 'open', i)).join('\n') : '<div class="panel"><p class="empty">Nothing left open.</p></div>'}

<h2 id="fixed">Fixed in this run <small>${plural(fixed.length, 'fix')}, each rechecked</small></h2>
${fixed.length ? fixed.map((f, i) => card(f, 'fixed', i)).join('\n') : '<div class="panel"><p class="empty">Nothing needed fixing.</p></div>'}

<h2 id="rejected">Dropped after checking <small>reported, then disproved by reading the code</small></h2>
${rejected.length ? rejected.map(rejCard).join('\n') : '<div class="panel"><p class="empty">No false alarms.</p></div>'}

<h2 id="notchecked">Could not run</h2>
<div class="panel">${notChecked.length ? `<ul class="plain">${notChecked.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : '<p class="empty">Every check that applies ran.</p>'}</div>

<footer><span>Map: ${esc(r.map || '.gbd/map.md')}</span><span>Report file: .gbd/reports/${esc(file)}.html · made by /GBD_loop</span></footer>
</div>
<script>
(() => {
  const key = 'gbd:${file}:';
  const store = { get: (k) => { try { return localStorage.getItem(key + k); } catch { return null; } }, set: (k, v) => { try { v ? localStorage.setItem(key + k, '1') : localStorage.removeItem(key + k); } catch {} } };
  const items = [...document.querySelectorAll('.todo li')];
  const progress = () => { const p = document.getElementById('progress'); if (p && items.length) p.textContent = items.filter((li) => li.classList.contains('done')).length + ' of ' + items.length + ' done'; };
  for (const li of items) {
    const box = li.querySelector('input');
    box.checked = store.get(li.dataset.id) === '1'; li.classList.toggle('done', box.checked);
    box.addEventListener('change', () => { li.classList.toggle('done', box.checked); store.set(li.dataset.id, box.checked); progress(); });
  }
  progress();
  document.querySelectorAll('.filters button').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('.filters button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    document.querySelectorAll('details.card.open').forEach((c) => { c.hidden = b.dataset.f !== 'ALL' && c.dataset.sev !== b.dataset.f; });
  }));
  document.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => {
    const text = b.closest('figure').querySelector('pre').innerText;
    const done = () => { b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy'; }, 1500); };
    try { navigator.clipboard.writeText(text).then(done, () => { b.textContent = 'Select it'; }); } catch { b.textContent = 'Select it'; }
  }));
  document.querySelectorAll('a[href^="#open-"]').forEach((a) => a.addEventListener('click', () => { const d = document.querySelector(a.getAttribute('href')); if (d) d.open = true; }));
})();
</script>
</body></html>`;

// ---- Summary diagram alone (SVG), for an inline widget when the page cannot be shown ----
const statusRamp = (v) => ({ ok: 'c-green', fail: 'c-red', warn: 'c-amber' }[state(v)] || 'c-gray');
const verdictRamp = { ok: 'c-green', warn: 'c-amber', bad: 'c-red' }[tone];
const txt = (x, yy, cls, s) => `<text class="${cls}" x="${x}" y="${yy}" text-anchor="middle" dominant-baseline="central">${esc(s)}</text>`;
const W = 680, X0 = 40, IW = 600, parts = [];
let y = 20;
parts.push(`<g class="${verdictRamp}"><rect x="${X0}" y="${y}" width="${IW}" height="64" rx="8" stroke-width="0.5"/>`
  + txt(W / 2, y + 22, 'th', `${verdict}  ·  ${score ?? '?'} / 10`) + txt(W / 2, y + 44, 'ts', cut(headline, 80)) + '</g>');
y += 84;
const names = Object.keys(checks).slice(0, 6);
if (names.length) {
  const gap = 12, bw = Math.floor((IW - gap * (names.length - 1)) / names.length);
  names.forEach((k, i) => {
    const x = X0 + i * (bw + gap), s = { ok: 'ok', fail: 'fail', na: 'n/a', skip: 'not run', warn: 'issues' }[state(checks[k])];
    parts.push(`<g class="${statusRamp(checks[k])}"><rect x="${x}" y="${y}" width="${bw}" height="56" rx="8" stroke-width="0.5"/>`
      + txt(x + bw / 2, y + 20, 'th', cut(k, Math.floor(bw / 8.5))) + txt(x + bw / 2, y + 38, 'ts', s) + '</g>');
  });
  y += 76;
}
[['To fix', open.length, openBy.BLOCKER ? 'c-red' : open.length ? 'c-amber' : 'c-green'], ['Fixed', fixed.length, 'c-green'], ['Dropped', rejected.length, 'c-gray']].forEach(([label, n, ramp], i) => {
  const x = X0 + i * 205;
  parts.push(`<g class="${ramp}"><rect x="${x}" y="${y}" width="190" height="56" rx="8" stroke-width="0.5"/>` + txt(x + 95, y + 28, 'th', `${label}: ${n}`) + '</g>');
});
y += 76;
const svg = `<svg width="100%" viewBox="0 0 ${W} ${y}" role="img" xmlns="http://www.w3.org/2000/svg"><title>${esc(title)}</title>`
  + `<desc>${open.length} to fix, ${fixed.length} fixed, ${rejected.length} dropped for ${esc(repo)} at ${esc(sha)}.</desc>${parts.join('')}</svg>`;

// ---- Text record, with a to-do list that renders as checkboxes on GitHub ----
const fence = (s) => '```\n' + String(s).replace(/\s+$/, '') + '\n```';
const mdCard = (f, kind) => [
  `### [${sev(f.severity)}] ${f.title || f.problem || ''}`, `\`${f.where || ''}\`${f.area ? ` · ${f.area}` : ''}`, '',
  f.what ? `**What is wrong:** ${f.what}` : '', f.why ? `**Why it matters:** ${f.why}` : '',
  kind === 'fixed' && (f.before || f.code) ? `Before:\n${fence(f.before || f.code)}` : '',
  kind === 'fixed' && (f.after || f.fixCode) ? `After:\n${fence(f.after || f.fixCode)}` : '',
  kind !== 'fixed' && f.code ? fence(f.code) : '',
  f.fix ? `**${kind === 'fixed' ? 'What changed' : 'How to fix'}:** ${f.fix}` : '',
  kind !== 'fixed' && f.fixCode ? fence(f.fixCode) : '', '',
].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
const md = [
  `# GBD: ${verdict}, ${score ?? '?'} / 10`,
  `${repo}${branch ? ` · ${branch}` : ''} @ ${sha} · ${r.mode || 'full'} mode · round ${r.round ?? 1} of ${r.maxRounds ?? 3} · ${when}`, '',
  `**${headline}**${r.summary ? ` ${r.summary}` : ''}`, '',
  r.next ? `**Next step:** ${r.next}\n` : '',
  `To fix: ${open.length} (${SEV.map((s) => `${openBy[s]} ${s.toLowerCase()}`).join(', ')}) · fixed: ${fixed.length} · dropped: ${rejected.length} · could not run: ${notChecked.length}`,
  prev ? `Last run: ${prev.score}/10 with ${prevOpen} open` : 'First run in this repo', '',
  '## To-do', ...(todoItems.length ? [...open.map((f) => `- [ ] [${sev(f.severity)}] ${f.title || f.problem || ''} (\`${f.where || ''}\`)`), ...todo.map((t) => `- [ ] ${t}`)] : ['Nothing to do.']), '',
  '## What was checked', ...Object.entries(checks).map(([k, v]) => `- ${k}: ${v}`), '',
  `## To fix (${open.length})`, ...open.map((f) => mdCard(f, 'open')),
  `## Fixed in this run (${fixed.length})`, ...fixed.map((f) => mdCard(f, 'fixed')),
  `## Dropped after checking (${rejected.length})`, ...rejected.map((f) => `- \`${f.where}\` ${f.claim || f.title || ''}: ${f.why}`), '',
  '## Could not run', ...(notChecked.length ? notChecked.map((n) => `- ${n}`) : ['Every check that applies ran.']), '',
  `Ship gate: ${r.shipGate || 'closed, run /GBD_loop ship to open it'}  \nTools: ${r.tools || '?'}  \nMap: ${r.map || '.gbd/map.md'}`,
].join('\n') + '\n';

const base = resolve(root, '.gbd', 'reports', file);
mkdirSync(dirname(base), { recursive: true });
writeFileSync(base + '.svg', svg);
writeFileSync(base + '.html', html);
writeFileSync(base + '.md', md);
console.log(JSON.stringify({ ok: true, html: base + '.html', svg: base + '.svg', md: base + '.md', name: basename(base), verdict, score, reasons: rating.reasons, capNote: rating.capNote }));
