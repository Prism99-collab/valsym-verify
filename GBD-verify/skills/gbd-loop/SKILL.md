---
name: gbd-loop
description: GBD verification loop for code changes - build, tests, security scan, live check, read-only review for security holes, AI slop and gaps, capped fix loop, detailed report, ship gate. Use when the user runs /GBD_loop or asks to verify a change, security-check it, or check it is ready to ship.
---

# GBD verification loop

Modes: `quick` (static only), `full` (default), `ship` (full + whole-repo security, dependencies and release checks; can open the ship gate), `map` (code map only), `skip "<reason>"` (stamp without checking, logged). Option `--base <ref>` sets what to compare against.

This loop finds what the normal workflow misses and proves it. All scripts are in `scripts/` next to this file. Run them with `node` from the repo root. Every script prints JSON.

## Hard rules

1. **Evidence or it does not count.** Every finding cites `path:line` (or a URL and the response) and quotes the line or the tool output. Scanner hits are leads until you have read the code.
2. **Never game a check.** Do not delete, skip or weaken tests, lint rules, type checks, scanners, CSP or the gate, and add no suppressions (`// nosec`, `eslint-disable`) to make something pass. If that is the only way, stop and ask.
3. **Fix only what a finding names.** No drive-by refactors, renames or reformatting.
4. **Never show a secret.** First 4 characters, then `…`, plus `path:line`. A leaked secret is fixed by rotating it at the provider; tell the user, because deleting it from the code leaves it in git history.
5. **Probe only what the user owns.** Live checks run against localhost, or `live.siteUrl` once the user confirmed it is theirs. Read-only requests on production. No brute force, load tests or real exploits: prove a hole with the smallest safe test.
6. **Clean up.** Stop every process you started (dev servers, the app, MCP servers) before the report.
7. **Not run is not passed.** A check that should run but could not (tool missing, app would not start, unsafe now) is `not checked`. A check the project does not have (no test or lint script, no deps) is `n/a`: not a failure, never lowers the verdict.
8. **Ask first** before installing anything, changing global, cloud or auth-provider settings, rotating keys, rewriting git history, running migrations, or touching files outside the repo.

## Steps

1. **Scope.** `node scripts/scope.mjs --mode <mode> [--base <ref>]` → `{root, base, files, docsOnly, manifestChanged, hasConfig, migrated, checklists}`.
   - Not a git repo → say so and stop.
   - `!hasConfig` or `manifestChanged` → `node scripts/detect.mjs`, tell the user the detected types and commands in one line, then run scope again (its checklists depend on the types).
   - `migrated` → say in one line that the old `.valsym` settings were copied to `.gbd`.
   - Mode `skip` → `node scripts/stamp.mjs --skip "<reason>"`, print one line, stop. Mode `map` → step 7, stop.
   - `docsOnly` → say "docs-only change", stamp with `--mode <mode> --verdict READY --score 10`, stop.
2. **Pick tools.** Read `checklists/tools.md` and choose, from what this session has loaded, one tool per need. State the picks in one line. Never hardcode a tool that is not loaded.
3. **Deterministic checks.** From `.gbd/config.json`:
   - every mode: `lint`, `typecheck`, and `node scripts/scan.mjs` (ship: `--all`, which adds the whole repo, build output and repo-level checks);
   - full and ship: `build`, `test`;
   - ship: `audit`, plus the ship rows of `tools.md` that have a tool (history secrets, CVEs, semgrep).
   Save each command's full output to `.gbd/evidence/<name>.log` (never only a tail). **Build warnings:** count the lines of `build.log` matching `warn` or `⚠` (any case), compare with `buildWarnings` in `.gbd/last-run.json`, and write `"buildWarnings": <n>` in run.json. More than last time: read each new one; one that comes from a changed file is a finding (MINOR; MAJOR for hydration, deprecation-removal or missing-env warnings, which break at runtime). The build check reads like `ok, 3 warnings (was 3)`.
   Keep only failures, trimmed to their last 40 lines. A command the project does not define is `n/a`; say once in `summary` if adding tests or lint would help.
4. **Live check** (full and ship). Follow each file in `checklists.live`. **Test every branch the diff adds:** for each new condition (`if`, a comparison like `<= 2`, a ternary, a breakpoint class like `md:`), find real data or a screen size on each side of it and check both, then the thing that flips it at runtime (another colour, size, filter, signed-in state, an empty list). One side untested is `not checked` for that branch, named in `notChecked`. If the repo keeps a list of inputs that broke things before (`docs/edge-cases.md` or similar), try the ones that touch the change. Save evidence under `.gbd/evidence/`.
5. **Review.** Start the `gbd-verifier` subagent (quick mode: `model: "haiku"`). Give it: the mode, `git diff <base> -- <files>` (exclude `.gbd/`), the trimmed failures and scanner hits, the evidence paths, the files in `checklists.review`, and `.gbd/ignore.json` if it exists. Over ~1500 diff lines: split by folder, riskiest first (auth, payments, network, file and process code, new files).
6. **Confirm, fix, recheck.** For every BLOCKER and MAJOR, from the reviewer or a scanner, read the cited line yourself. Drop what does not hold up and list it as `rejected` with the reason. Fix the rest; add a regression test for each auth, access-control or injection fix. Re-run only the failed checks and confirm the fixes yourself; send the verifier only new code a fix added beyond the cited lines. Stop after `maxRounds` (default 3).
7. **Code map** (ship and map only). `node scripts/codemap.mjs` writes `.gbd/map.md` and `.gbd/architecture.md` and lists files needing a one-line purpose in `.gbd/map-todo.json`. Write those purposes (one plain line each, at most 15 per run, most-connected first, each from the file's first 40 lines) into `.gbd/map-cache.json` as `{"path": {"hash": "<hash from todo>", "purpose": "<line>"}}`, then run `node scripts/codemap.mjs --issues <files with open findings>`.
8. **Report.** Write `.gbd/reports/run.json` (no verdict or score: the scripts compute them, see Rating):
   `{"mode","round","maxRounds","types":[],"summary","next","checks":{"build":"ok, 0 new warnings","tests":"ok, 42/42 passed","live":"not checked: <why>","security":…,"slop":…,"deps":…},"tools","buildWarnings":0,"fixed":[F],"open":[F],"rejected":[{"where","claim","why","code"}],"notChecked":["<check>: <why>"],"todo":["<owner-only step>"],"map","shipGate"}`
   where each finding `F` is `{"severity","area","where":"path:line","title","what","why","code","fix","fixCode","before","after"}`. Write each so the owner understands it without opening the code:
   - `title`: what goes wrong, in plain words ("Any signed-in user can read other users' orders").
   - `what`: 1-3 sentences on what the code does wrong and when. Name the function; explain any jargon.
   - `why`: what a user, an attacker or the owner would see or lose.
   - `code`: the real lines (open findings), up to 15, quoted exactly. Fixed findings use `before` and `after` instead.
   - `area`: one word: security, bug, design, test, slop, dead code, performance, accessibility.
   - `fix` (+ `fixCode` when short): the concrete change. Things only the owner can do (rotate a key, turn on RLS in a dashboard) go in `todo`, and the most urgent one in `next`.
   Check values start with ok / fail / n/a / not checked, then the detail. `fail` is for a command that failed (build, tests, lint); do not also file it as a finding. Review checks (security, slop) say `ok` or the counts ("2 open, 3 fixed"). Only `not checked` items go in `notChecked`.
   Run `node scripts/report.mjs .gbd/reports/run.json` (writes `.html`, `.svg` and `.md`). Show it, never only as a link, with the first that works: `SendUserFile` with the `.html` and `display: "render"`; the default browser (`start "" "<path>"` on Windows); `mcp__visualize__show_widget` with the `.svg` then the `.md` text; the `.md` text. The page opens with the verdict, the score and how it was made, then a to-do list the owner ticks off, the trend across runs, and one card per finding with its code. Under it in chat, at most 3 short lines: the verdict and what to do next.
9. **Stamp.** `node scripts/stamp.mjs --run .gbd/reports/run.json` (PARTIAL in ship mode: ask the user, then add `--accept-partial`). A ship stamp opens the ship gate only for the exact code that was verified.

## Rating

`lib.rate` computes both from `run.json`, for the report and the stamp alike, so they always agree. Never write them yourself.

| Verdict | Rule | Score at most |
| --- | --- | --- |
| NOT READY | any open BLOCKER, or a check that `fail`ed | 4 |
| PARTIAL | else, a check that applies could not run. `n/a` never counts. | 8 |
| READY WITH WARNINGS | else, MAJORs left after the last round | 8 |
| READY | 0 BLOCKER, 0 MAJOR, every check that applies ran | 10 |

Score = 10 − 3 per BLOCKER or failed check − 1 per MAJOR − 0.5 per MINOR (at most −2 in all) − 1 per check that could not run (at most −2), rounded to 0.5, then capped by the verdict. Only open findings count. The report shows the sum, for example `10 −3 1 blocker open −1 live could not run = 6 → capped at 4`.

## Hooks

- **Ship gate:** blocks `git push` to the default branch and `gh release create` until a ship run passed for that exact code. Other branches are never blocked. `/GBD_loop skip "<reason>"` overrides, logged in `.gbd/history.jsonl`.
- **Guard:** asks the user before destructive commands (recursive deletes outside build folders, force push, hard reset, dropped tables, migration resets, `terraform destroy`). `"guard": false` in `.gbd/config.json` turns it off for a repo.

## Budget

- Review the diff, not the repo. Read a whole file only when a hunk needs its context.
- Use exactly the checklists scope picked. Never load the others "just in case".
- Screenshots only of screens the change touches: one size in full mode, both in ship.
- Second opinions (`/security-review`, a code-review skill) run in ship mode only.
- Rounds 2 and 3: confirm fixes yourself; call the verifier again only if a fix added new code.
