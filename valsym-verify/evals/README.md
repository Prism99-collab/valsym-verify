# Testing the skill itself

Run these after any change to SKILL.md, the verifier, or a checklist. A skill change is a code change.

## 1. Trigger test (does Claude pick the skill at the right time?)
Open a fresh Claude Code session in any repo and send each prompt in `trigger-cases.json`, one per session.
Pass: at least 11 of 12 "should" prompts load valsym-verify, and at most 1 of 12 "should not" prompts do.
If it misfires, edit only the `description` in SKILL.md and re-run.

## 2. Catch test (does it find real problems?)
    node evals/make-fixtures.mjs ../valsym-fixtures
    cd ../valsym-fixtures/seeded   and run: /valsym full
Save the verifier's FINDINGS block to findings.txt, then:
    node <plugin>/evals/score.mjs ../seeded.expected.json findings.txt
Pass: at least 9 of 10 planted defects found and every BLOCKER found.

## 3. Noise test (does it stay quiet on good code?)
    cd ../valsym-fixtures/clean   and run: /valsym full
    node <plugin>/evals/score.mjs none findings.txt
Pass: 0 BLOCKER or MAJOR, at most 2 MINOR.

## 4. Gate and hook test
Run the cases in `gate-cases.md` with the plugin installed. Every case must give the listed result.

## 5. Cost check
Note the token count Claude Code shows for a quick and a full run on the seeded fixture, and keep the numbers in this file. A later change that raises them by more than 30% needs a reason.
