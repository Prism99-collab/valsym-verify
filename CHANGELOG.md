# Changelog

## 2.0.0 (2026-12-12)

The plugin is now GBD-verify and the command is `/GBD_loop`. The repo moved from `valsym-verify` to `GBD-verify`; GitHub redirects the old address.

### Breaking

- `/valsym` is now `/GBD_loop`, the plugin is `GBD-verify`, the skill is `gbd-loop` and the reviewer is `gbd-verifier`.
- Settings and run files live in `.gbd/` instead of `.valsym/`. The first run copies your old `config.json` across, so you only lose the run history.
- The score works differently (see below), so scores from 1.x runs aren't comparable with new ones.

### Security checks

- `scan.mjs` replaces `secrets.mjs`. It still looks for leaked keys and tokens, and now also flags SQL built from strings, HTML written from user input, `eval`, shell commands built from input, CORS open to every site, turned-off certificate checks, plain `http://` downloads, weak hashes, insecure JWT settings, open Firebase rules, tables with row-level security turned off and unsafe Electron settings. Ship mode scans the whole repo and the build output, and checks that `.env` is ignored, that there's a lockfile and that CI exists. It never prints more than the first 4 characters of a secret.
- `probe.mjs` sends read-only requests to a running site and reports exposed `.env` or `.git` files, CORS that reflects any origin, cookies without `Secure` or `HttpOnly`, error pages that leak stack traces, public source maps and mixed content. It only probes a site that isn't local after you confirm it's yours, and on localhost the missing-header findings are notes, because your host adds those headers in production.
- The security checklist has a short core and nine detail files: web front end, API and server, sign-in and sessions, database, hosting and CI, dependencies, mobile, desktop apps, and AI and MCP. The loop loads only the ones your change touches, so a CSS change doesn't drag in the mobile checklist.
- A release checklist for ship mode: does CI run what you ran, can you undo the migration, is `.env.example` up to date, are there secrets anywhere in git history.

### The guard

- A new hook asks before destructive shell commands. It knows `rm -r -f` and `Remove-Item -Recurse` as well as `rm -rf`, leaves build folders alone, and ignores words like "truncate" inside commit messages.

### The report

- Rebuilt from scratch. The score comes with its working (`10 −3 1 blocker open −1 live could not run = 6`), there's a to-do list that remembers your ticks, a bar chart of your recent runs, a summary of what the run looked at, tiles for each check and cards you can filter by severity, with copy buttons on the code. It follows your system's light or dark setting and works on a phone.
- The Markdown copy has the to-do list as checkboxes, so it renders as a task list on GitHub.

### Scoring

- The scripts now work out the verdict and the score from the findings, so the model never does the arithmetic and the report and the gate always agree.
- The score can no longer contradict the verdict. NOT READY scores 4 at most, PARTIAL and READY WITH WARNINGS 8 at most, and only a READY run can score 9 or 10. In 1.x a run with one blocker scored 7.
- A failing build or test run makes the verdict NOT READY on its own, even when nobody files it as a finding.
- Small problems cost at most 2 points between them, and checks that couldn't run cost 1 point each, up to 2.

### The loop

- During the live check the loop now tests both sides of every condition the change adds: with the photo-count example in the checklist, a page with 2 photos and a page with 3, then switching to a colour with a different count.
- Each command's full output is saved, and the build's warning count is kept from one run to the next, so a new warning gets read instead of lost in the scroll.

## 1.0.0 (2026-12-11)

First public release, as `valsym-verify`.

- `/valsym` with quick, full, ship, map and skip modes.
- Project detection for websites, MCP servers, Windows desktop apps, libraries and CLIs.
- Read-only reviewer subagent; every finding quotes its line, and the main session confirms serious ones before fixing.
- Report page: summary diagram plus a card per finding with the code and the fix.
- Checks the project doesn't have count as `n/a`, not PARTIAL; PARTIAL caps the score at 9.
- Ship gate on pushes to the default branch and GitHub releases (Bash and PowerShell), and an opt-in session-end check.
- Tests for the hooks and scripts, run in CI on Linux, Windows and macOS.
