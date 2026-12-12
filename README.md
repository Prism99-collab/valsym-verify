# GBD-verify

[![test](https://github.com/Prism99-collab/GBD-verify/actions/workflows/test.yml/badge.svg)](https://github.com/Prism99-collab/GBD-verify/actions/workflows/test.yml)

A Claude Code plugin that checks a change before you ship it. Type `/GBD_loop` in a git repo and it builds and tests what you changed, scans it for secrets and common security holes, opens it the way a user would (a browser for a website, an MCP client for an MCP server, the app itself for a desktop app), and hands the diff to a separate reviewer that can read files but not edit them. Then it fixes the problems that hold up when it rereads the code, checks the fixes, and gives you a report like this one:

![Example report](docs/example-report.png)

The report opens with the verdict and the score, and shows how the score was worked out, so a 3.5 never needs explaining. Below that are a to-do list you can tick off (the ticks stay when you reopen the page), the score of your last runs, the checks that ran, and one card per problem with the real code, why it matters and the fix. The data in this example is made up; the [full page](docs/example-report.html) has every card.

## Does it find things?

The `evals/` folder has two small repos. One has 10 planted problems, 4 of them serious enough to block a release. The other has a clean change with tests.

| Repo | Result (reviewer on Sonnet) |
| --- | --- |
| 10 planted problems | Found all 10, including all 4 blockers, with no false alarms. It also caught two safety checks the change had quietly removed, which nobody planted. The security scanner on its own caught all 5 planted security holes before the reviewer started. |
| Clean change | Nothing reported. |

Two small repos are not a benchmark, so run them yourself: [GBD-verify/evals/README.md](GBD-verify/evals/README.md) explains how.

## Install

```
/plugin marketplace add Prism99-collab/GBD-verify
/plugin install GBD-verify@gbd
```

Start a new Claude Code session in a git repo and run `/GBD_loop`. You need Node 20 or newer and git.

Coming from `/valsym`? Uninstall `valsym-verify` first so you don't run two gates. Your `.valsym/config.json` is copied to `.gbd/config.json` the first time you run `/GBD_loop`, and you can delete the old folder after that.

## Which mode to run

| You type | When | What it adds |
| --- | --- | --- |
| `/GBD_loop quick` | While you work | Lint, type check, the security scan and a review of the diff on a smaller model. Nothing gets started. |
| `/GBD_loop` | When a feature is done | Build, tests, the live check and a look at your local site for exposed files and loose CORS. |
| `/GBD_loop ship` | Right before you push to main or publish a release | The whole repo instead of just the diff, your dependencies, your git history, release checks and a second review. A pass opens the ship gate. |
| `/GBD_loop map` | When you want a map of the code | Only the code map. |
| `/GBD_loop skip "reason"` | When you have to push without checking | Opens the gate and writes your reason to the log. |

## Two hooks that run on their own

The ship gate stops `git push` to your main branch and `gh release create` until a ship run has passed for that exact code. Pushes to other branches always go through. If the hook itself fails, it lets the command run rather than lock you out.

The guard asks you before Claude runs something that destroys work: `rm -rf` on anything other than build folders like `node_modules` or `dist`, a force push, `git reset --hard`, `DROP TABLE`, a migration reset, `terraform destroy` and similar. Text inside a commit message doesn't set it off. Set `"guard": false` in `.gbd/config.json` to turn it off for one repo.

[How it works](docs/how-it-works.md) covers each step, the scoring, the settings and what it costs.

## License

MIT
