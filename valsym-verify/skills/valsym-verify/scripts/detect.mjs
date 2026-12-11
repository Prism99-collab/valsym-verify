#!/usr/bin/env node
// Detects the project type(s) and the commands to run, and writes .valsym/config.json.
// Values the user already set in the config are kept; only missing keys are filled.
// Usage: node detect.mjs
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import * as lib from './lib.mjs';

const root = lib.repoRoot() || process.cwd();
const rel = (p) => relative(root, p).replaceAll('\\', '/');

// Collect files up to depth 4, skipping build and dependency folders.
const files = [];
(function walk(dir, depth) {
  if (depth > 4) return;
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (e.isDirectory()) { if (!lib.SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) walk(join(dir, e.name), depth + 1); }
    else files.push(join(dir, e.name));
  }
})(root, 0);

const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };
const find = (re) => files.filter((f) => re.test(rel(f)));

const types = new Set();
const cmd = {};
const evidence = [];

// JavaScript / TypeScript
const pkgPath = join(root, 'package.json');
const pkg = lib.readJson(pkgPath, null);
if (pkg) {
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const has = (n) => Object.prototype.hasOwnProperty.call(deps, n);
  const pm = existsSync(join(root, 'pnpm-lock.yaml')) ? 'pnpm' : existsSync(join(root, 'yarn.lock')) ? 'yarn' : 'npm';
  const run = (s) => (pm === 'npm' ? `npm run ${s}` : `${pm} ${s}`);
  const scripts = pkg.scripts || {};
  if (scripts.lint) cmd.lint = run('lint');
  if (scripts.typecheck) cmd.typecheck = run('typecheck');
  else if (existsSync(join(root, 'tsconfig.json')) && has('typescript')) cmd.typecheck = 'npx tsc --noEmit';
  if (scripts.build) cmd.build = run('build');
  if (scripts.test && !/no test specified/.test(scripts.test)) cmd.test = run('test');
  if (scripts.dev) cmd.dev = run('dev');
  else if (scripts.start) cmd.dev = run('start');
  cmd.audit = pm === 'npm' ? 'npm audit --omit=dev' : `${pm} audit`;
  if (['@modelcontextprotocol/sdk', 'fastmcp', 'mcp-framework'].some(has)) { types.add('mcp-server'); evidence.push('MCP SDK in package.json'); }
  if (has('electron') || existsSync(join(root, 'src-tauri'))) { types.add('windows-desktop'); evidence.push(has('electron') ? 'electron dependency' : 'src-tauri folder'); }
  if (['next', 'vite', 'react', 'react-dom', 'astro', 'svelte', '@sveltejs/kit', 'vue', 'nuxt', 'gatsby'].some(has)) { types.add('web'); evidence.push('web framework in package.json'); }
  if (pkg.bin && !types.size) { types.add('lib-cli'); evidence.push('bin in package.json'); }
}
if (!types.has('web') && find(/^(public\/)?index\.html$/).length) { types.add('web'); evidence.push('index.html'); }

// .NET
const csprojs = find(/\.csproj$/);
if (csprojs.length) {
  const all = csprojs.map(read).join('\n');
  cmd.build ??= 'dotnet build -c Release';
  if (/Microsoft\.NET\.Test\.Sdk|xunit|nunit|MSTest/i.test(all)) cmd.test ??= 'dotnet test';
  cmd.audit ??= 'dotnet list package --vulnerable --include-transitive';
  if (/<UseWPF>true|<UseWindowsForms>true|Microsoft\.WindowsAppSDK|<UseWinUI>true/i.test(all)) { types.add('windows-desktop'); evidence.push('WPF/WinForms/WinUI project'); }
  if (/ModelContextProtocol/i.test(all)) { types.add('mcp-server'); evidence.push('ModelContextProtocol package'); }
  if (!types.size) { types.add('lib-cli'); evidence.push('.NET project without UI'); }
}

// Python
const pyproject = read(join(root, 'pyproject.toml'));
const reqs = find(/^requirements[^/]*\.txt$/).map(read).join('\n');
if (pyproject || reqs) {
  const py = pyproject + '\n' + reqs;
  if (/\bruff\b/.test(py) || existsSync(join(root, 'ruff.toml'))) cmd.lint ??= 'ruff check .';
  if (/\bmypy\b/.test(py)) cmd.typecheck ??= 'mypy .';
  if (/\bpytest\b/.test(py) || find(/(^|\/)tests?\/.*\.py$/).length) cmd.test ??= 'pytest -q';
  cmd.audit ??= 'pip-audit';
  if (/^\s*(mcp|fastmcp)\b/im.test(py) || /["'](mcp|fastmcp)[^"']*["']/.test(py)) { types.add('mcp-server'); evidence.push('mcp/fastmcp dependency'); }
  if (/\b(PySide6|PyQt[56]|tkinter|customtkinter|wxPython)\b/.test(py) || find(/\.spec$/).length) { types.add('windows-desktop'); evidence.push('Python GUI toolkit or PyInstaller spec'); }
  if (/\[project\.scripts\]/.test(pyproject) && !types.size) { types.add('lib-cli'); evidence.push('[project.scripts]'); }
}

// Rust
const cargo = read(join(root, 'Cargo.toml'));
if (cargo) {
  cmd.build ??= 'cargo build --release';
  cmd.test ??= 'cargo test';
  cmd.lint ??= 'cargo clippy -- -D warnings';
  if (!types.size) { types.add('lib-cli'); evidence.push('Cargo.toml'); }
}

if (!types.size) { types.add('lib-cli'); evidence.push('no specific signal, treated as library/CLI'); }

const cfgPath = lib.valsymPath(root, 'config.json');
const old = lib.readJson(cfgPath, {});
const config = {
  types: [...types],
  defaultBranch: lib.defaultBranch(root),
  commands: { ...cmd, ...(old.commands || {}) },
  live: old.live || { devUrl: null, exe: null, mcpCommand: null },
  maxRounds: old.maxRounds ?? 3,
  autoOnStop: old.autoOnStop ?? false,
  shipGate: old.shipGate ?? true,
};
if (old.typesLocked && old.types) config.types = old.types;
lib.writeJson(cfgPath, config);

// Keep run artifacts out of git; keep config and maps in git.
const gi = lib.valsymPath(root, '.gitignore');
if (!existsSync(gi)) {
  const { writeFileSync } = await import('node:fs');
  writeFileSync(gi, 'last-run.json\nlast-pass.json\nhistory.jsonl\nmap-cache.json\nmap-todo.json\nreports/\nevidence/\n');
}

console.log(JSON.stringify({ ok: true, config, evidence }, null, 2));
