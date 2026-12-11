#!/usr/bin/env node
// Builds the navigable code map without any model calls.
// Writes .valsym/architecture.md (Mermaid: modules and who depends on whom)
//    and .valsym/map.md          (Markmap mind map: module > file > one-line purpose).
// Purposes come from .valsym/map-cache.json; files whose content changed are listed in .valsym/map-todo.json.
// Usage: node codemap.mjs [--issues path1,path2] [--max-nodes 40]
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, relative, posix } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as lib from './lib.mjs';

const args = lib.parseArgs(process.argv.slice(2));
const root = lib.repoRoot() || process.cwd();
const MAX_NODES = Number(args['max-nodes'] || 40);
const MAX_FILES_PER_MODULE = 15;
const issues = new Set(String(args.issues && args.issues !== true ? args.issues : '').split(',').filter(Boolean).map((p) => p.trim().replaceAll('\\', '/')));

const SRC = /\.(ts|tsx|js|jsx|mjs|cjs|vue|svelte|py|cs|rs)$/;
const TEST = /(^|\/)(tests?|__tests__|spec)\/|\.(test|spec)\.\w+$|Tests?\.cs$/;
const rel = (p) => relative(root, p).replaceAll('\\', '/');

const files = [];
(function walk(dir) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory()) { if (!lib.SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) walk(full); }
    else if (SRC.test(e.name) && !/\.d\.ts$/.test(e.name)) files.push(rel(full));
  }
})(root);
const srcFiles = files.filter((f) => !TEST.test(f));
const fileSet = new Set(srcFiles);
const text = new Map(srcFiles.map((f) => { try { return [f, readFileSync(join(root, f), 'utf8')]; } catch { return [f, '']; } }));

// Module = the first folder that splits the code; a shared top folder like src/ is skipped.
const top = (f) => f.split('/');
const commonDepth = (() => {
  let d = 0;
  while (true) {
    const firsts = new Set(srcFiles.map((f) => top(f).slice(0, d + 1).join('/')));
    const allDeeper = srcFiles.every((f) => top(f).length > d + 1);
    if (firsts.size === 1 && allDeeper && srcFiles.length > 1) d++; else return d;
  }
})();
// Generic container folders (src/, lib/, app/) are opened one level deeper, so src/ui and src/services become modules.
const CONTAINERS = new Set(['src', 'lib', 'app', 'source', 'sources', 'Source', 'Sources', 'packages', 'apps']);
const moduleOf = (f) => {
  const parts = top(f);
  let i = commonDepth;
  if (parts.length <= i + 1) return '(root)';
  if (CONTAINERS.has(parts[i]) && parts.length > i + 2) i++;
  return parts.slice(0, i + 1).join('/');
};

// Resolve imports to repo files.
const JS_EXT = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte', '/index.ts', '/index.tsx', '/index.js'];
const pyModules = new Map(srcFiles.filter((f) => f.endsWith('.py')).map((f) => [f.replace(/\.py$/, '').replace(/\/__init__$/, '').replaceAll('/', '.'), f]));
const csNamespaces = new Map();
for (const f of srcFiles.filter((x) => x.endsWith('.cs'))) {
  for (const m of text.get(f).matchAll(/^\s*namespace\s+([\w.]+)/gm)) {
    if (!csNamespaces.has(m[1])) csNamespaces.set(m[1], []);
    csNamespaces.get(m[1]).push(f);
  }
}
function deps(f) {
  const src = text.get(f);
  const out = new Set();
  if (/\.(ts|tsx|js|jsx|mjs|cjs|vue|svelte)$/.test(f)) {
    for (const m of src.matchAll(/(?:import|export)[^'"`]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)|^\s*import\s+['"]([^'"]+)['"]/gm)) {
      const spec = m[1] || m[2] || m[3] || m[4];
      if (!spec || !spec.startsWith('.')) continue;
      const base = posix.normalize(posix.join(posix.dirname(f), spec));
      const hit = JS_EXT.map((e) => base.replace(/\.(js|mjs|cjs)$/, '') + e).find((c) => fileSet.has(c)) || (fileSet.has(base) ? base : null);
      if (hit && hit !== f) out.add(hit);
    }
  } else if (f.endsWith('.py')) {
    const pkg = f.replace(/\.py$/, '').split('/').slice(0, -1);
    for (const m of src.matchAll(/^\s*(?:from\s+(\.*)([\w.]*)\s+import\s+([\w*, ]+)|import\s+([\w.]+))/gm)) {
      let name;
      if (m[4]) name = m[4];
      else if (m[1]) { const up = pkg.slice(0, pkg.length - (m[1].length - 1)); name = [...up, ...(m[2] ? m[2].split('.') : [])].join('.'); }
      else name = m[2];
      const cands = [name, ...(m[3] || '').split(',').map((s) => `${name}.${s.trim()}`)];
      for (const c of cands) { for (const [mod, file] of pyModules) if (mod === c || mod.endsWith('.' + c)) { if (file !== f) out.add(file); } }
    }
  } else if (f.endsWith('.cs')) {
    for (const m of src.matchAll(/^\s*using\s+(?:static\s+)?([\w.]+)\s*;/gm)) {
      for (const target of csNamespaces.get(m[1]) || []) if (target !== f) out.add(target);
    }
  }
  return out;
}

const edges = new Map(); // "a|b" -> count, between modules
const fileDeps = new Map();
for (const f of srcFiles) {
  const d = deps(f);
  fileDeps.set(f, d);
  for (const t of d) {
    const a = moduleOf(f), b = moduleOf(t);
    if (a !== b) edges.set(`${a}|${b}`, (edges.get(`${a}|${b}`) || 0) + 1);
  }
}

// Changed files, from scope.mjs.
let changed = new Set();
try {
  const scope = JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL('./scope.mjs', import.meta.url))], { cwd: root, encoding: 'utf8' }));
  changed = new Set(scope.files.map((x) => x.path));
} catch { /* map without change marks */ }

// Purpose cache.
const cachePath = lib.valsymPath(root, 'map-cache.json');
const cache = lib.readJson(cachePath, {});
const hashOf = (f) => createHash('sha256').update(text.get(f)).digest('hex').slice(0, 12);
const inDegree = new Map();
for (const d of fileDeps.values()) for (const t of d) inDegree.set(t, (inDegree.get(t) || 0) + 1);
const todo = srcFiles
  .filter((f) => cache[f]?.hash !== hashOf(f))
  .sort((a, b) => (changed.has(b) - changed.has(a)) || ((inDegree.get(b) || 0) - (inDegree.get(a) || 0)))
  .map((f) => ({ path: f, hash: hashOf(f), changed: changed.has(f) }));

// Modules, ranked so the diagram stays readable.
const modules = new Map();
for (const f of srcFiles) { const m = moduleOf(f); if (!modules.has(m)) modules.set(m, []); modules.get(m).push(f); }
const degree = (m) => [...edges.keys()].filter((k) => k.split('|').includes(m)).length;
const ranked = [...modules.keys()].sort((a, b) => {
  const ca = modules.get(a).some((f) => changed.has(f) || issues.has(f));
  const cb = modules.get(b).some((f) => changed.has(f) || issues.has(f));
  return (cb - ca) || (degree(b) - degree(a)) || a.localeCompare(b);
});
const shown = new Set(ranked.slice(0, MAX_NODES));
const id = (m) => 'm_' + m.replace(/[^A-Za-z0-9]/g, '_');
const label = (m) => `${m} (${modules.get(m).length})`.replace(/"/g, "'");

const repoName = posix.basename(root);
const head = lib.tryGit(root, ['rev-parse', '--short', 'HEAD']) || 'no-commit';
const mer = [
  '# Architecture', '',
  `${repoName} @ ${head}. Boxes are modules (file count); arrows point to what a module depends on. Yellow = changed, red = open finding.`, '',
  '```mermaid', 'flowchart LR',
];
for (const m of ranked) if (shown.has(m)) mer.push(`  ${id(m)}["${label(m)}"]`);
for (const [k, n] of [...edges].sort()) {
  const [a, b] = k.split('|');
  if (shown.has(a) && shown.has(b)) mer.push(`  ${id(a)} -->${n > 1 ? `|${n}|` : ''} ${id(b)}`);
}
mer.push('  classDef changed fill:#fff4cc,stroke:#d4a017,stroke-width:2px');
mer.push('  classDef issue fill:#ffd6d6,stroke:#c62828,stroke-width:2px');
const changedMods = ranked.filter((m) => shown.has(m) && modules.get(m).some((f) => changed.has(f)) && !modules.get(m).some((f) => issues.has(f)));
const issueMods = ranked.filter((m) => shown.has(m) && modules.get(m).some((f) => issues.has(f)));
if (changedMods.length) mer.push(`  class ${changedMods.map(id).join(',')} changed`);
if (issueMods.length) mer.push(`  class ${issueMods.map(id).join(',')} issue`);
mer.push('```');
if (ranked.length > shown.size) mer.push('', `${ranked.length - shown.size} smaller modules are left out; see map.md for every file.`);

const mm = ['---', 'markmap:', '  colorFreezeLevel: 2', '  initialExpandLevel: 2', '---', `# ${repoName} @ ${head}`];
for (const m of ranked) {
  const list = modules.get(m).sort((a, b) => (changed.has(b) - changed.has(a)) || ((inDegree.get(b) || 0) - (inDegree.get(a) || 0)) || a.localeCompare(b));
  const tags = (fs) => [fs.some((f) => changed.has(f)) && '[changed]', fs.some((f) => issues.has(f)) && '[issue]'].filter(Boolean).join(' ');
  mm.push(`## ${m} ${tags(list)}`.trimEnd());
  for (const f of list.slice(0, MAX_FILES_PER_MODULE)) {
    const purpose = cache[f]?.hash === hashOf(f) ? cache[f].purpose : (cache[f]?.purpose ? `${cache[f].purpose} (outdated)` : '…');
    mm.push(`### ${posix.basename(f)}: ${purpose} ${tags([f])}`.trimEnd());
  }
  if (list.length > MAX_FILES_PER_MODULE) mm.push(`### … ${list.length - MAX_FILES_PER_MODULE} more files`);
}

mkdirSync(lib.valsymPath(root), { recursive: true });
writeFileSync(lib.valsymPath(root, 'architecture.md'), mer.join('\n') + '\n');
writeFileSync(lib.valsymPath(root, 'map.md'), mm.join('\n') + '\n');
lib.writeJson(lib.valsymPath(root, 'map-todo.json'), todo);

console.log(JSON.stringify({
  ok: true,
  files: srcFiles.length,
  modules: modules.size,
  shownModules: shown.size,
  edges: edges.size,
  changedFiles: [...changed].filter((f) => fileSet.has(f)).length,
  purposesNeeded: todo.length,
  outputs: ['.valsym/architecture.md', '.valsym/map.md', '.valsym/map-todo.json'],
}, null, 2));
