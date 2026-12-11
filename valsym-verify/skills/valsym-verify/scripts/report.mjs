#!/usr/bin/env node
// Valsym report: turns one run's results (JSON) into a detailed page with a summary diagram on top.
// Usage: node report.mjs <run.json>
// Writes .valsym/reports/<yyyy-mm-dd-hhmm>-<sha>.html (the full report: diagram + one card per finding with its code),
// .svg (the summary diagram alone, for an inline widget) and .md (text record), then prints their paths as JSON.
// Time in the name: two runs on one commit never overwrite each other.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import * as lib from './lib.mjs';

const src = process.argv[2];
if (!src) { console.log(JSON.stringify({ ok: false, error: 'usage: node report.mjs <run.json>' })); process.exit(1); }
const r = JSON.parse(readFileSync(src, 'utf8'));
const root = lib.repoRoot() || process.cwd();
const sha = r.sha || lib.tryGit(root, ['rev-parse', '--short', 'HEAD']) || 'nosha';
const repo = r.repo || root.split('/').pop();
const list = (x) => (Array.isArray(x) ? x : []);
const fixed = list(r.fixed), open = list(r.open), rejected = list(r.rejected), notChecked = list(r.notChecked);
const checks = r.checks || {};
const verdict = String(r.verdict || 'NOT READY').toUpperCase();
// PARTIAL means something that applies went unchecked: never shown as a perfect score.
const score = verdict === 'PARTIAL' && Number(r.score) > 9 ? 9 : r.score;

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cut = (s, n) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
// A check's value may be "ok, 376/376 passed": the diagram shows the first word, the table shows it all.
const head = (s) => String(s ?? '').split(/[,:(]/)[0].trim();
const statusRamp = (s) => (/^(ok|pass)/i.test(s) ? 'c-green' : /^fail/i.test(s) ? 'c-red' : 'c-gray');
const verdictRamp = { 'READY': 'c-green', 'READY WITH WARNINGS': 'c-amber', 'PARTIAL': 'c-amber' }[verdict] || 'c-red';
const txt = (x, y, cls, s) => `<text class="${cls}" x="${x}" y="${y}" text-anchor="middle" dominant-baseline="central">${esc(s)}</text>`;

// ---- Summary diagram: verdict, checks, finding counts ----
const W = 680, X0 = 40, IW = 600, parts = [];
let y = 20;
parts.push(`<g class="${verdictRamp}"><rect x="${X0}" y="${y}" width="${IW}" height="64" rx="8" stroke-width="0.5"/>`
  + txt(W / 2, y + 22, 'th', `${verdict}  ·  ${score ?? '?'} / 10`)
  + txt(W / 2, y + 44, 'ts', cut(`${repo} @ ${sha}  ·  mode ${r.mode || 'full'}  ·  round ${r.round ?? 1} of ${r.maxRounds ?? 3}  ·  ${list(r.types).join(', ') || 'type ?'}`, 80))
  + '</g>');
y += 84;
const order = ['build', 'tests', 'live', 'security', 'slop', 'deps'];
const names = [...order.filter((k) => k in checks), ...Object.keys(checks).filter((k) => !order.includes(k))].slice(0, 6);
if (names.length) {
  const gap = 12, bw = Math.floor((IW - gap * (names.length - 1)) / names.length);
  names.forEach((k, i) => {
    const x = X0 + i * (bw + gap), s = head(checks[k]);
    parts.push(`<g class="${statusRamp(s)}"><rect x="${x}" y="${y}" width="${bw}" height="56" rx="8" stroke-width="0.5"/>`
      + txt(x + bw / 2, y + 20, 'th', cut(k, Math.floor(bw / 8.5))) + txt(x + bw / 2, y + 38, 'ts', cut(s, Math.floor(bw / 7.2))) + '</g>');
  });
  y += 76;
}
const counts = [
  ['Fixed', fixed.length, 'c-green', 'fixed this run'],
  ['Open', open.length, open.some((f) => /BLOCKER/i.test(f.severity)) ? 'c-red' : open.length ? 'c-amber' : 'c-green', 'still to fix'],
  ['Rejected', rejected.length, 'c-gray', 'false alarms'],
];
counts.forEach(([label, n, ramp, sub], i) => {
  const x = X0 + i * 205;
  parts.push(`<a href="#${label.toLowerCase()}"><g class="${ramp}"><rect x="${x}" y="${y}" width="190" height="56" rx="8" stroke-width="0.5"/>`
    + txt(x + 95, y + 20, 'th', `${label}: ${n}`) + txt(x + 95, y + 38, 'ts', sub) + '</g></a>');
});
y += 76;
const H = y;
const title = `Valsym report: ${verdict}, score ${score ?? '?'} of 10`;
const svg = `<svg width="100%" viewBox="0 0 ${W} ${H}" role="img" xmlns="http://www.w3.org/2000/svg"><title>${esc(title)}</title>`
  + `<desc>${fixed.length} fixed, ${open.length} open, ${rejected.length} rejected findings for ${esc(repo)} at ${esc(sha)}.</desc>${parts.join('')}</svg>`;

// ---- Detail cards ----
const code = (label, s, cls = '') => (s ? `<div class="lbl">${esc(label)}</div><pre class="${cls}"><code>${esc(String(s).replace(/\s+$/, ''))}</code></pre>` : '');
const para = (label, s) => (s ? `<p><b>${esc(label)}</b> ${esc(s)}</p>` : '');
const sev = (s) => String(s || 'MINOR').toUpperCase();
function card(f, kind) {
  const s = sev(f.severity);
  return `<article class="card ${s.toLowerCase()}">
<header><span class="badge ${s.toLowerCase()}">${esc(s)}</span><h3>${esc(f.title || f.problem || '')}</h3></header>
<div class="where">${esc(f.where || '')}</div>
${para('What is wrong:', f.what || (f.title ? f.problem : ''))}
${para('Why it matters:', f.why)}
${kind === 'fixed'
    ? code('Before', f.before || f.code, 'old') + code('After (applied)', f.after || f.fixCode, 'new') + para('What changed:', f.fix)
    : code('The code', f.code) + para('How to fix:', f.fix) + code('Suggested change', f.fixCode, 'new')}
</article>`;
}
const rejCard = (f) => `<article class="card rejected">
<header><span class="badge gray">REJECTED</span><h3>${esc(f.claim || f.title || 'Reviewer claim')}</h3></header>
<div class="where">${esc(f.where || '')}</div>
${para('Why it was dropped:', f.why)}
${code('The code', f.code)}
</article>`;
const section = (id, h, items, render, empty) =>
  `<section id="${id}"><h2>${esc(h)} (${items.length})</h2>${items.length ? items.map(render).join('\n') : `<p class="muted">${esc(empty)}</p>`}</section>`;
const checkRows = Object.entries(checks).map(([k, v]) =>
  `<tr><td>${esc(k)}</td><td><span class="dot ${statusRamp(head(v))}"></span>${esc(v)}</td></tr>`).join('');

const ramps = { green: ['#EAF3DE', '#3B6D11', '#27500A', '#C0DD97'], amber: ['#FAEEDA', '#854F0B', '#633806', '#FAC775'],
  red: ['#FCEBEB', '#A32D2D', '#791F1F', '#F7C1C1'], gray: ['#F1EFE8', '#5F5E5A', '#444441', '#D3D1C7'] };
const light = Object.entries(ramps).map(([k, [f, s, t]]) => `.c-${k}>rect{fill:${f};stroke:${s}}.c-${k}>.th,.c-${k}>.t{fill:${t}}.c-${k}>.ts{fill:${s}}.dot.c-${k}{background:${s}}`).join('');
const dark = Object.entries(ramps).map(([k, [f, s, t, d]]) => `.c-${k}>rect{fill:${t};stroke:${d}}.c-${k}>.th,.c-${k}>.t{fill:${f}}.c-${k}>.ts{fill:${d}}.dot.c-${k}{background:${d}}`).join('');
const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>
:root{--fg:#1f1f1e;--mut:#5f5e5a;--bg:#fff;--card:#fbfaf7;--line:#e4e2da;--code:#f4f3ee;--old:#fcebeb;--new:#eaf3de}
@media(prefers-color-scheme:dark){:root{--fg:#eeede8;--mut:#b4b2a9;--bg:#1f1f1e;--card:#262624;--line:#3a3936;--code:#2c2c2a;--old:#3d1b1b;--new:#1f3010}}
body{font:15px/1.6 system-ui,"Segoe UI",sans-serif;color:var(--fg);background:var(--bg);margin:24px auto;max-width:820px;padding:0 16px}
h2{font-size:18px;font-weight:500;margin:28px 0 10px}h3{font-size:16px;font-weight:500;margin:0}
.t,.th{font-size:14px;fill:#222}.th{font-weight:500}.ts{font-size:12px;fill:#555}${light}
@media(prefers-color-scheme:dark){.t,.th{fill:#eee}.ts{fill:#bbb}${dark}}
table{border-collapse:collapse;width:100%}td{border-bottom:1px solid var(--line);padding:6px 8px;vertical-align:top}td:first-child{width:110px;font-weight:500}
.dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:8px}
.card{background:var(--card);border:1px solid var(--line);border-left:4px solid #888780;border-radius:0 8px 8px 0;padding:14px 16px;margin:12px 0}
.card.blocker{border-left-color:#A32D2D}.card.major{border-left-color:#BA7517}.card.minor{border-left-color:#378ADD}.card.rejected{border-left-color:#B4B2A9;opacity:.9}
header{display:flex;gap:10px;align-items:center}
.badge{font-size:11px;font-weight:500;padding:2px 8px;border-radius:4px;background:#F1EFE8;color:#444441;white-space:nowrap}
.badge.blocker{background:#FCEBEB;color:#791F1F}.badge.major{background:#FAEEDA;color:#633806}.badge.minor{background:#E6F1FB;color:#0C447C}
.where{font-family:ui-monospace,Consolas,monospace;font-size:13px;color:var(--mut);margin:4px 0 8px}
p{margin:6px 0}.muted{color:var(--mut)}.lbl{font-size:12px;color:var(--mut);margin-top:10px}
pre{background:var(--code);border-radius:6px;padding:10px 12px;overflow-x:auto;margin:4px 0;font-size:12.5px;line-height:1.5}
pre.old{background:var(--old)}pre.new{background:var(--new)}
ul{padding-left:20px}footer{color:var(--mut);font-size:13px;margin:28px 0}
</style></head><body>
${svg}
${r.summary ? `<p>${esc(r.summary)}</p>` : ''}
<section><h2>What was checked</h2><table>${checkRows}</table></section>
${section('fixed', 'Fixed in this run', fixed, (f) => card(f, 'fixed'), 'Nothing needed fixing.')}
${section('open', 'Still open', open, (f) => card(f, 'open'), 'Nothing left open.')}
${section('rejected', 'Rejected after checking', rejected, rejCard, 'No false alarms.')}
<section><h2>Not checked (${notChecked.length})</h2>${notChecked.length ? `<ul>${notChecked.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : '<p class="muted">Everything required ran.</p>'}</section>
${r.next ? `<section><h2>What to do next</h2><p>${esc(r.next)}</p></section>` : ''}
<footer>Ship gate: ${esc(r.shipGate || 'closed: run /valsym ship')}<br>Tools: ${esc(r.tools || '?')}<br>Map: ${esc(r.map || '.valsym/map.md')}</footer>
</body></html>`;

// ---- Text record ----
const mdCard = (f, kind) => [
  `### [${sev(f.severity)}] ${f.title || f.problem || ''}`, `\`${f.where || ''}\``, '',
  f.what ? `**What is wrong:** ${f.what}` : '', f.why ? `**Why it matters:** ${f.why}` : '',
  kind === 'fixed' && (f.before || f.code) ? 'Before:\n```\n' + (f.before || f.code) + '\n```' : '',
  kind === 'fixed' && (f.after || f.fixCode) ? 'After:\n```\n' + (f.after || f.fixCode) + '\n```' : '',
  kind !== 'fixed' && f.code ? '```\n' + f.code + '\n```' : '',
  f.fix ? `**${kind === 'fixed' ? 'What changed' : 'How to fix'}:** ${f.fix}` : '',
  kind !== 'fixed' && f.fixCode ? '```\n' + f.fixCode + '\n```' : '', '',
].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
const md = [
  `# Valsym: ${verdict}, ${score ?? '?'} / 10`, `${repo} @ ${sha} · mode ${r.mode || 'full'} · round ${r.round ?? 1} of ${r.maxRounds ?? 3} · ${list(r.types).join(', ')}`, '',
  r.summary || '', '', '## What was checked', ...Object.entries(checks).map(([k, v]) => `- ${k}: ${v}`), '',
  `## Fixed in this run (${fixed.length})`, ...fixed.map((f) => mdCard(f, 'fixed')),
  `## Still open (${open.length})`, ...open.map((f) => mdCard(f, 'open')),
  `## Rejected after checking (${rejected.length})`, ...rejected.map((f) => `- \`${f.where}\` ${f.claim || f.title || ''}: ${f.why}`), '',
  `## Not checked`, ...notChecked.map((n) => `- ${n}`), '',
  r.next ? `## What to do next\n${r.next}\n` : '',
  `Ship gate: ${r.shipGate || 'closed: run /valsym ship'}  \nTools: ${r.tools || '?'}  \nMap: ${r.map || '.valsym/map.md'}`,
].join('\n') + '\n';

const base = resolve(root, '.valsym', 'reports', `${new Date().toISOString().slice(0, 16).replace('T', '-').replace(':', '')}-${sha}`);
mkdirSync(dirname(base), { recursive: true });
writeFileSync(base + '.svg', svg);
writeFileSync(base + '.html', html);
writeFileSync(base + '.md', md);
console.log(JSON.stringify({ ok: true, html: base + '.html', svg: base + '.svg', md: base + '.md' }));
