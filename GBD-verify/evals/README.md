# Testing the skill itself

Run these after any change to SKILL.md, the verifier, or a checklist. A skill change is a code change.

## 1. Trigger test (does Claude pick the skill at the right time?)
Open a fresh Claude Code session in any repo and send each prompt in `trigger-cases.json`, one per session.
Pass: at least 11 of 12 "should" prompts load gbd-loop, and at most 1 of 12 "should not" prompts do.
If it misfires, edit only the `description` in SKILL.md and re-run.

## 2. Catch test (does it find real problems?)
    node evals/make-fixtures.mjs ../GBD_loop-fixtures
    cd ../GBD_loop-fixtures/seeded   and run: /GBD_loop full
Save the verifier's FINDINGS block to findings.txt, then:
    node <plugin>/evals/score.mjs ../seeded.expected.json findings.txt
Pass: at least 9 of 10 planted defects found and every BLOCKER found.

## 3. Noise test (does it stay quiet on good code?)
    cd ../GBD_loop-fixtures/clean   and run: /GBD_loop full
    node <plugin>/evals/score.mjs none findings.txt
Pass: 0 BLOCKER or MAJOR, at most 2 MINOR.

## 4. Gate, hooks and scripts
Automated: `node --test tests/plugin.test.mjs` from the repository root. CI runs it on every push.

## 5. Cost check
Note the tokens the reviewer used on each fixture. A later change that raises them by more than 30% needs a reason.

## Last results (GBD-verify 1.0.0, reviewer on Sonnet, merged security checklists)

| Fixture | Result |
| --- | --- |
| seeded | 10/10 found, all 4 planted blockers found (the HTTP update now rated BLOCKER), 0 false positives, plus the dropped `encodeURIComponent` and `res.ok` check that nobody planted. scan.mjs alone caught all 5 security plants. |
| clean | 0 findings, scan.mjs 0 hits |

Weak spot: the duplicated slug helper is reported as dead code without naming `slugify` in `src/lib/strings.js`.
