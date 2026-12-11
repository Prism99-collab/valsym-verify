# How valsym-verify works

## A run, step by step

1. **Scope.** Only what changed since the last verified run (or the branch point), never the whole repo.
2. **Detect.** The first run works out what the project is (website, MCP server, Windows desktop app, library or CLI) and its build, test, lint and type-check commands, and saves them to `.valsym/config.json`. Edit that file if it guessed wrong.
3. **Deterministic checks.** Lint, type check, a secrets scan, build and tests. Only failures reach the model, trimmed to 40 lines.
4. **Live check.** Runs the thing: opens the changed pages in a browser, calls the changed MCP tools, or launches the desktop app, with whatever tools the session has (Playwright, a browser or computer-use tool, MCP Inspector).
5. **Review.** A subagent that can only read (Read, Grep, Glob) reviews the diff against checklists for the project type, security, and AI slop and design. Every finding has to quote its line.
6. **Confirm and fix.** The main session rereads every blocker and major, drops the ones that don't hold up (they're listed as rejected, with the reason), fixes the rest and rechecks. At most 3 rounds.
7. **Report.** A page with a summary diagram and one card per finding: what's wrong, why it matters, the real code, and the fix.

## Modes

| Command | Runs |
| --- | --- |
| `/valsym quick` | Lint, type check, secrets, diff review on a lighter model. No app. |
| `/valsym` | Everything in quick, plus build, tests and the live check. |
| `/valsym ship` | Everything in full, plus dependency audit, release checks, second-opinion reviews and the code map. A pass opens the ship gate. |
| `/valsym map` | Only the code map: `.valsym/map.md` (Markmap) and `.valsym/architecture.md` (Mermaid). |
| `/valsym skip "reason"` | Opens the gate without checks. Logged. |

Add `--base <ref>` to compare against something else.

## Verdicts and score

| Verdict | Meaning |
| --- | --- |
| READY | No blocker, no major, every check that applies ran. |
| READY WITH WARNINGS | No blocker, majors left after the last round. |
| PARTIAL | No blocker, but a check that applies couldn't run. A check the project doesn't have (no test script) is `n/a` and never causes PARTIAL. |
| NOT READY | A blocker is left. |

Score = 10 − 3 per blocker − 1 per major − 0.5 per minor still open, capped at 9 when PARTIAL. The verdict decides; the score is a summary.

## Rules the loop follows

- No evidence, no finding: each one cites `path:line` and quotes it.
- Never weaken a check to make it pass (delete a test, loosen lint, add a suppression). It stops and asks.
- Fix only what a finding names.
- Never print a secret, only its first 4 characters.
- Stop every process it started before the report.
- A check that didn't run is not a pass.
- Ask before installing anything or touching files outside the repo.

## Hooks

- **Ship gate** (`PreToolUse` on Bash and PowerShell): blocks pushes to the default branch and `gh release create` until a ship run passed for that exact code (a hash of the tree, so committing the verified code keeps it open). Only gates commands Claude runs.
- **Session-end check** (`Stop`, off by default): with `"autoOnStop": true`, asks once for a quick run when the session ends with unverified changes.

Both let the command through on any error.

## Config: `.valsym/config.json`

| Key | Default | Meaning |
| --- | --- | --- |
| `types` | detected | `web`, `mcp-server`, `windows-desktop`, `lib-cli`. Set `typesLocked: true` to keep your own list. |
| `commands` | detected | `lint`, `typecheck`, `build`, `test`, `dev`, `audit`. |
| `live` | empty | `devUrl`, `exe`, `mcpCommand`, `hostTest`. |
| `maxRounds` | 3 | Fix-and-recheck rounds. |
| `autoOnStop` | false | Session-end quick run. |
| `shipGate` | true | The push and release gate. |

Commit `config.json`. Reports, evidence, stamps and caches stay out of git through `.valsym/.gitignore`.

## Cost

The model only judges what tools can't, and only on the diff. On the eval fixtures a review took about 20k tokens. Full mode limits screenshots to changed screens at one size; ship mode costs more on purpose.

## Layout

| Path | What it is |
| --- | --- |
| `valsym-verify/commands/valsym.md` | The `/valsym` command. |
| `valsym-verify/skills/valsym-verify/SKILL.md` | The loop. |
| `valsym-verify/skills/valsym-verify/checklists/` | Per project type, plus security, slop and tool choice. |
| `valsym-verify/skills/valsym-verify/scripts/` | `scope`, `detect`, `secrets`, `codemap`, `report`, `stamp`. Plain Node, no dependencies. |
| `valsym-verify/agents/valsym-verifier.md` | The read-only reviewer. |
| `valsym-verify/hooks/` | Ship gate and session-end check. |
| `valsym-verify/evals/` | Fixtures and scorer for the reviewer. |
| `tests/` | Tests for the hooks and scripts (`node --test tests/plugin.test.mjs`). |
