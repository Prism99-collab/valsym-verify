# Valsym: a verification loop for Claude Code

`/valsym` checks a change before it ships. It builds and tests it, runs the app the way a user would, has a read-only reviewer go through the diff, fixes what holds up, and hands you a report you can read in one minute.

It is a Claude Code plugin: one command, one reviewer subagent, two small hooks and a few dependency-free Node scripts.

## Install

In Claude Code:

```
/plugin marketplace add Prism99-collab/valsym-verify
/plugin install valsym-verify@valsym
```

Start a new session, open a git repo and run `/valsym`.

Needs Node 18+ and git. Works on Windows, macOS and Linux.

## What a run does

1. **Scope.** Only what changed since the last verified run (or the branch point), never the whole repo.
2. **Detect.** Works out what the project is (website, MCP server, Windows desktop app, library or CLI) and its build, test, lint and type-check commands. Saved to `.valsym/config.json`, which you can edit.
3. **Deterministic checks.** Lint, type check, secrets scan, build and tests. Only failures reach the model, trimmed to 40 lines.
4. **Live check.** Runs the thing: opens changed pages in a browser, calls changed MCP tools, or launches the desktop app, using whatever tools your session has (Playwright, browser or computer-use tools, MCP Inspector).
5. **Review.** A read-only subagent (Read, Grep, Glob only) reviews the diff for bugs, security holes, dead code, AI slop and bad design. Every finding must quote its line.
6. **Confirm and fix.** The main session re-reads every serious finding, drops the ones that don't hold up (listed as rejected, with the reason), fixes the rest and rechecks. At most 3 rounds.
7. **Report.** A page with a summary diagram on top and one card per finding: what is wrong in plain words, why it matters, the real code, and the fix with before and after.

## Commands

| Command | What it does |
| --- | --- |
| `/valsym quick` | Diff review, secrets, lint and type check. No live app. Reviewer on a lighter model. |
| `/valsym` | Full: plus build, tests and the live check for the project type. |
| `/valsym ship` | Plus dependency audit, release checks, second-opinion reviews and the code map. A pass opens the ship gate for that exact code. |
| `/valsym map` | Only refresh the code map (`.valsym/map.md` and `.valsym/architecture.md`). |
| `/valsym skip "reason"` | Opens the ship gate without checks; logged in `.valsym/history.jsonl`. |

Add `--base <ref>` to choose what to compare against.

## Verdicts

| Verdict | Meaning |
| --- | --- |
| READY | No blocker, no major, every check that applies ran. |
| READY WITH WARNINGS | No blocker; majors left after the last round. |
| PARTIAL | No blocker, but a check that applies could not run. Checks the project simply doesn't have (no test script) are `n/a` and never make a run PARTIAL. |
| NOT READY | A blocker is left. |

Score = 10 − 3 per blocker − 1 per major − 0.5 per minor still open, at most 9 when PARTIAL. The verdict decides; the score summarises.

## Rules it follows

- Evidence or it doesn't count: every finding cites `path:line` and quotes it.
- Never weaken a check (delete a test, loosen lint, add a suppression) to make it pass. It stops and asks instead.
- Fix only what a finding names. No drive-by refactors.
- Never print a secret: first 4 characters only.
- Stop every process it started before the report.
- Not run is not passed.
- Ask before installing anything or touching files outside the repo.

## The ship gate

A `PreToolUse` hook on Bash and PowerShell blocks `git push` to the default branch and `gh release create` until a `/valsym ship` run has passed for that exact code. Feature branches are never blocked, quick and full runs never block anything, and the hook lets the command through if anything goes wrong, so it can't lock you out. It only gates commands Claude runs, not your own terminal. Turn it off with `"shipGate": false` in `.valsym/config.json`.

An optional `Stop` hook can ask for a quick run when a session ends with unverified changes. It is off until you set `"autoOnStop": true`.

## Files it writes in your repo

`.valsym/config.json` (commit it), `map.md` and `architecture.md` (commit them if you like). Reports, evidence, stamps and caches are kept out of git by `.valsym/.gitignore`.

## Cost

The model only judges what tools can't, on the diff only. A full run on a small change costs roughly one normal coding turn plus the reviewer; ship mode costs more on purpose. Screenshots are limited to changed screens, at one size in full mode.

## Testing the plugin itself

See [valsym-verify/evals/README.md](valsym-verify/evals/README.md): trigger, catch (seeded defects), noise (clean repo) and gate tests.

## License

MIT
