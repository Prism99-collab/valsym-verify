# Release pass (ship mode only)

Checks on how the change reaches users, not on the code itself. Report each gap as a finding with the file it concerns.

1. **CI runs what you ran.** If the repo has CI config, the commands it runs (lint, type check, tests, build) all passed in this run. A CI step that would fail: BLOCKER. No CI at all: a note in `summary`, not a finding.
2. **Way back.** A change to a database schema has a down step or a written way back; a destructive data change (drop, delete, rename) has a backup or soft-delete step first. Missing: MAJOR, BLOCKER when user data would be lost.
3. **Config.** Every environment variable the changed code reads is listed in `.env.example` (or the repo's equivalent) with no real value: MINOR if not. A new required secret is documented where the deploy reads it: MAJOR if not.
4. **Edge cases.** If the repo has `docs/edge-cases.md` (or a similar list of inputs that broke things before), the cases that touch the change were tried in the live check: MAJOR for any that fail.
5. **Secrets in history.** `gitleaks git --redact` when gitleaks is installed. A secret anywhere in history: BLOCKER until it is rotated; history is rewritten only if the user asks.
6. **Deployed site.** When `live.siteUrl` is set, `node scripts/probe.mjs <siteUrl> --owned` ran against it. Its findings count like any other.
7. **Versions and notes.** Apps and packages that publish releases: the version number is higher than the last release, and release notes or the changelog cover the change (draft them for the user, never publish). Missing: MINOR.
