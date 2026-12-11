# valsym-verify

The Claude Code plugin behind `/valsym`. Install, usage, verdicts and the ship gate are described in the [repository README](../README.md).

## Layout

| Path | What it is |
| --- | --- |
| `commands/valsym.md` | The `/valsym` command. |
| `skills/valsym-verify/SKILL.md` | The loop: hard rules, steps, verdicts, budget. |
| `skills/valsym-verify/checklists/` | One checklist per project type, plus security, slop and tool picking. Only the ones that match the repo are loaded. |
| `skills/valsym-verify/scripts/` | Dependency-free Node scripts: `scope`, `detect`, `secrets`, `codemap`, `report`, `stamp`. Each prints JSON. |
| `agents/valsym-verifier.md` | The read-only reviewer (Read, Grep, Glob). |
| `hooks/` | The ship gate (`PreToolUse`) and the optional session-end check (`Stop`). Both let the command through on any error. |
| `evals/` | Tests for the plugin itself. |

## Config (`.valsym/config.json`, created on the first run)

| Key | Default | Meaning |
| --- | --- | --- |
| `types` | detected | `web`, `mcp-server`, `windows-desktop`, `lib-cli`. Set `typesLocked: true` to keep your own list. |
| `commands` | detected | `lint`, `typecheck`, `build`, `test`, `dev`, `audit`. Edit them if detection guessed wrong (for example a build that needs a project path). |
| `live` | nulls | `devUrl`, `exe`, `mcpCommand`, `hostTest`. |
| `maxRounds` | 3 | Fix-and-recheck rounds before stopping. |
| `autoOnStop` | false | Ask for a quick run when a session ends with unverified changes. |
| `shipGate` | true | Block pushes to the default branch and GitHub releases until a ship run passes. |
