# valsym-verify

[![test](https://github.com/Prism99-collab/valsym-verify/actions/workflows/test.yml/badge.svg)](https://github.com/Prism99-collab/valsym-verify/actions/workflows/test.yml)

A Claude Code plugin that checks a change before you ship it. Type `/valsym` and it builds and tests the change, opens it the way a user would (browser, MCP client or the app itself), has a separate read-only reviewer go through the diff, fixes what holds up, and gives you a report like this:

![Example report](docs/example-report.png)

That report comes from the demo repo in `evals/`, which has 10 planted problems. The [full page](docs/example-report.html) has a card for every finding with the code and the fix.

## Does it find things?

On the eval fixtures, with the reviewer on Sonnet:

| Fixture | Result |
| --- | --- |
| Seeded change, 10 planted defects (4 of them blockers) | 10 of 10 found, every blocker found, plus 2 real problems nobody planted |
| Clean change, a small function with tests | 0 findings |

Each review cost about 20k tokens. The reviewer rated one planted blocker (an update downloaded over HTTP) as major, and called the duplicated helper dead code without naming the original. Rerun them yourself with [evals/README.md](valsym-verify/evals/README.md). These are two small fixtures, not a benchmark.

## Install

```
/plugin marketplace add Prism99-collab/valsym-verify
/plugin install valsym-verify@valsym
```

Start a new session in a git repo and run `/valsym`. Needs Node 18+ and git.

## Use

- `/valsym quick` while you work: static checks and a diff review, no app.
- `/valsym` when a feature is done: adds build, tests and the live check.
- `/valsym ship` before you push to main or release: adds the dependency audit and second opinions, and opens the ship gate for that exact code.

The ship gate is a hook that blocks `git push` to your default branch and `gh release create` until a ship run has passed. It never blocks feature branches, and it lets the command through if anything goes wrong. Turn it off with `"shipGate": false` in `.valsym/config.json`.

[How it works](docs/how-it-works.md) covers the steps, verdicts, rules, config and cost.

## License

MIT
