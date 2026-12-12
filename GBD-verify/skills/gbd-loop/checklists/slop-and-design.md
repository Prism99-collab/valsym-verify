# Slop, dead code and design pass (changed code only)

Every finding needs proof from the repo (see the verifier rules). Do not report pure style (order of classes or imports, formatting, indentation) or anything a linter or formatter would fix.

## Dead code (MAJOR when shipped, MINOR for leftovers)
- Functions, exports, files or dependencies added or left with no reference (prove with Grep or the dead-code tool).
- Commented-out code blocks; unreachable branches; settings or flags nobody reads.

## AI slop signals (MAJOR unless noted)
- A new helper that duplicates an existing one (name the existing one).
- A wrapper, class or interface with a single caller and no reason (MINOR).
- `catch` that swallows the error, logs and continues as if fine, or returns a fake default.
- Placeholders: TODO, FIXME, "in a real app", mock data, sample keys, lorem ipsum.
- Debug output left in: `console.log`, `print`, `Debug.WriteLine` (MINOR).
- Comments that narrate the obvious or no longer match the code (MINOR).
- Tests that assert nothing, assert on mocks only, or are skipped.
- Magic numbers and hardcoded paths like `C:\Users\...` (MINOR; MAJOR for paths).
- A new dependency for something a few lines would do.

## Design (MAJOR when introduced by the diff)
- UI code doing file, network or database work directly.
- New circular imports.
- Changed files over ~400 lines or changed functions over ~60 lines that the diff made worse.
- State in globals or statics without a reason.
- Error handling or naming that breaks the repo's own conventions (MINOR).
- The diff touches far more files than the feature needs.
