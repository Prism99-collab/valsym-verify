# Changelog

## 1.0.0 (2026-12-11)

First public release.

- `/valsym` with quick, full, ship, map and skip modes.
- Project detection for websites, MCP servers, Windows desktop apps, libraries and CLIs.
- Read-only reviewer subagent; every finding quotes its line, and the main session confirms serious ones before fixing.
- Report page: summary diagram plus a card per finding with the code and the fix.
- Checks the project doesn't have count as `n/a`, not PARTIAL; PARTIAL caps the score at 9.
- Ship gate on pushes to the default branch and GitHub releases (Bash and PowerShell), and an opt-in session-end check.
- Tests for the hooks and scripts, run in CI on Linux, Windows and macOS.
