# How GBD-verify works

## A run, step by step

1. **Scope.** The loop looks only at what changed since the last run that passed, or since your branch split from main. From the paths and a quick read of the changed files it also picks the checklists that apply: a change to a login route brings in the sign-in checklist, and a change to a stylesheet brings in nothing extra.
2. **Detect.** On the first run it works out what the project is (a website, an MCP server, a Windows desktop app, a library or a CLI) and which commands build, test, lint and type-check it, and saves them to `.gbd/config.json`. If it guessed wrong, edit that file.
3. **Checks that need no judgement.** Lint, type check, the security scan, build and tests. The full output of each goes to `.gbd/evidence/`, and only the last 40 lines of a failure reach the model. The number of build warnings is kept between runs, so a new one stands out.
4. **Live check.** It runs the thing. For a website that means starting the dev server, opening the pages the change touches, reading the console and failed requests, clicking through the changed flow and probing the local site. For an MCP server it calls the changed tools, and for a desktop app it launches the app. When the change adds a condition, such as "pin the photos when there are at most 2", it tests both sides with real data and then whatever flips it while the page is open.
5. **Review.** A subagent that can only read files (Read, Grep, Glob) reviews the diff against the checklists from step 1. It gets the scanner's hits to confirm or reject, and every finding must quote the line it's about.
6. **Confirm and fix.** The main session rereads every blocker and major itself. Findings that don't hold up are listed as dropped, with the reason. It fixes the rest, adds a test for each sign-in, access or injection fix, and reruns what failed. It stops after 3 rounds.
7. **Report.** A page you can read in a minute, a text copy, and a stamp in `.gbd/history.jsonl`.

## Modes

| Command | Runs |
| --- | --- |
| `/GBD_loop quick` | Lint, type check, the security scan on the changed files and a review of the diff on a smaller model. Nothing gets started. |
| `/GBD_loop` | Everything in quick, plus build, tests, the live check and the local site probe. |
| `/GBD_loop ship` | Everything in full, with the scan run over the whole repo and the build output. Adds a dependency audit, a search of git history for secrets (with gitleaks, if you have it), the release checklist, a second review and the code map. A pass opens the ship gate. |
| `/GBD_loop map` | Only the code map: `.gbd/map.md` and `.gbd/architecture.md`. |
| `/GBD_loop skip "reason"` | Opens the gate without checking and logs the reason. |

Add `--base <ref>` to compare against something other than the last passing run.

## Verdict and score

The scripts work both out from the findings in the run, so the page, the Markdown copy and the gate always agree.

| Verdict | When | Score at most |
| --- | --- | --- |
| NOT READY | A blocker is still open, or the build or tests failed. | 4 |
| PARTIAL | No blocker, but a check that applies couldn't run, for example the app wouldn't start. A check the project doesn't have, like tests in a repo with no test script, is `n/a` and doesn't count. | 8 |
| READY WITH WARNINGS | No blocker, everything ran, but majors are left after the last round. | 8 |
| READY | No blocker or major, and every check that applies ran. | 10 |

The score starts at 10. Each open blocker or failed check costs 3 points and each open major costs 1. Minor problems cost half a point each, but never more than 2 points in total, so twenty nitpicks can't outweigh a real bug. Each check that couldn't run costs 1 point, up to 2. Then the result is capped by the verdict, which is why one blocker gives 4 and not 7. The report prints the sum, so you can see where every point went.

## Severity

| Level | Means |
| --- | --- |
| BLOCKER | Don't ship: a leaked secret, an injection, a crash, a page that won't load, a broken main flow. |
| MAJOR | Fix soon: a missing safety check, a swallowed error, a test that tests nothing, a visual break on a changed page. |
| MINOR | Worth fixing when you're nearby: dead code, a missing alt text, a small inconsistency. |
| NOTE | Information only, such as a missing security header on localhost that your host adds in production. Notes don't cost points. |

## Rules the loop follows

- No evidence, no finding: each one cites `path:line` and quotes it. Scanner hits count as leads until someone reads the code.
- It never weakens a check to get a pass. Deleting a test, loosening lint or adding a suppression comment is off the table; if that's the only way through, it stops and asks you.
- It fixes only what a finding names, with no drive-by refactors.
- It never prints a secret, only the first 4 characters. A leaked key has to be rotated where it was issued, because deleting the line leaves it in git history, and the report says so.
- It probes only sites you own, with read-only requests.
- It stops every process it started before writing the report.
- A check that didn't run is never reported as passed.
- It asks before installing anything, rotating keys, rewriting git history, running migrations or touching files outside the repo.

## Hooks

- **Ship gate** (`PreToolUse` on Bash and PowerShell) blocks pushes to the default branch and `gh release create` until a ship run has passed for that exact code. It compares a hash of the files, so committing the code you verified keeps the gate open, and changing one line closes it. It only sees commands Claude runs, not ones you type in your own terminal.
- **Guard** (the same hook) asks before destructive commands. It understands `rm -r -f`, `rm --recursive`, `Remove-Item -Recurse`, `rmdir /s` and `find -delete`, and leaves build folders like `node_modules`, `dist`, `.next` and `coverage` alone. It also catches force pushes (including `git push origin +main`), `git reset --hard`, `git clean -f`, `git checkout -- .`, dropped tables, `DELETE` without `WHERE`, migration resets, `terraform destroy`, `kubectl delete`, Docker volume removal and disk formatting. Heredocs and here-strings are skipped, so a commit message that mentions `DROP TABLE` goes through.
- **Session-end check** (`Stop`, off by default). With `"autoOnStop": true` it asks once for a quick run when a session ends with changes that haven't been checked.

All three let the command through if the hook itself breaks.

## Settings: `.gbd/config.json`

| Key | Default | Meaning |
| --- | --- | --- |
| `types` | detected | `web`, `mcp-server`, `windows-desktop`, `lib-cli`. Set `typesLocked: true` to keep your own list. |
| `commands` | detected | `lint`, `typecheck`, `build`, `test`, `dev`, `audit`. |
| `live` | empty | `devUrl`, `siteUrl` (your live site, probed only in ship mode), `exe`, `mcpCommand`. |
| `maxRounds` | 3 | Fix-and-recheck rounds. |
| `shipGate` | true | The push and release gate. |
| `guard` | true | Ask before destructive commands. |
| `autoOnStop` | false | The session-end quick run. |

Commit `config.json`. Reports, evidence, stamps and caches stay out of git through `.gbd/.gitignore`, which the first run creates.

## Cost

Tools do the checking that tools can do, and the model only judges what they can't, on the diff rather than the whole repo. In full mode, screenshots are limited to the changed screens at one size, and the second review only runs in ship mode, which costs more on purpose.

## Layout

| Path | What it is |
| --- | --- |
| `GBD-verify/commands/GBD_loop.md` | The `/GBD_loop` command. |
| `GBD-verify/skills/gbd-loop/SKILL.md` | The loop. |
| `GBD-verify/skills/gbd-loop/checklists/` | One per project type, the security core and its detail files, slop and design, release, and tool choice. |
| `GBD-verify/skills/gbd-loop/scripts/` | `scope`, `detect`, `scan`, `probe`, `codemap`, `report`, `stamp` and the shared `lib` with the rating. Plain Node, no dependencies. |
| `GBD-verify/agents/gbd-verifier.md` | The read-only reviewer. |
| `GBD-verify/hooks/` | The ship gate with the guard, and the session-end check. |
| `GBD-verify/evals/` | The test repos and the scorer for the reviewer. |
| `tests/` | Tests for the hooks and scripts: `node --test tests/plugin.test.mjs`. |
