---
name: valsym-verify
description: Valsym verification loop for code changes (build, tests, live check, security and AI-slop review, capped fix loop, diagram report). Use when the user runs /valsym or asks to verify a change or check it is ready to ship.
---

# Valsym verification loop

Modes: `quick` (static only), `full` (default), `ship` (full + audit + release checks, can open the ship gate), `map` (code map only), `skip "<reason>"` (stamp without checking, logged). Option `--base <ref>` sets what to compare against.

All scripts are in `scripts/` next to this file. Run them with `node`, from the repo root. Every script prints JSON.

## Hard rules

1. **Evidence or it does not count.** Every finding cites `path:line` and quotes the line or the tool output. No evidence, no finding.
2. **Never game a check.** Do not delete, skip or weaken tests, lint rules, type checks, scanners or the gate, and do not add suppressions to make something pass. If that is the only way, stop and ask the user.
3. **Fix only what a finding names.** No drive-by refactors, renames or reformatting.
4. **Never show a secret.** Print the first 4 characters, then `…`, plus `path:line`.
5. **Clean up.** Stop every process you started (dev servers, the app, MCP servers) before the report.
6. **Not run is not passed.** A check that should run but could not (tool missing, app would not start, unsafe to run now) is `not checked`. A check the project simply does not have (no test or lint script, no deps to audit) is `n/a`: it is not a failure and never lowers the verdict.
7. **Ask first** before installing anything, changing global settings, or touching files outside the repo.

## Steps

1. **Scope.** `node scripts/scope.mjs [--base <ref>]` → `{root, base, files, docsOnly, manifestChanged, hasConfig}`.
   - Not a git repo → say so and stop.
   - `!hasConfig` or `manifestChanged` → `node scripts/detect.mjs`, then tell the user the detected types and commands in one line.
   - Mode `skip` → `node scripts/stamp.mjs --skip "<reason>"`, print one line, stop.
   - Mode `map` → step 7, stop.
   - `docsOnly` → say "docs-only change", stamp with `--mode <mode> --verdict READY`, stop.
2. **Pick tools.** Read `checklists/tools.md` and choose, from the skills, plugins and MCP tools loaded in this session, one tool per need. State the choice in one line. Never hardcode a tool that is not loaded.
3. **Deterministic checks.** Run the commands in `.valsym/config.json`:
   - every mode: `lint`, `typecheck`, and secrets (`gitleaks detect --no-git --source .` if on PATH, else `node scripts/secrets.mjs`);
   - full and ship: `build`, `test`;
   - ship: `audit`.
   Keep only failures, trimmed to their last 40 lines. A command the project does not define is `n/a`, not `not checked`; say so once in `summary` if adding tests or lint would help.
4. **Live check** (full and ship). For each type in the config, read `checklists/<type>.md` and follow it. Save evidence (screenshots, console logs, tool-call results) under `.valsym/evidence/`.
5. **Review.** Start the `valsym-verifier` subagent (quick mode: pass `model: "haiku"`). Give it: the mode, `git diff <base> -- <files>` (exclude `.valsym/`), the trimmed failures, the evidence paths, the checklist paths to apply (each type's file + `checklists/security.md` + `checklists/slop-and-design.md`) and `.valsym/ignore.json` if it exists. Over ~1500 diff lines: split by folder, riskiest first (auth, network, file and process code, new files).
6. **Confirm, fix, recheck.** For every BLOCKER and MAJOR, read the cited line yourself. Drop findings that do not hold up and list them as `rejected` in the report. Fix the rest. Then re-run only the failed checks and confirm the fixes yourself; send the verifier only new code a fix added beyond the cited lines. Stop after `maxRounds` (default 3).
7. **Code map** (ship and map only; full mode skips it). `node scripts/codemap.mjs` writes `.valsym/map.md` and `.valsym/architecture.md` and lists files that need a one-line purpose in `.valsym/map-todo.json`. Write those purposes (one plain line each, at most 15 files per run, most-connected first; write each purpose from the file's first 40 lines, not the whole file) into `.valsym/map-cache.json` as `{"path": {"hash": "<hash from todo>", "purpose": "<line>"}}`, then run `node scripts/codemap.mjs` again. Pass `--issues <file1,file2>` with the files that still have open findings.
8. **Report: diagram on top, full detail below.** Write `.valsym/reports/run.json`:
   `{"mode","round","maxRounds","verdict","score","types":[],"summary","next","checks":{"build":"ok, 0 new warnings","tests":"ok, 42/42 passed","live":"not checked: <why>","security":…,"slop":…,"deps":…},"tools","fixed":[F],"open":[F],"rejected":[{"where","claim","why","code"}],"notChecked":["<check>: <why>"],"map","shipGate"}`
   where each finding `F` is `{"severity","where":"path:line","title","what","why","code","fix","fixCode","before","after"}`.
   Write every finding so the owner understands it without opening the code:
   - `title`: what goes wrong, in plain words (e.g. "Saved settings are lost after a reset").
   - `what`: 1-3 sentences on what the code does wrong and when it happens. Name the function, no jargon without a short explanation.
   - `why`: what the user or the owner would see or lose.
   - `code`: the real lines from the file (open findings), up to 15 lines, quoted exactly. Fixed findings use `before` and `after` instead: the exact lines before and after your edit.
   - `fix` (+ `fixCode` for open findings when the change is short): the concrete change.
   - `summary`: 1-2 sentences on the run as a whole; `next`: what the owner should do now.
   Check values start with ok / fail / n/a / not checked, then the detail. List only `not checked` items in `notChecked`; `n/a` items stay in `checks`.
   Run `node scripts/report.mjs .valsym/reports/run.json`. It writes `<date-time>-<sha>.html` (diagram + finding cards with code), `.svg` (diagram only) and `.md`. Show it, never only as a file link, using the first that works:
   1. `SendUserFile` with the `.html` path and `display: "render"`.
   2. Open the `.html` in the default browser (`start "" "<path>"` on Windows) and give its path.
   3. `mcp__visualize__show_widget` with the `.svg` content unchanged (diagram only), then the `.md` text for the detail.
   4. Only if none of these work: print the `.md` text.
   Under it, write at most 3 short lines: the verdict and what to do next. The page holds the detail; do not repeat it in chat.
9. **Stamp.** `node scripts/stamp.mjs --mode <mode> --verdict <verdict> --score <n> --blockers <n> --majors <n> --minors <n>`. A ship stamp opens the ship gate only for the exact code that was verified.

## Verdicts

| Verdict | Rule |
| --- | --- |
| READY | 0 BLOCKER, 0 MAJOR, every required check ran |
| READY WITH WARNINGS | 0 BLOCKER; MAJORs left after the last round |
| PARTIAL | 0 BLOCKER, but a check that applies could not run (`not checked`). `n/a` never makes a run PARTIAL. Ship mode asks the user before stamping. |
| NOT READY | any BLOCKER left |

Score = max(0, 10 − 3 × BLOCKER − 1 × MAJOR − 0.5 × MINOR), counting only findings still open, and at most 9 when the verdict is PARTIAL (something that applies went unchecked). The verdict decides; the score summarises.

## Ship gate

The gate hook blocks only `git push` to the default branch and `gh release create`, and only when the code being pushed has no ship stamp. Quick and full runs never block anything; they warn in the report. Other branches are never blocked. The user overrides with `/valsym skip "<reason>"`, which is logged in `.valsym/history.jsonl`.

## Budget

- Review the diff, not the repo. Read a whole file only when a hunk needs its context.
- Load only the checklists that match the detected types.
- Screenshots only of screens the change touches: one size in full mode, both sizes in ship.
- Second opinions (`/security-review` and any code-review skill in the session) run in ship mode only.
- Rounds 2 and 3: confirm fixes yourself by rereading the changed lines and re-running the failed command; call the verifier again only if a fix added new code beyond the cited lines.
- Never read a whole file to write a map purpose or to judge a hunk when 40 lines around it answer the question.
